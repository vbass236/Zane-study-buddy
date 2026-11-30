<?php
declare(strict_types=1);
require __DIR__.'/../wordpress/zane-study-buddy/engine.php';
use ZaneStudyBuddy\Engine;
use ZaneStudyBuddy\ApiError;

function eq($actual,$expected): void {
    if($actual!==$expected) throw new RuntimeException('Expected '.json_encode($expected).', got '.json_encode($actual));
}
function denied(callable $fn,int $status): void {
    try { $fn(); } catch(ApiError $e) { eq($e->status,$status); return; }
    throw new RuntimeException('Expected API error '.$status);
}
final class Fixture {
    private array $state;
    private int $seq=0;
    public int $now=1700000000000;
    public array $ids;
    public function __construct() {
        $this->state=Engine::initial();
        $this->ids=array_map(static fn($s)=>str_repeat($s,64),['a','b','c','d','e']);
        foreach($this->ids as $i=>$a) $this->call($a,'profile','POST',['name'=>'Buddy '.$i]);
    }
    public function call(?string $actor,string $path,string $method='GET',array $body=[],array $query=[]) {
        // Copy + JSON persistence models transaction rollback and a new PHP request.
        $next=json_decode(json_encode($this->state,JSON_THROW_ON_ERROR),true,512,JSON_THROW_ON_ERROR);
        $result=Engine::run($next,compact('actor','path','method','body','query'),$this->now,fn()=>'id'.(++$this->seq));
        $this->state=$next;
        return $result;
    }
    public function match(string $type='oneOnOne',int $count=2): string {
        $s=null;
        foreach(array_slice($this->ids,0,$count) as $a) $s=$this->call($a,'sessions','POST',['connectionType'=>$type,'duration'=>25,'examType'=>'JAMB']);
        return $s['sessionId'];
    }
    public function ready(string $id,int $count=2): void {
        foreach(array_slice($this->ids,0,$count) as $a) $this->call($a,"sessions/$id/ready",'POST');
    }
}
$tests=[];
$tests['identity and session authorization']=static function(){
    $f=new Fixture(); [$a,$b,$c]=$f->ids; $id=$f->match();
    denied(fn()=>$f->call($c,"sessions/$id/ready",'POST'),403);
    denied(fn()=>$f->call(null,"sessions/$id"),401);
    denied(fn()=>$f->call('arbitrary','profile','POST',['name'=>'Fake']),400);
    denied(fn()=>$f->call(str_repeat('f',64),'profile','POST',['name'=>'buddy 0']),409);
    denied(fn()=>$f->call($a,"sessions/$id/complete",'POST'),409);
    denied(fn()=>$f->call($a,'sessions','POST',['duration'=>5,'connectionType'=>'group']),400);
};
$tests['stakes charged once and server clock settles once']=static function(){
    $f=new Fixture(); [$a,$b]=$f->ids; $id=$f->match(); $f->ready($id);
    $f->call($b,"sessions/$id/ready",'POST');
    eq($f->call($a,'profile')['credits'],0);
    denied(fn()=>$f->call($a,'practice','POST'),409);
    $s=$f->call($a,"sessions/$id");
    eq($s['endTime'],$f->now+25*60000);
    $f->now+=25*60000-1;
    denied(fn()=>$f->call($a,"sessions/$id/complete",'POST'),409);
    $f->now++;
    $s=$f->call($a,"sessions/$id");
    eq($s['status'],'completed');eq($s['result']['creditsAwarded'],500);
    eq($f->call($a,'profile')['credits'],1500);
    $f->call($b,"sessions/$id/complete",'POST');
    eq($f->call($b,'profile')['credits'],1500);
};
$tests['forfeit replay and free lobby exit']=static function(){
    $f=new Fixture(); [$a,$b,$c]=$f->ids; $id=$f->match();$f->ready($id);
    $f->call($a,"sessions/$id/forfeit",'POST');
    $f->call($a,"sessions/$id/forfeit",'POST');
    eq($f->call($a,'profile')['credits'],0);eq($f->call($b,'profile')['credits'],2000);
    $s=$f->call($c,'sessions','POST',['duration'=>50,'connectionType'=>'oneOnOne']);
    $f->call($c,'sessions/'.$s['sessionId'].'/forfeit','POST');
    eq($f->call($c,'profile')['credits'],1000);
};
$tests['group capacity, payouts and conservation']=static function(){
    $f=new Fixture(); [$a,$b,$c,$d,$e]=$f->ids; $id=$f->match('group',4);
    eq(count($f->call($a,"sessions/$id")['members']),4);
    $other=$f->call($e,'sessions','POST',['duration'=>25,'connectionType'=>'group','examType'=>'JAMB']);
    if($other['sessionId']===$id) throw new RuntimeException('Group overbooked');
    denied(fn()=>$f->call($a,'sessions','POST',['duration'=>50,'connectionType'=>'group']),409);
    $f->ready($id,4);
    $f->call($a,"sessions/$id/forfeit",'POST');
    eq($f->call($b,"sessions/$id")['status'],'active');
    eq($f->call($b,'profile')['credits']+$f->call($c,'profile')['credits']+$f->call($d,'profile')['credits'],1000);
    $f->call($b,"sessions/$id/forfeit",'POST');
    $f->call($c,"sessions/$id/forfeit",'POST');
    eq($f->call($d,"sessions/$id")['status'],'forfeited');
    $sum=0;foreach([$a,$b,$c,$d] as $x)$sum+=$f->call($x,'profile')['credits'];
    eq($sum,4000);
};
$tests['circle ownership, isolation, cancellation and search']=static function(){
    $f=new Fixture(); [$a,$b,$c]=$f->ids;
    $circle=$f->call($a,'circles','POST',['title'=>'JAMB night class','category'=>'JAMB','duration'=>25,'days'=>['Mon'],'time'=>'19:00','connectionType'=>'oneOnOne']);
    $cid=$circle['shareToken'];
    $pub=$f->call($c,'sessions','POST',['duration'=>25,'connectionType'=>'oneOnOne','examType'=>'JAMB']);
    $s=$f->call($a,"circles/$cid/start",'POST');
    if($pub['sessionId']===$s['sessionId']) throw new RuntimeException('Circle crossed into public lobby');
    $f->call($b,"circles/$cid/join",'POST');
    denied(fn()=>$f->call($c,"circles/$cid/join",'POST'),409);
    denied(fn()=>$f->call($b,"circles/$cid/cancel",'POST'),403);
    eq($f->call($b,"circles/$cid/start",'POST')['sessionId'],$s['sessionId']);
    denied(fn()=>$f->call($b,"circles/$cid/leave",'POST'),409);
    eq(count($f->call($a,'circles','GET',[],['search'=>'night','day'=>'Mon'])),1);
    $f->call($a,"circles/$cid/cancel",'POST');
    eq($f->call($b,'sessions/'.$s['sessionId'])['status'],'cancelled');
    eq($f->call($a,'circles'),[]);
};
$tests['heartbeat, pulse limit, expiration and refill']=static function(){
    $f=new Fixture(); [$a,$b,$c]=$f->ids; $id=$f->match(); $f->ready($id);
    $f->call($a,"sessions/$id/ping",'POST');
    denied(fn()=>$f->call($a,"sessions/$id/ping",'POST'),429);
    $f->now+=16000;
    $s=$f->call($b,"sessions/$id");
    eq($s['members'][1]['lastSeen'],$f->now);
    eq($s['lastPing']['from'],'Buddy 0');
    $f->call($a,"sessions/$id/forfeit",'POST');
    eq($f->call($a,'practice','POST')['credits'],1000);
    denied(fn()=>$f->call($a,'practice','POST'),409);
    $s=$f->call($c,'sessions','POST',['duration'=>50,'connectionType'=>'oneOnOne']);
    $f->now+=31*60000;
    eq($f->call($c,'sessions/'.$s['sessionId'])['status'],'cancelled');
};
$tests['no raw identity in public payloads and bounded writes']=static function(){
    $f=new Fixture(); [$a,$b]=$f->ids;
    $id=$f->match();
    $s=$f->call($a,"sessions/$id");
    if(str_contains(json_encode($s),$a)||str_contains(json_encode($s),$b)) throw new RuntimeException('Identity leaked');
    for($i=0;$i<29;$i++)$f->call($a,'sessions','POST',['duration'=>25,'connectionType'=>'oneOnOne','examType'=>'JAMB']);
    denied(fn()=>$f->call($a,'sessions','POST',['duration'=>25,'connectionType'=>'oneOnOne','examType'=>'JAMB']),429);
};
foreach($tests as $name=>$fn){$fn();echo "PASS: $name\n";}
echo count($tests)." PHP scenarios passed.\n";
