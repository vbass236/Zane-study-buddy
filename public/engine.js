/* Zane Study Buddy — deterministic session state machine. Copy into Engine.gs. */
function buddyState(){return {users:{},sessions:{},circles:{}}}
function buddyRun(state,req,now,newId){
 const fail=(status,error)=>{throw Object.assign(new Error(error),{status})};
 const ok=data=>({status:200,data});
 const {method,path,actor,body={},query={}}=req;
 const [kind,id,action]=path.split('/').filter(Boolean);
 const {users,sessions,circles}=state, all=o=>Object.values(o), own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const clean=(v,min,max,label)=>{if(typeof v!=='string'||v.trim().length<min||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v))fail(400,'Invalid '+label);return v.trim()};
 const allowed=(v,items,label)=>{if(!items.includes(v))fail(400,'Invalid '+label);return v};
 const player=()=>{if(!actor||!own(users,actor))fail(401,'Choose a study alias first.');return users[actor]};
 const open=s=>['waiting','matched','active'].includes(s.status);
 const summary=s=>{const me=s.members.find(m=>m.id===actor);return {sessionId:s.id,status:s.status,duration:s.duration,connectionType:s.type,examType:s.category,circleShareToken:s.circle,startTime:s.start?new Date(s.start).toISOString():null,endTime:s.start?s.start+s.duration*60000:null,serverNow:now,stakeAmount:1000,capacity:s.capacity,members:s.members.map(m=>({name:users[m.id].name,ready:m.ready,left:m.left||false,isMe:m.id===actor,lastSeen:m.lastSeen})),lastPing:s.ping?{from:users[s.ping.id].name,at:s.ping.at,isMe:s.ping.id===actor}:null,result:me&&(!open(s)||me.left)?{creditsAwarded:Math.max(0,me.delta||0),creditsPenalty:Math.max(0,-(me.delta||0)),balance:users[actor].credits}:null}};
 const circleView=c=>({shareToken:c.id,creatorName:users[c.owner].name,isOwner:c.owner===actor,isMember:c.members.includes(actor),title:c.title,category:c.category,duration:c.duration,days:c.days,time:c.time,connectionType:c.type,maxParticipants:c.capacity,participantCount:c.members.length,description:c.description,status:c.cancelled?'cancelled':c.members.length>=c.capacity?'full':'open',createdAt:new Date(c.created).toISOString()});
 for(const s of all(sessions)){
   if(s.status==='active'&&now>=s.start+s.duration*60000){
     for(const m of s.members){if(m.left)continue;users[m.id].credits+=1500;users[m.id].completed++;m.delta=(m.delta||0)+500}
     s.status='completed';s.ended=now;
   }
   if(['waiting','matched'].includes(s.status)&&now-s.touched>30*60000){s.status='cancelled';s.ended=now}
 }
 const join=(u,type,duration,category,circle,capacity)=>{
   const current=all(sessions).find(s=>open(s)&&s.members.some(m=>m.id===actor&&!m.left));
   if(current){if(current.type===type&&current.duration===duration&&current.category===category&&current.circle===circle)return current;fail(409,'Finish or leave your existing session first.')}
   if(u.credits<1000)fail(409,'You need 1,000 virtual credits. Request a practice refill from home.');
   let s=all(sessions).find(s=>['waiting','matched'].includes(s.status)&&s.type===type&&s.duration===duration&&s.category===category&&s.circle===circle&&s.members.length<s.capacity);
   if(!s){const sid=newId();s={id:sid,type,duration,category,circle,capacity,status:'waiting',members:[],start:null,created:now,touched:now,ping:null};sessions[sid]=s}
   s.members.push({id:actor,ready:false,lastSeen:now,delta:0});s.touched=now;
   if(s.members.length>=2)s.status='matched';return s;
 };
 if(kind==='health'&&method==='GET')return ok({status:'ok'});
 if(kind==='profile'&&method==='POST'){
   if(!/^[a-f0-9]{64}$/.test(actor||''))fail(401,'Missing device identity.');
   const name=clean(body.name,2,30,'alias');
   if(own(users,actor))return ok({name:users[actor].name,credits:users[actor].credits});
   if(all(users).some(u=>u.name.toLowerCase()===name.toLowerCase()))fail(409,'That alias is taken. Choose a different alias.');
   users[actor]={name,credits:1000,completed:0};return ok({name,credits:1000});
 }
 if(kind==='profile'&&method==='GET'){const u=player();return ok({name:u.name,credits:u.credits,activeSession:all(sessions).find(s=>open(s)&&s.members.some(m=>m.id===actor&&!m.left))?.id||null})}
 if(kind==='stats'&&method==='GET')return ok({activeNow:all(sessions).filter(s=>s.status==='active').reduce((n,s)=>n+s.members.filter(m=>!m.left&&now-m.lastSeen<45000).length,0),totalUsers:all(users).length,totalSessions:all(sessions).length,sessionsToday:all(sessions).filter(s=>new Date(s.created).toISOString().slice(0,10)===new Date(now).toISOString().slice(0,10)).length});
 if(kind==='leaderboard'&&method==='GET')return ok(all(users).map(u=>({userName:u.name,totalCredits:u.credits,sessionsCompleted:u.completed})).sort((a,b)=>b.totalCredits-a.totalCredits||b.sessionsCompleted-a.sessionsCompleted).slice(0,20));
 if(kind==='sessions'&&!id&&method==='POST'){
   const u=player(),type=allowed(body.connectionType,['oneOnOne','group'],'environment'),duration=allowed(body.duration,[25,50,120],'duration'),category=body.examType?clean(body.examType,1,50,'category'):null;
   return ok(summary(join(u,type,duration,category,null,type==='group'?4:2)));
 }
 if(kind==='sessions'&&id){
   player();if(!own(sessions,id))fail(404,'Session not found.');
   const s=sessions[id],m=s.members.find(m=>m.id===actor);if(!m)fail(403,'You are not a member of this session.');
   if(method==='GET'&&!action){if(open(s)&&!m.left&&now-m.lastSeen>=15000)m.lastSeen=now;return ok(summary(s))}
   if(method!=='POST')fail(405,'Method not allowed.');
   if(action==='complete'){if(s.status==='completed')return ok(summary(s));fail(409,'The server timer has not ended.')}
   if(action==='ready'){
     if(s.status==='active'&&m.ready)return ok(summary(s));
     if(!['waiting','matched'].includes(s.status))fail(409,'Lobby is closed.');
     if(m.left)fail(409,'You left this session.');
     m.ready=true;m.lastSeen=now;s.touched=now;
     if(s.members.length>=2&&s.members.every(x=>x.ready)){
       if(s.members.some(x=>users[x.id].credits<1000))fail(409,'A participant has insufficient credits.');
       for(const x of s.members)users[x.id].credits-=1000;
       s.start=now;s.status='active';
     }
     return ok(summary(s));
   }
   if(action==='ping'){
     if(s.status!=='active'||m.left)fail(409,'Session is not active.');
     if(m.lastPing&&now-m.lastPing<15000)fail(429,'Wait before sending another pulse.');
     m.lastPing=now;m.lastSeen=now;s.ping={id:actor,at:now};return ok(summary(s));
   }
   if(action==='forfeit'){
     if(!open(s)||m.left)return ok(summary(s));
     if(s.status!=='active'){s.members=s.members.filter(x=>x.id!==actor);s.touched=now;if(!s.members.length){s.status='cancelled';s.ended=now}else s.status=s.members.length>=2?'matched':'waiting';return ok({status:'cancelled',sessionId:s.id})}
     m.left=true;m.delta=-1000+(m.delta||0);
     const remaining=s.members.filter(x=>!x.left);
     if(!remaining.length){s.status='forfeited';s.ended=now}
     else if(remaining.length===1){const winner=remaining[0];users[winner.id].credits+=2000;winner.delta+=1000;s.status='forfeited';s.ended=now}
     else {const share=Math.floor(1000/remaining.length),extra=1000-share*remaining.length;remaining.forEach((x,i)=>{const n=share+(i===0?extra:0);users[x.id].credits+=n;x.delta+=n})}
     return ok(summary(s));
   }
   fail(404,'Unknown session action.');
 }
 if(kind==='circles'&&!id&&method==='GET'){
   let list=all(circles).filter(c=>!c.cancelled);
   if(query.category)list=list.filter(c=>c.category===query.category);
   if(query.connectionType)list=list.filter(c=>c.type===query.connectionType);
   if(query.duration)list=list.filter(c=>c.duration===Number(query.duration));
   if(query.day)list=list.filter(c=>c.days.includes(query.day));
   if(query.search){const q=String(query.search).slice(0,80).toLowerCase();list=list.filter(c=>(c.title+' '+c.category+' '+c.description).toLowerCase().includes(q))}
   return ok(list.sort((a,b)=>b.created-a.created).map(circleView));
 }
 if(kind==='circles'&&!id&&method==='POST'){
   player();const type=allowed(body.connectionType,['oneOnOne','group'],'environment'),capacity=type==='oneOnOne'?2:Number(body.maxParticipants||4);
   if(!Number.isInteger(capacity)||capacity<2||capacity>20)fail(400,'Circle capacity must be 2–20.');
   const days=body.days;if(!Array.isArray(days)||!days.length||days.length>7||days.some(d=>!['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].includes(d)))fail(400,'Choose valid days.');
   const time=body.time||null;if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))fail(400,'Invalid time.');
   const cid=newId(),c={id:cid,owner:actor,title:clean(body.title,3,60,'title'),category:clean(body.category,1,50,'category'),duration:allowed(body.duration,[25,50,120],'duration'),days:[...new Set(days)],time,type,capacity,members:[actor],description:body.description?clean(body.description,1,200,'description'):'',cancelled:false,created:now};
   circles[cid]=c;return ok(circleView(c));
 }
 if(kind==='circles'&&id){
   if(!own(circles,id))fail(404,'Circle not found.');const c=circles[id];
   if(method==='GET'&&!action)return ok(circleView(c));
   player();if(method!=='POST')fail(405,'Method not allowed.');
   if(action==='cancel'){if(c.owner!==actor)fail(403,'Only the creator can cancel this circle.');c.cancelled=true;for(const s of all(sessions)){if(s.circle===c.id&&['waiting','matched'].includes(s.status)){s.status='cancelled';s.ended=now}}return ok(circleView(c))}
   if(c.cancelled)fail(409,'Circle has been cancelled.');
   if(action==='join'||action==='start'){
     if(!c.members.includes(actor)){if(c.members.length>=c.capacity)fail(409,'Circle is full.');c.members.push(actor)}
     if(action==='join')return ok(circleView(c));
     return ok(summary(join(users[actor],c.type,c.duration,c.category,c.id,c.capacity)));
   }
   if(action==='leave'){if(c.owner===actor)fail(409,'Creators can cancel their circle instead.');c.members=c.members.filter(x=>x!==actor);return ok(circleView(c))}
 }
 if(kind==='practice'&&method==='POST'){const u=player();if(u.credits>=1000)fail(409,'You already have enough credits.');if(u.lastPractice&&now-u.lastPractice<86400000)fail(429,'A refill is available once per day.');u.credits=1000;u.lastPractice=now;return ok({credits:u.credits})}
 fail(404,'Unknown route.');
}
if(typeof globalThis!=='undefined'){globalThis.buddyState=buddyState;globalThis.buddyRun=buddyRun}
