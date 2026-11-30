<?php
declare(strict_types=1);
namespace ZaneStudyBuddy;

/** Mirror is separate from writable WordPress state. Never promote implicitly. */
final class Mirror {
    public static function validate(array $state): array {
        $m=$state['_mirror']??null;
        if(!is_array($m)||!is_string($m['dataset']??null)||!preg_match('/^[a-f0-9]{32}$/D',$m['dataset'])||
            !is_int($m['revision']??null)||$m['revision']<1||!is_int($m['at']??null)||$m['at']<1||
            !is_array($state['users']??null)||!is_array($state['sessions']??null)||!is_array($state['circles']??null))
            throw new ApiError(400,'Invalid Sheets snapshot.');
        return $m;
    }
    public static function accept(?array $previous,array $next): bool {
        $m=self::validate($next);
        if($previous===null)return true;
        $p=self::validate($previous);
        if($m['dataset']!==$p['dataset'])throw new ApiError(409,'Snapshot belongs to another Sheets dataset. Administrator review required.');
        if($m['revision']<=$p['revision'])return false;
        if($m['at']<$p['at'])throw new ApiError(409,'Snapshot clock moved backwards.');
        return true;
    }
    public static function read(array $state,array $req,int $now): array {
        $m=self::validate($state);
        $path=$req['path']??'';
        if(($req['method']??'')!=='GET'||!is_string($path)||!preg_match('~^(profile|stats|leaderboard|circles(?:/[a-zA-Z0-9_-]+)?|sessions/[a-zA-Z0-9_-]+)$~D',$path))
            throw new ApiError(503,'Sheets unavailable. Changes are paused to protect shared state.');
        if($now-$m['at']>86400000)throw new ApiError(503,'Backup is older than 24 hours. Wait for Sheets recovery.');
        try{$data=Engine::run($state,$req,$m['at']);}
        catch(ApiError $e){if(in_array($e->status,[401,403,404],true))throw new ApiError(503,'Record cannot be confirmed from the backup. Wait for Sheets recovery.');throw $e;}
        // Engine operates on a copy at the snapshot instant: never settle a timer or persist a heartbeat.
        if(str_starts_with($path,'sessions/'))$data['serverNow']=$now;
        return ['data'=>$data,'snapshotAt'=>$m['at'],'revision'=>$m['revision']];
    }
}
