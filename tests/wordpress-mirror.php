<?php
declare(strict_types=1);
require __DIR__.'/../wordpress/zane-study-buddy/engine.php';
require __DIR__.'/../wordpress/zane-study-buddy/mirror.php';
use ZaneStudyBuddy\Engine;
use ZaneStudyBuddy\Mirror;
use ZaneStudyBuddy\ApiError;
function check(bool $v):void{if(!$v)throw new RuntimeException('Assertion failed');}
function deny(callable $f,int $status):void{try{$f();}catch(ApiError $e){check($e->status===$status);return;}throw new RuntimeException('Expected rejection');}
$now=1700000000000;$s=Engine::initial();$a=str_repeat('a',64);$b=str_repeat('b',64);
$run=function($actor,$path,$method='GET',$body=[])use(&$s,$now){return Engine::run($s,compact('actor','path','method','body'),$now);};
$run($a,'profile','POST',['name'=>'A student']);$run($b,'profile','POST',['name'=>'B student']);
$p=['connectionType'=>'oneOnOne','duration'=>25];
$id=$run($a,'sessions','POST',$p)['sessionId'];$run($b,'sessions','POST',$p);$run($a,"sessions/$id/ready",'POST');$run($b,"sessions/$id/ready",'POST');
$s['_mirror']=['dataset'=>str_repeat('a',32),'revision'=>1,'at'=>$now];
check(Mirror::accept(null,$s));check(!Mirror::accept($s,$s));
$new=$s;$new['_mirror']['revision']=2;check(Mirror::accept($s,$new));check(!Mirror::accept($new,$s));
$other=$new;$other['_mirror']['dataset']=str_repeat('b',32);deny(fn()=>Mirror::accept($new,$other),409);
$req=['actor'=>$a,'method'=>'GET','path'=>"sessions/$id"];
$before=$s;$out=Mirror::read($s,$req,$now+26*60000);
check($out['data']['status']==='active');check($out['data']['serverNow']===$now+26*60000);check($s===$before);
deny(fn()=>Mirror::read($s,['actor'=>$a,'method'=>'POST','path'=>"sessions/$id/complete"],$now),503);
deny(fn()=>Mirror::read($s,['actor'=>str_repeat('c',64),'method'=>'GET','path'=>'profile'],$now),503);
deny(fn()=>Mirror::read($s,$req,$now+86400001),503);
echo "PASS: monotonic snapshot, dataset isolation, read-only timer, stale/missing records, mutation denial\n";
