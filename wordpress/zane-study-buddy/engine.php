<?php
/**
 * Standalone Study Buddy state machine. No WordPress dependency.
 * All calls must be enclosed in a database transaction by the caller.
 */
declare(strict_types=1);
namespace ZaneStudyBuddy;

final class ApiError extends \RuntimeException {
    public int $status;
    public function __construct(int $status, string $message) {
        parent::__construct($message);
        $this->status = $status;
    }
}

final class Engine {
    const STAKE = 1000;
    const BONUS = 500;
    const DURATIONS = [25, 50, 120];
    const DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    const TYPES = ['oneOnOne','group'];

    public static function initial(): array {
        return ['users'=>[], 'sessions'=>[], 'circles'=>[], 'registration'=>['minute'=>0,'count'=>0]];
    }
    private static function fail(int $status, string $message): never { throw new ApiError($status, $message); }
    private static function open(array $s): bool { return in_array($s['status'], ['waiting','matched','active'], true); }
    private static function clean($v, int $min, int $max, string $label): string {
        if (!is_string($v) || !preg_match('//u', $v) || preg_match('/[\x00-\x1F\x7F]/u', $v)) self::fail(400, 'Invalid '.$label);
        $v=trim($v);
        $n=function_exists('mb_strlen') ? mb_strlen($v,'UTF-8') : strlen($v);
        if ($n<$min || $n>$max) self::fail(400,'Invalid '.$label);
        return $v;
    }
    private static function allowed($v, array $choices, string $label) {
        if (!in_array($v,$choices,true)) self::fail(400,'Invalid '.$label);
        return $v;
    }
    private static function fold(string $v): string { return function_exists('mb_strtolower') ? mb_strtolower($v,'UTF-8') : strtolower($v); }
    private static function iso(int $ms): string { return gmdate('Y-m-d\TH:i:s',intdiv($ms,1000)).'.'.str_pad((string)($ms%1000),3,'0',STR_PAD_LEFT).'Z'; }
    private static function current(array $state, string $actor): ?string {
        foreach($state['sessions'] as $id=>$s) if(self::open($s))
            foreach($s['members'] as $m) if($m['id']===$actor && empty($m['left'])) return (string)$id;
        return null;
    }
    private static function settle(array &$state, int $now): void {
        foreach($state['sessions'] as &$s) {
            if($s['status']==='active' && $now >= $s['start']+$s['duration']*60000) {
                foreach($s['members'] as &$m) {
                    if(!empty($m['left'])) continue;
                    $state['users'][$m['id']]['credits']+=self::STAKE+self::BONUS;
                    $state['users'][$m['id']]['completed']++;
                    $m['delta']+=self::BONUS;
                }
                unset($m);
                $s['status']='completed'; $s['ended']=$now;
            }
            if(in_array($s['status'],['waiting','matched'],true) && $now-$s['touched']>1800000) {
                $s['status']='cancelled'; $s['ended']=$now;
            }
        }
        unset($s);
    }
    private static function summary(array $state, array $s, ?string $actor, int $now): array {
        $members=[]; $me=null;
        foreach($s['members'] as $m) {
            if($m['id']===$actor) $me=$m;
            $members[]=['name'=>$state['users'][$m['id']]['name'],'ready'=>$m['ready'],'left'=>!empty($m['left']),'isMe'=>$m['id']===$actor,'lastSeen'=>$m['lastSeen']];
        }
        $result=null;
        if($me!==null && (!self::open($s)||!empty($me['left']))) {
            $delta=$me['delta'];
            $result=['creditsAwarded'=>max(0,$delta),'creditsPenalty'=>max(0,-$delta),'balance'=>$state['users'][$actor]['credits']];
        }
        $ping=$s['ping'];
        return ['sessionId'=>$s['id'],'status'=>$s['status'],'duration'=>$s['duration'],'connectionType'=>$s['type'],'examType'=>$s['category'],'circleShareToken'=>$s['circle'],'startTime'=>$s['start']!==null?self::iso($s['start']):null,'endTime'=>$s['start']!==null?$s['start']+$s['duration']*60000:null,'serverNow'=>$now,'stakeAmount'=>self::STAKE,'capacity'=>$s['capacity'],'members'=>$members,'lastPing'=>$ping?['from'=>$state['users'][$ping['id']]['name'],'at'=>$ping['at'],'isMe'=>$ping['id']===$actor]:null,'result'=>$result];
    }
    private static function circleView(array $state,array $c,?string $actor): array {
        return ['shareToken'=>$c['id'],'creatorName'=>$state['users'][$c['owner']]['name'],'isOwner'=>$c['owner']===$actor,'isMember'=>in_array($actor,$c['members'],true),'title'=>$c['title'],'category'=>$c['category'],'duration'=>$c['duration'],'days'=>$c['days'],'time'=>$c['time'],'connectionType'=>$c['type'],'maxParticipants'=>$c['capacity'],'participantCount'=>count($c['members']),'description'=>$c['description'],'status'=>$c['cancelled']?'cancelled':(count($c['members']) >= $c['capacity']?'full':'open'),'createdAt'=>self::iso($c['created'])];
    }
    private static function join(array &$state,string $actor,string $type,int $duration,?string $category,?string $circle,int $capacity,int $now,callable $newId): array {
        $current=self::current($state,$actor);
        if($current!==null) {
            $s=$state['sessions'][$current];
            if($s['type']===$type && $s['duration']===$duration && $s['category']===$category && $s['circle']===$circle) return $s;
            self::fail(409,'Finish or leave your existing session first.');
        }
        if($state['users'][$actor]['credits']<self::STAKE) self::fail(409,'You need 1,000 virtual credits. Request a practice refill from home.');
        $id=null;
        foreach($state['sessions'] as $sid=>$s) {
            if(in_array($s['status'],['waiting','matched'],true) && $s['type']===$type && $s['duration']===$duration && $s['category']===$category && $s['circle']===$circle && count($s['members'])<$s['capacity']) { $id=$sid; break; }
        }
        if($id===null) {
            if(count($state['sessions'])>=20000) self::fail(507,'Session storage limit reached.');
            $id=$newId();
            $state['sessions'][$id]=['id'=>$id,'type'=>$type,'duration'=>$duration,'category'=>$category,'circle'=>$circle,'capacity'=>$capacity,'status'=>'waiting','members'=>[],'start'=>null,'created'=>$now,'touched'=>$now,'ping'=>null];
        }
        $s=&$state['sessions'][$id];
        $s['members'][]=['id'=>$actor,'ready'=>false,'lastSeen'=>$now,'delta'=>0];
        $s['touched']=$now;
        if(count($s['members'])>=2) $s['status']='matched';
        return $s;
    }

    public static function run(array &$state,array $req,int $now,?callable $newId=null) {
        $newId=$newId??static fn()=>bin2hex(random_bytes(16));
        $method=$req['method']??''; $path=$req['path']??'';
        $actor=$req['actor']??null; $body=$req['body']??[]; $q=$req['query']??[];
        if(!in_array($method,['GET','POST'],true) || !is_string($path) || !preg_match('~^[a-z]+(?:/[a-zA-Z0-9_-]+){0,2}$~D',$path) || !is_array($body) || !is_array($q)) self::fail(400,'Invalid request.');
        if($actor!==null && (!is_string($actor)||!preg_match('/^[a-f0-9]{64}$/D',$actor))) self::fail(400,'Invalid identity.');
        $parts=explode('/',$path); [$kind,$id,$action]=array_pad($parts,3,null);
        if($method==='GET' && $path==='health') return ['status'=>'ok','backend'=>'wordpress'];
        self::settle($state,$now);
        $users=&$state['users']; $sessions=&$state['sessions']; $circles=&$state['circles'];
        if($method==='POST' && $path==='profile') {
            if(!$actor) self::fail(401,'Missing device identity.');
            $name=self::clean($body['name']??null,2,30,'alias');
            if(isset($users[$actor])) return ['name'=>$users[$actor]['name'],'credits'=>$users[$actor]['credits']];
            foreach($users as $u) if(self::fold($u['name'])===self::fold($name)) self::fail(409,'That alias is taken. Choose a different alias.');
            if(count($users)>=5000) self::fail(507,'Profile storage limit reached.');
            $minute=intdiv($now,60000);
            if(($state['registration']['minute']??0)!==$minute) $state['registration']=['minute'=>$minute,'count'=>0];
            if($state['registration']['count']>=30) self::fail(429,'Too many new profiles. Retry shortly.');
            $state['registration']['count']++;
            $users[$actor]=['name'=>$name,'credits'=>self::STAKE,'completed'=>0];
            return ['name'=>$name,'credits'=>self::STAKE];
        }
        if($method==='GET' && $path==='stats') {
            $active=0; $today=0; $day=gmdate('Y-m-d',intdiv($now,1000));
            foreach($sessions as $s) {
                if(gmdate('Y-m-d',intdiv($s['created'],1000))===$day) $today++;
                if($s['status']==='active') foreach($s['members'] as $m)
                    if(empty($m['left']) && $now-$m['lastSeen']<45000) $active++;
            }
            return ['activeNow'=>$active,'totalUsers'=>count($users),'totalSessions'=>count($sessions),'sessionsToday'=>$today];
        }
        if($method==='GET' && $path==='leaderboard') {
            $list=[]; foreach($users as $u) $list[]=['userName'=>$u['name'],'totalCredits'=>$u['credits'],'sessionsCompleted'=>$u['completed']];
            usort($list,static fn($a,$b)=>($b['totalCredits']<=>$a['totalCredits'])?:($b['sessionsCompleted']<=>$a['sessionsCompleted']));
            return array_slice($list,0,20);
        }
        if($method==='GET' && $path==='circles') {
            $list=[];
            foreach($circles as $c) {
                if($c['cancelled']) continue;
                if(!empty($q['category']) && $q['category']!==$c['category']) continue;
                if(!empty($q['connectionType']) && $q['connectionType']!==$c['type']) continue;
                if(!empty($q['duration']) && (string)$q['duration']!==(string)$c['duration']) continue;
                if(!empty($q['day']) && !in_array($q['day'],$c['days'],true)) continue;
                if(!empty($q['search']) && !str_contains(self::fold($c['title'].' '.$c['category'].' '.$c['description']),self::fold(substr((string)$q['search'],0,80)))) continue;
                $list[]=self::circleView($state,$c,$actor);
            }
            usort($list,static fn($a,$b)=>strcmp($b['createdAt'],$a['createdAt']));
            return $list;
        }
        if($method==='GET' && $kind==='circles' && $id!==null && $action===null) {
            if(!isset($circles[$id])) self::fail(404,'Circle not found.');
            return self::circleView($state,$circles[$id],$actor);
        }
        if(!$actor || !isset($users[$actor])) self::fail(401,'Choose a study alias first.');
        $u=&$users[$actor];
        if($path==='profile' && $method==='GET') return ['name'=>$u['name'],'credits'=>$u['credits'],'activeSession'=>self::current($state,$actor)];
        if($method==='POST') {
            $minute=intdiv($now,60000);
            if(($u['writeMinute']??-1)!==$minute) { $u['writeMinute']=$minute; $u['writeCount']=0; }
            if($u['writeCount']>=30) self::fail(429,'Too many requests. Retry shortly.');
            $u['writeCount']++;
        }
        if($method==='POST' && $path==='sessions') {
            $type=self::allowed($body['connectionType']??null,self::TYPES,'environment');
            $duration=self::allowed($body['duration']??null,self::DURATIONS,'duration');
            $category=empty($body['examType'])?null:self::clean($body['examType'],1,50,'category');
            $s=self::join($state,$actor,$type,$duration,$category,null,$type==='group'?4:2,$now,$newId);
            return self::summary($state,$s,$actor,$now);
        }
        if($kind==='sessions' && $id!==null) {
            if(!isset($sessions[$id])) self::fail(404,'Session not found.');
            $s=&$sessions[$id]; $idx=null;
            foreach($s['members'] as $i=>$member) if($member['id']===$actor) { $idx=$i; break; }
            if($idx===null) self::fail(403,'You are not a member of this session.');
            $m=&$s['members'][$idx];
            if($method==='GET' && $action===null) {
                if(self::open($s) && empty($m['left']) && $now-$m['lastSeen']>=15000) $m['lastSeen']=$now;
                return self::summary($state,$s,$actor,$now);
            }
            if($method!=='POST') self::fail(405,'Method not allowed.');
            if($action==='complete') {
                if($s['status']==='completed') return self::summary($state,$s,$actor,$now);
                self::fail(409,'The server timer has not ended.');
            }
            if($action==='ready') {
                if($s['status']==='active' && $m['ready'] && empty($m['left'])) return self::summary($state,$s,$actor,$now);
                if(!in_array($s['status'],['waiting','matched'],true)) self::fail(409,'Lobby is closed.');
                if(!empty($m['left'])) self::fail(409,'You left this session.');
                $m['ready']=true; $m['lastSeen']=$now; $s['touched']=$now;
                $ready=count($s['members'])>=2;
                foreach($s['members'] as $x) if(!$x['ready']) $ready=false;
                if($ready) {
                    foreach($s['members'] as $x) if($users[$x['id']]['credits']<self::STAKE) self::fail(409,'A participant has insufficient credits.');
                    foreach($s['members'] as $x) $users[$x['id']]['credits']-=self::STAKE;
                    $s['start']=$now; $s['status']='active';
                }
                return self::summary($state,$s,$actor,$now);
            }
            if($action==='ping') {
                if($s['status']!=='active'||!empty($m['left'])) self::fail(409,'Session is not active.');
                if(isset($m['lastPing']) && $now-$m['lastPing']<15000) self::fail(429,'Wait before sending another pulse.');
                $m['lastPing']=$now; $m['lastSeen']=$now; $s['ping']=['id'=>$actor,'at'=>$now];
                return self::summary($state,$s,$actor,$now);
            }
            if($action==='forfeit') {
                if(!self::open($s)||!empty($m['left'])) return self::summary($state,$s,$actor,$now);
                if($s['status']!=='active') {
                    unset($m); array_splice($s['members'],$idx,1); $s['touched']=$now;
                    $n=count($s['members']); $s['status']=$n===0?'cancelled':($n>=2?'matched':'waiting');
                    if(!$n) $s['ended']=$now;
                    return ['status'=>'cancelled','sessionId'=>$s['id']];
                }
                $m['left']=true; $m['delta']-=self::STAKE;
                $remaining=[]; foreach($s['members'] as $i=>$x) if(empty($x['left'])) $remaining[]=$i;
                $n=count($remaining);
                if(!$n) { $s['status']='forfeited'; $s['ended']=$now; }
                elseif($n===1) {
                    $i=$remaining[0]; $users[$s['members'][$i]['id']]['credits']+=2*self::STAKE;
                    $s['members'][$i]['delta']+=self::STAKE; $s['status']='forfeited'; $s['ended']=$now;
                } else {
                    $share=intdiv(self::STAKE,$n); $extra=self::STAKE-$share*$n;
                    foreach($remaining as $k=>$i) {
                        $amount=$share+($k===0?$extra:0);
                        $users[$s['members'][$i]['id']]['credits']+=$amount; $s['members'][$i]['delta']+=$amount;
                    }
                }
                return self::summary($state,$s,$actor,$now);
            }
            self::fail(404,'Unknown session action.');
        }
        if($method==='POST' && $path==='circles') {
            if(count($circles)>=5000) self::fail(507,'Circle storage limit reached.');
            $type=self::allowed($body['connectionType']??null,self::TYPES,'environment');
            $capacity=$type==='oneOnOne'?2:($body['maxParticipants']??4);
            if(!is_int($capacity)||$capacity<2||$capacity>20) self::fail(400,'Circle capacity must be 2–20.');
            $days=$body['days']??null;
            if(!is_array($days)||!count($days)||count($days)>7) self::fail(400,'Choose valid days.');
            foreach($days as $d) self::allowed($d,self::DAYS,'day');
            $time=empty($body['time'])?null:$body['time'];
            if($time!==null && (!is_string($time)||!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/D',$time))) self::fail(400,'Invalid time.');
            $cid=$newId();
            $c=['id'=>$cid,'owner'=>$actor,'title'=>self::clean($body['title']??null,3,60,'title'),'category'=>self::clean($body['category']??null,1,50,'category'),'duration'=>self::allowed($body['duration']??null,self::DURATIONS,'duration'),'days'=>array_values(array_unique($days)),'time'=>$time,'type'=>$type,'capacity'=>$capacity,'members'=>[$actor],'description'=>empty($body['description'])?'':self::clean($body['description'],1,200,'description'),'cancelled'=>false,'created'=>$now];
            $circles[$cid]=$c; return self::circleView($state,$c,$actor);
        }
        if($kind==='circles' && $id!==null) {
            if(!isset($circles[$id])) self::fail(404,'Circle not found.');
            $c=&$circles[$id];
            if($method!=='POST') self::fail(405,'Method not allowed.');
            if($action==='cancel') {
                if($c['owner']!==$actor) self::fail(403,'Only the creator can cancel this circle.');
                $c['cancelled']=true;
                foreach($sessions as &$s) if($s['circle']===$id && in_array($s['status'],['waiting','matched'],true)) { $s['status']='cancelled'; $s['ended']=$now; }
                unset($s);
                return self::circleView($state,$c,$actor);
            }
            if($c['cancelled']) self::fail(409,'Circle has been cancelled.');
            if($action==='join'||$action==='start') {
                if(!in_array($actor,$c['members'],true)) {
                    if(count($c['members']) >= $c['capacity']) self::fail(409,'Circle is full.');
                    $c['members'][]=$actor;
                }
                if($action==='join') return self::circleView($state,$c,$actor);
                $s=self::join($state,$actor,$c['type'],$c['duration'],$c['category'],$c['id'],$c['capacity'],$now,$newId);
                return self::summary($state,$s,$actor,$now);
            }
            if($action==='leave') {
                if($c['owner']===$actor) self::fail(409,'Creators can cancel their circle instead.');
                $current=self::current($state,$actor);
                if($current!==null && $sessions[$current]['circle']===$id) self::fail(409,'Leave your current focus session first.');
                $c['members']=array_values(array_filter($c['members'],static fn($x)=>$x!==$actor));
                return self::circleView($state,$c,$actor);
            }
        }
        if($method==='POST' && $path==='practice') {
            if(self::current($state,$actor)!==null) self::fail(409,'Finish or leave your current session first.');
            if($u['credits']>=self::STAKE) self::fail(409,'You already have enough credits.');
            if(isset($u['lastPractice']) && $now-$u['lastPractice']<86400000) self::fail(429,'A refill is available once per day.');
            $u['credits']=self::STAKE; $u['lastPractice']=$now;
            return ['credits'=>$u['credits']];
        }
        self::fail(404,'Unknown route.');
    }
}
