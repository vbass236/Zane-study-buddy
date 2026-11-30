import {createHash} from 'node:crypto';
const reply=(res,status,data)=>{res.setHeader('Cache-Control','no-store');return res.status(status).json(data)};
export default async function handler(req,res){
 const {APPS_SCRIPT_URL:url,STUDY_BUDDY_SECRET:secret}=process.env;
 if(!url||!secret)return reply(res,503,{error:'Live Sheets backend is not configured. Use local demo or configure deployment.'});
 if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)||secret.length<32)return reply(res,503,{error:'Invalid backend configuration'});
 if(!['GET','POST'].includes(req.method))return reply(res,405,{error:'Method not allowed'});
 const path=String(req.query.route||'').replace(/^\/+|\/+$/g,'');
 if(!/^[a-z]+(?:\/[a-zA-Z0-9_-]+){0,2}$/.test(path))return reply(res,400,{error:'Invalid route'});
 const auth=String(req.headers.authorization||'');const token=auth.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 const actor=token?createHash('sha256').update(token).digest('hex'):null;
 const body=req.body||{};if(typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>4096)return reply(res,400,{error:'Invalid body'});
 const query=Object.fromEntries(Object.entries(req.query).filter(([key])=>['day','category','connectionType','duration','search'].includes(key)).map(([k,v])=>[k,String(v).slice(0,100)]));
 try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,actor,method:req.method,path,body,query}),signal:AbortSignal.timeout(20000)});
   if(!r.ok)throw Error('Backend failure');const result=await r.json();
   if(!Number.isInteger(result.status)||result.status<200||result.status>599||!('data'in result))throw Error('Invalid backend response');
   return reply(res,result.status,result.data);
 }catch{return reply(res,503,{error:'Sheets unavailable. No local fallback was used; retry safely.'})}
}
