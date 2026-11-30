import {createHash} from 'node:crypto';
const reply=(res,status,data)=>{res.setHeader('Cache-Control','no-store');return res.status(status).json(data)};
export default async function handler(req,res){
 const env=process.env, backend=env.STUDY_BUDDY_BACKEND|| (env.WORDPRESS_API_URL?'wordpress':'sheets');
 const secret=env.STUDY_BUDDY_SECRET;
 if(!['wordpress','sheets'].includes(backend))return reply(res,503,{error:'Invalid backend selection.'});
 const url=backend==='wordpress'?env.WORDPRESS_API_URL:env.APPS_SCRIPT_URL;
 if(!url||!secret)return reply(res,503,{error:'Live backend is not configured. Use local demo or configure deployment.'});
 let parsed;try{parsed=new URL(url)}catch{return reply(res,503,{error:'Invalid backend URL.'})}
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.hash||secret.length<32)return reply(res,503,{error:'Invalid backend configuration.'});
 if(backend==='sheets'&&!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url))return reply(res,503,{error:'Invalid Sheets URL.'});
 if(backend==='wordpress'&&!(parsed.pathname.endsWith('/wp-json/zane-study-buddy/v1/dispatch')||parsed.searchParams.get('rest_route')==='/zane-study-buddy/v1/dispatch'))return reply(res,503,{error:'Invalid WordPress REST endpoint.'});
 if(!['GET','POST'].includes(req.method))return reply(res,405,{error:'Method not allowed'});
 const path=String(req.query.route||'').replace(/^\/+|\/+$/g,'');
 if(!/^[a-z]+(?:\/[a-zA-Z0-9_-]+){0,2}$/.test(path))return reply(res,400,{error:'Invalid route'});
 const auth=String(req.headers.authorization||'');const token=auth.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 const actor=token?createHash('sha256').update(token).digest('hex'):null;
 const body=req.body||{};if(typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>4096)return reply(res,400,{error:'Invalid body'});
 const query=Object.fromEntries(Object.entries(req.query).filter(([key])=>['day','category','connectionType','duration','search'].includes(key)).map(([k,v])=>[k,String(v).slice(0,100)]));
 try{
   const envelope={actor,method:req.method,path,body,query};
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(backend==='wordpress'?{'X-ZSB-Secret':secret}:{})},body:JSON.stringify(backend==='sheets'?{...envelope,secret}:envelope),redirect:backend==='wordpress'?'error':'follow',signal:AbortSignal.timeout(20000)});
   const result=await r.json();
   if(!Number.isInteger(result.status)||result.status<200||result.status>599||!('data'in result))throw Error('Invalid backend response');
   if(backend==='wordpress'&&r.status!==result.status)throw Error('Invalid backend status');
   return reply(res,result.status,result.data);
 }catch{return reply(res,503,{error:'Live backend unavailable. No local fallback was used; retry safely.'})}
}
