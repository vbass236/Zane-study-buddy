import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import handler from '../api/buddy.js';
function response(){return {statusCode:0,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(v){this.data=v;return this}}}
test('WordPress provider forwards identity hash and secret header, not raw bearer',async()=>{
 const old={...process.env},original=globalThis.fetch;
 try{
   process.env.STUDY_BUDDY_BACKEND='wordpress';
   process.env.WORDPRESS_API_URL='https://example.test/wp-json/zane-study-buddy/v1/dispatch';
   process.env.STUDY_BUDDY_SECRET='s'.repeat(40);
   const token='a'.repeat(64);
   globalThis.fetch=async(url,opt)=>{
     assert.equal(url,process.env.WORDPRESS_API_URL);
     assert.equal(opt.redirect,'error');
     assert.equal(opt.headers['X-ZSB-Secret'],process.env.STUDY_BUDDY_SECRET);
     const body=JSON.parse(opt.body);
     assert.equal(body.actor,createHash('sha256').update(token).digest('hex'));
     assert.equal(body.path,'profile');assert.equal(body.method,'POST');
     assert.equal(body.secret,undefined);assert.equal(body.query.secret,undefined);
     assert.ok(!opt.body.includes(token));
     return {status:200,json:async()=>({status:200,data:{name:'Buddy',credits:1000}})};
   };
   const res=response();
   await handler({method:'POST',query:{route:'profile',secret:'spoof'},headers:{authorization:'Bearer '+token},body:{name:'Buddy'}},res);
   assert.equal(res.statusCode,200);assert.equal(res.data.credits,1000);
   globalThis.fetch=async()=>({status:409,json:async()=>({status:409,data:{error:'Lobby closed'}})});
   const conflict=response();await handler({method:'GET',query:{route:'profile'},headers:{}},conflict);assert.equal(conflict.statusCode,409);
   globalThis.fetch=async()=>{throw Error('offline')};
   const unavailable=response();await handler({method:'GET',query:{route:'profile'},headers:{}},unavailable);assert.equal(unavailable.statusCode,503);
 }finally{globalThis.fetch=original;for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old)}
});
test('Sheets remains selectable and WordPress requires HTTPS',async()=>{
 const old={...process.env},original=globalThis.fetch;
 try{
   process.env.STUDY_BUDDY_BACKEND='sheets';
   process.env.APPS_SCRIPT_URL='https://script.google.com/macros/s/example/exec';
   process.env.STUDY_BUDDY_SECRET='s'.repeat(40);
   globalThis.fetch=async(url,opt)=>{assert.equal(url,process.env.APPS_SCRIPT_URL);assert.equal(JSON.parse(opt.body).secret,process.env.STUDY_BUDDY_SECRET);return {status:200,json:async()=>({status:200,data:{status:'ok'}})}};
   const res=response();await handler({method:'GET',query:{route:'health'},headers:{}},res);assert.equal(res.statusCode,200);
   process.env.STUDY_BUDDY_BACKEND='wordpress';process.env.WORDPRESS_API_URL='http://example.test/wp-json/zane-study-buddy/v1/dispatch';
   globalThis.fetch=async()=>{throw Error('must not call')};
   const insecure=response();await handler({method:'GET',query:{route:'health'},headers:{}},insecure);assert.equal(insecure.statusCode,503);
 }finally{globalThis.fetch=original;for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old)}
});

test('Sheets first, versioned mirror, no raw snapshot returned, safe outage fallback',async()=>{
 const old={...process.env},original=globalThis.fetch;
 try{
   process.env.STUDY_BUDDY_BACKEND='sheets-fallback';
   process.env.APPS_SCRIPT_URL='https://script.google.com/macros/s/example/exec';
   process.env.WORDPRESS_API_URL='https://example.test/wp-json/zane-study-buddy/v1/dispatch';
   process.env.STUDY_BUDDY_SECRET='s'.repeat(40);
   const snap={users:{},sessions:{},circles:{},_mirror:{dataset:'a'.repeat(32),revision:7,at:1700000000000}};
   const req={method:'GET',query:{route:'stats'},headers:{}};
   const calls=[];
   globalThis.fetch=async(url,opt)=>{
     const body=JSON.parse(opt.body);calls.push([url,body.path]);
     if(url===process.env.APPS_SCRIPT_URL){assert.equal(body.mirror,true);return {status:200,json:async()=>({status:200,data:{totalUsers:5},snapshot:snap})}}
     assert.equal(body.path,'mirror_import');assert.deepEqual(body.snapshot,snap);
     return {status:200,json:async()=>({status:200,data:{accepted:true,revision:7}})};
   };
   const primary=response();await handler(req,primary);
   assert.deepEqual(primary.data,{totalUsers:5});assert.equal(primary.headers['X-ZSB-Backend'],'sheets');assert.equal(calls.length,2);
   globalThis.fetch=async(url,opt)=>{
     const body=JSON.parse(opt.body);calls.push([url,body.path]);
     if(url===process.env.APPS_SCRIPT_URL)throw Error('timeout');
     assert.equal(body.path,'mirror_read');assert.equal(body.request.path,'stats');
     return {status:200,json:async()=>({status:200,data:{data:{totalUsers:5},snapshotAt:snap._mirror.at,revision:7}})};
   };
   const backup=response();await handler(req,backup);
   assert.equal(backup.headers['X-ZSB-Backend'],'wordpress-readonly');assert.equal(backup.headers['X-ZSB-Snapshot-At'],String(snap._mirror.at));assert.deepEqual(backup.data,{totalUsers:5});
   calls.length=0;
   const write=response();await handler({...req,method:'POST',query:{route:'sessions'},body:{duration:25}},write);
   assert.equal(write.statusCode,503);assert.equal(calls.length,1);assert.equal(calls[0][0],process.env.APPS_SCRIPT_URL);
   const internal=response();await handler({...req,query:{route:'mirror_import'}},internal);assert.equal(internal.statusCode,400);
 }finally{globalThis.fetch=original;for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old)}
});
test('mirror outage never replays confirmed writes; primary 4xx stays authoritative',async()=>{
 const old={...process.env},original=globalThis.fetch;
 try{
   process.env.STUDY_BUDDY_BACKEND='sheets-fallback';
   process.env.APPS_SCRIPT_URL='https://script.google.com/macros/s/example/exec';
   process.env.WORDPRESS_API_URL='https://example.test/wp-json/zane-study-buddy/v1/dispatch';
   process.env.STUDY_BUDDY_SECRET='s'.repeat(40);
   const req={method:'POST',query:{route:'sessions'},headers:{},body:{duration:25}};
   let count=0;
   globalThis.fetch=async(url)=>{count++;if(url===process.env.WORDPRESS_API_URL)throw Error('backup down');return {status:200,json:async()=>({status:200,data:{sessionId:'abc'},snapshot:{_mirror:{revision:1}}})}};
   const res=response();await handler(req,res);
   assert.equal(res.statusCode,200);assert.equal(res.data.sessionId,'abc');assert.equal(res.headers['X-ZSB-Backend'],'sheets-backup-lagging');assert.equal(count,2);
   count=0;globalThis.fetch=async(url)=>{count++;assert.equal(url,process.env.APPS_SCRIPT_URL);return {status:200,json:async()=>({status:409,data:{error:'Lobby closed'}})}};
   const conflict=response();await handler(req,conflict);assert.equal(conflict.statusCode,409);assert.equal(count,1);
   globalThis.fetch=async(url)=>{if(url===process.env.APPS_SCRIPT_URL)throw Error('down');return {status:503,json:async()=>({status:503,data:{error:'No snapshot'}})}};
   const missing=response();await handler({method:'GET',query:{route:'stats'},headers:{}},missing);assert.equal(missing.statusCode,503);assert.equal(missing.headers['X-ZSB-Backend'],'paused');
 }finally{globalThis.fetch=original;for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old)}
});
