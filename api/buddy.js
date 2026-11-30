import {createHash} from 'node:crypto';
const reply=(res,status,data,backend,snapshotAt)=>{res.setHeader('Cache-Control','no-store');if(backend)res.setHeader('X-ZSB-Backend',backend);if(snapshotAt)res.setHeader('X-ZSB-Snapshot-At',String(snapshotAt));return res.status(status).json(data)};
function validURL(url,kind){
 try{const p=new URL(url);if(p.protocol!=='https:'||p.username||p.password||p.hash)return false;
 return kind==='sheets'?/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url):p.pathname.endsWith('/wp-json/zane-study-buddy/v1/dispatch')||p.searchParams.get('rest_route')==='/zane-study-buddy/v1/dispatch';
 }catch{return false}
}
async function request(url,kind,secret,envelope,timeout){
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(kind==='wordpress'?{'X-ZSB-Secret':secret}:{})},body:JSON.stringify(kind==='sheets'?{...envelope,secret}:envelope),redirect:kind==='wordpress'?'error':'follow',signal:AbortSignal.timeout(timeout)});
 const result=await r.json();
 if(!Number.isInteger(result.status)||result.status<200||result.status>599||!('data'in result))throw Error('Invalid backend response');
 if(kind==='wordpress'&&r.status!==result.status)throw Error('Invalid backend status');
 return result;
}
export default async function handler(req,res){
 const env=process.env,backend=env.STUDY_BUDDY_BACKEND||(env.APPS_SCRIPT_URL&&env.WORDPRESS_API_URL?'sheets-fallback':'sheets');
 const secret=env.STUDY_BUDDY_SECRET,sheets=env.APPS_SCRIPT_URL,wp=env.WORDPRESS_API_URL;
 if(!['wordpress','sheets','sheets-fallback'].includes(backend)||!secret||secret.length<32)return reply(res,503,{error:'Live backend is not configured. Use local demo or configure deployment.'});
 if((backend!=='wordpress'&&!validURL(sheets,'sheets'))||(backend!=='sheets'&&!validURL(wp,'wordpress')))return reply(res,503,{error:'Invalid backend configuration.'});
 if(!['GET','POST'].includes(req.method))return reply(res,405,{error:'Method not allowed'});
 const path=String(req.query.route||'').replace(/^\/+|\/+$/g,'');
 if(!/^[a-z]+(?:\/[a-zA-Z0-9_-]+){0,2}$/.test(path))return reply(res,400,{error:'Invalid route'});
 const auth=String(req.headers.authorization||'');const token=auth.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 const actor=token?createHash('sha256').update(token).digest('hex'):null;
 const body=req.body||{};if(typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>4096)return reply(res,400,{error:'Invalid body'});
 const query=Object.fromEntries(Object.entries(req.query).filter(([key])=>['day','category','connectionType','duration','search'].includes(key)).map(([k,v])=>[k,String(v).slice(0,100)]));
 const envelope={actor,method:req.method,path,body,query};
 if(backend!=='sheets-fallback'){
   try{const r=await request(backend==='sheets'?sheets:wp,backend,secret,envelope,20000);return reply(res,r.status,r.data,backend)}
   catch{return reply(res,503,{error:'Live backend unavailable. No local fallback was used; retry safely.'})}
 }
 // Sheets is the only write authority. A timeout is ambiguous: never replay a mutation on WordPress.
 let primary;
 try{primary=await request(sheets,'sheets',secret,{...envelope,mirror:true},12000)}catch{}
 if(primary&&primary.status<500){
   let source='sheets';
   if(primary.status===200){
     if(primary.snapshot){
       try{const copy=await request(wp,'wordpress',secret,{method:'POST',path:'mirror_import',snapshot:primary.snapshot},6000);if(copy.status!==200)source='sheets-backup-lagging'}
       catch{source='sheets-backup-lagging'}
     }else source='sheets-backup-lagging';
   }
   return reply(res,primary.status,primary.data,source);
 }
 if(req.method!=='GET')return reply(res,503,{error:'Sheets unavailable. Changes are paused; no request was replayed on WordPress. Reconnect before retrying.'},'paused');
 try{
   const backup=await request(wp,'wordpress',secret,{method:'POST',path:'mirror_read',request:envelope},6000);
   if(backup.status===200&&backup.data&&Number.isSafeInteger(backup.data.snapshotAt)&&'data'in backup.data)return reply(res,200,backup.data.data,'wordpress-readonly',backup.data.snapshotAt);
 }catch{}
 return reply(res,503,{error:'Sheets unavailable and no usable confirmed backup. Retry shortly.'},'paused');
}
