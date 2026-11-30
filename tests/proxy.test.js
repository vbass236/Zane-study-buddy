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
