<?php
/**
 * Plugin Name: Zane Study Buddy
 * Description: Standalone Study Buddy REST backend with database-backed timers, circles and virtual credits. No WebSockets or other Zane integrations.
 * Version: 1.1.0
 * Requires at least: 6.2
 * Requires PHP: 8.1
 * License: GPL-2.0-or-later
 */
declare(strict_types=1);
namespace ZaneStudyBuddy;
defined('ABSPATH') || exit;
require_once __DIR__.'/engine.php';
require_once __DIR__.'/mirror.php';

const SCHEMA_VERSION='1';
const MAX_STATE_BYTES=4194304;

function table_name(): string {
    global $wpdb;
    return $wpdb->prefix.'zsb_state_v1';
}
function secret(): string {
    $value=defined('ZANE_STUDY_BUDDY_SECRET')?constant('ZANE_STUDY_BUDDY_SECRET'):getenv('ZANE_STUDY_BUDDY_SECRET');
    return is_string($value)?$value:'';
}
function install(bool $network_wide=false): void {
    if($network_wide) wp_die(esc_html('Activate Study Buddy separately on the intended WordPress site, not network-wide.'));
    global $wpdb;
    $table=table_name();
    require_once ABSPATH.'wp-admin/includes/upgrade.php';
    $charset=$wpdb->get_charset_collate();
    dbDelta("CREATE TABLE $table (
        id tinyint unsigned NOT NULL,
        state longtext NOT NULL,
        PRIMARY KEY  (id)
    ) ENGINE=InnoDB $charset;");
    $info=$wpdb->get_row($wpdb->prepare('SHOW TABLE STATUS WHERE Name = %s',$table),ARRAY_A);
    if(!$info || strcasecmp((string)($info['Engine']??''),'InnoDB')!==0) wp_die(esc_html('Study Buddy requires an InnoDB table for safe credit transactions.'));
    $initial=wp_json_encode(Engine::initial());
    if($wpdb->query($wpdb->prepare("INSERT IGNORE INTO $table (id,state) VALUES (1,%s)",$initial))===false) wp_die(esc_html('Could not initialize Study Buddy storage.'));
    update_option('zsb_schema_version',SCHEMA_VERSION,false);
}
register_activation_hook(__FILE__,__NAMESPACE__.'\install');

function respond(int $status,$data): \WP_REST_Response {
    $res=new \WP_REST_Response(['status'=>$status,'data'=>$data],$status);
    $res->header('Cache-Control','private, no-store, max-age=0');
    $res->header('X-Content-Type-Options','nosniff');
    return $res;
}
function authorize(\WP_REST_Request $request) {
    if(!is_ssl()) return new \WP_Error('zsb_https','Study Buddy requires HTTPS. Configure your reverse proxy correctly.', ['status'=>403]);
    $expected=secret();
    if(strlen($expected)<32) return new \WP_Error('zsb_unconfigured','Study Buddy backend secret is not configured.', ['status'=>503]);
    $provided=$request->get_header('x-zsb-secret');
    if(!is_string($provided)||!hash_equals($expected,$provided)) return new \WP_Error('zsb_forbidden','Forbidden.', ['status'=>403]);
    return true;
}
function dispatch(\WP_REST_Request $request): \WP_REST_Response {
    global $wpdb;
    if(strlen($request->get_body())>1048576) return respond(413,['error'=>'Request too large.']);
    $req=$request->get_json_params();
    if(is_array($req) && in_array($req['path']??null,['mirror_import','mirror_read'],true)) return dispatch_mirror($req);
    if(strlen($request->get_body())>8192) return respond(413,['error'=>'Request too large.']);
    if(!is_array($req) || !isset($req['path'],$req['method']) || !is_string($req['path']) || !is_string($req['method'])) return respond(400,['error'=>'Invalid JSON request.']);
    $req=array_intersect_key($req,array_flip(['method','path','actor','body','query']));
    if(isset($req['query'])) {
        if(!is_array($req['query'])) return respond(400,['error'=>'Invalid query.']);
        $req['query']=array_intersect_key($req['query'],array_flip(['category','connectionType','duration','day','search']));
        foreach($req['query'] as $v) if(!is_string($v)||strlen($v)>400) return respond(400,['error'=>'Invalid query.']);
    }
    if(get_option('zsb_schema_version')!==SCHEMA_VERSION) return respond(503,['error'=>'Activate or reactivate Study Buddy to initialize storage.']);
    $table=table_name();
    $previous=$wpdb->suppress_errors(true);
    $transaction=false;
    try {
        // A single dedicated row keeps session and credit changes atomic.
        // Never use a transient or WordPress object cache for this state.
        if($wpdb->query('START TRANSACTION')===false) throw new \RuntimeException('transaction');
        $transaction=true;
        $raw=$wpdb->get_var("SELECT state FROM $table WHERE id=1 FOR UPDATE");
        if(!is_string($raw)||$wpdb->last_error) throw new \RuntimeException('read');
        $state=json_decode($raw,true,512,JSON_THROW_ON_ERROR);
        if(!is_array($state)||!isset($state['users'],$state['sessions'],$state['circles'])) throw new \RuntimeException('invalid state');
        $now=(int)floor(microtime(true)*1000);
        $data=Engine::run($state,$req,$now);
        $updated=wp_json_encode($state,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
        if(!is_string($updated)) throw new \RuntimeException('encode');
        if(strlen($updated)>MAX_STATE_BYTES) throw new ApiError(507,'Study Buddy storage limit reached. Contact the administrator.');
        if($updated!==$raw) {
            if($wpdb->query($wpdb->prepare("UPDATE $table SET state=%s WHERE id=1",$updated))===false) throw new \RuntimeException('write');
        }
        if($wpdb->query('COMMIT')===false) throw new \RuntimeException('commit');
        $transaction=false;
        return respond(200,$data);
    } catch(ApiError $e) {
        if($transaction) $wpdb->query('ROLLBACK');
        return respond($e->status,['error'=>$e->getMessage()]);
    } catch(\Throwable $e) {
        if($transaction) $wpdb->query('ROLLBACK');
        return respond(503,['error'=>'Study Buddy storage unavailable. Retry shortly.']);
    } finally {
        $wpdb->suppress_errors($previous);
    }
}

function dispatch_mirror(array $req): \WP_REST_Response {
    global $wpdb;
    if(get_option('zsb_schema_version')!==SCHEMA_VERSION) return respond(503,['error'=>'Activate Study Buddy to initialize storage.']);
    $table=table_name(); $previous=$wpdb->suppress_errors(true); $transaction=false;
    try {
        if($req['path']==='mirror_read') {
            $raw=$wpdb->get_var("SELECT state FROM $table WHERE id=2");
            if(!is_string($raw)||$wpdb->last_error) return respond(503,['error'=>'No confirmed Sheets backup available.']);
            $state=json_decode($raw,true,512,JSON_THROW_ON_ERROR);
            $result=Mirror::read($state,$req['request']??[],(int)floor(microtime(true)*1000));
            return respond(200,$result);
        }
        if(($req['method']??null)!=='POST'||!is_array($req['snapshot']??null)) return respond(400,['error'=>'Invalid snapshot request.']);
        $state=$req['snapshot']; $m=Mirror::validate($state);
        $encoded=wp_json_encode($state,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
        if(!is_string($encoded)||strlen($encoded)>900000) return respond(413,['error'=>'Snapshot too large.']);
        if($wpdb->query('START TRANSACTION')===false)throw new \RuntimeException('transaction');
        $transaction=true;
        // Ensure the mirror row exists, then lock it. No writes to the standalone row.
        if($wpdb->query("INSERT IGNORE INTO $table (id,state) VALUES (2,'')")===false)throw new \RuntimeException('insert');
        $raw=$wpdb->get_var("SELECT state FROM $table WHERE id=2 FOR UPDATE");
        if(!is_string($raw)||$wpdb->last_error)throw new \RuntimeException('read');
        $prior=$raw===''?null:json_decode($raw,true,512,JSON_THROW_ON_ERROR);
        $accepted=Mirror::accept($prior,$state);
        if($accepted && $wpdb->query($wpdb->prepare("UPDATE $table SET state=%s WHERE id=2",$encoded))===false)throw new \RuntimeException('write');
        if($wpdb->query('COMMIT')===false)throw new \RuntimeException('commit');
        $transaction=false;
        return respond(200,['accepted'=>$accepted,'revision'=>$accepted?$m['revision']:$prior['_mirror']['revision']]);
    } catch(ApiError $e) {
        if($transaction)$wpdb->query('ROLLBACK');
        return respond($e->status,['error'=>$e->getMessage()]);
    } catch(\Throwable $e) {
        if($transaction)$wpdb->query('ROLLBACK');
        return respond(503,['error'=>'Backup storage unavailable.']);
    } finally {$wpdb->suppress_errors($previous);}
}

add_action('rest_api_init',static function(): void {
    register_rest_route('zane-study-buddy/v1','/dispatch',[
        'methods'=>'POST',
        'callback'=>__NAMESPACE__.'\dispatch',
        'permission_callback'=>__NAMESPACE__.'\authorize',
    ]);
});
add_action('admin_menu',static function(): void {
    add_management_page('Study Buddy','Study Buddy','manage_options','zane-study-buddy',__NAMESPACE__.'\admin_page');
});
function admin_page(): void {
    if(!current_user_can('manage_options')) return;
    $endpoint=rest_url('zane-study-buddy/v1/dispatch');
    echo '<div class="wrap"><h1>Study Buddy backend</h1><p>Standalone, polling-based REST service. No WordPress user accounts or other Zane plugins are required.</p>';
    echo '<p><strong>Secret:</strong> '.(strlen(secret())>=32?'Configured (hidden)':'Missing — set ZANE_STUDY_BUDDY_SECRET in wp-config.php or the hosting environment.').'</p>';
    echo '<p><strong>Schema:</strong> '.esc_html((string)get_option('zsb_schema_version','Not installed')).'</p>';
    echo '<p><strong>Vercel WORDPRESS_API_URL:</strong> <code>'.esc_html($endpoint).'</code></p>';
    echo '<p>Set STUDY_BUDDY_BACKEND=sheets-fallback and STUDY_BUDDY_SECRET to the same secret on Vercel. Sheets is authoritative; WordPress serves a read-only mirror on outage. Enable HTTPS and exclude this endpoint from caching.</p>';
    echo '<p>Data is held in a dedicated InnoDB table. Deactivation or deletion of the plugin deliberately preserves the table. Back up the database before changing providers.</p></div>';
}
