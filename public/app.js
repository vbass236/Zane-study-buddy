'use strict';
const root=document.getElementById('app'), modeBar=document.getElementById('mode'), notice=document.getElementById('notice');
const demo=new URLSearchParams(location.search).get('demo')==='1';
const key='zsb.v1.'+(demo?'demo':'live');
const identityStore=demo?sessionStorage:localStorage;
let token=identityStore.getItem(key+'.token');
if(!token){token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');identityStore.setItem(key+'.token',token)}
let profile=null, session=null, clockOffset=0, generation=0, pollTimer=null, tickTimer=null, noticeTimer=null, lastPing=0, pending=false, liveError='', backendMode='', snapshotAt=0;
const categories=['JAMB','WAEC','NECO','SAT','Reading','Coding','Writing','Design','General Work','Other'];
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number(n||0).toLocaleString('en-NG');
const route=()=>{try{return decodeURIComponent(location.hash.slice(1)||'home').split('/')}catch{return ['home']}};
const go=x=>{location.hash=x};
const back=(to,label)=>'<a class="back" href="#'+esc(to)+'">← '+esc(label)+'</a>';
const statusError=e=>{notice.textContent=e.message||String(e);clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>notice.textContent='',6000)};
const inform=text=>statusError({message:text});
const loading=()=>root.innerHTML='<section class="card narrow"><p>Loading your focus space…</p></section>';
const options=(values,selected)=>values.map(v=>'<option value="'+esc(v)+'"'+(String(v)===String(selected)?' selected':'')+'>'+esc(v)+'</option>').join('');
const selectDuration='<select name="duration"><option value="25">25 minutes</option><option value="50">50 minutes</option><option value="120">2 hours</option></select>';
const selectType='<select name="connectionType"><option value="oneOnOne">Library Desk · 1-on-1</option><option value="group">Car Park · small group</option></select>';
const button=(label,action,kind='')=>'<button type="button" class="'+kind+'" data-action="'+esc(action)+'">'+esc(label)+'</button>';
function setMode(){if(demo){modeBar.hidden=false;modeBar.innerHTML='Local demo — only this browser shares data. '+button('New demo identity','demo-reset','secondary')+' '+button('Live mode','live','secondary')}else if(backendMode==='wordpress-readonly'||backendMode==='paused'){modeBar.hidden=false;modeBar.textContent='Sheets temporarily unavailable. '+(backendMode==='wordpress-readonly'?'Showing WordPress backup from '+new Date(snapshotAt).toLocaleString()+'. ':'')+'Changes are paused until the primary recovers.'}else if(backendMode==='sheets-backup-lagging'){modeBar.hidden=false;modeBar.textContent='Live on Sheets. WordPress backup is not confirmed yet.'}else if(liveError){modeBar.hidden=false;modeBar.innerHTML='Live service not connected. '+button('Open local demo','demo','secondary')}else modeBar.hidden=true}
async function api(path,method='GET',body={},query={}){
 if(demo){
   if(!navigator.locks)throw Error('This demo requires a browser with Web Locks support.');
   const actor=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
   return navigator.locks.request('zsb-demo-v1',()=>{
     const state=JSON.parse(localStorage.getItem(key+'.state')||'null')||buddyState();
     const result=buddyRun(state,{path,method,body,query,actor},Date.now(),()=>crypto.randomUUID().replaceAll('-',''));
     localStorage.setItem(key+'.state',JSON.stringify(state));return result.data;
   });
 }
 const params=new URLSearchParams({route:path,...query});
 const res=await fetch('/api/buddy?'+params,{method,headers:{Authorization:'Bearer '+token,...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(24000)});
 let data;try{data=await res.json()}catch{throw Error('Live service is unavailable. Try again or open the local demo.')}
 backendMode=res.headers.get('X-ZSB-Backend')||'';snapshotAt=Number(res.headers.get('X-ZSB-Snapshot-At')||0);setMode();
 if(!res.ok)throw Object.assign(Error(data.error||'Request failed'),{status:res.status});
 return data;
}
async function fetchProfile(){try{profile=await api('profile')}catch(e){if(e.status===401){profile=null}else throw e}}
function stopPolling(){clearTimeout(pollTimer);clearInterval(tickTimer);pollTimer=null;tickTimer=null}
function renderHome(stats,after=''){
 root.innerHTML='<div class="narrow"><div class="hero"><div class="eyebrow">The library effect</div><h1>Focus better<br>together.</h1><p>Synchronized focus sessions for deep work. A quiet study companion, wherever you are.</p><span class="pill">Find your study rhythm</span></div><section class="card stack">'+(profile?'<div class="row"><div><h2>Hello, '+esc(profile.name)+'</h2><p class="small">Your device-based study profile</p></div><span class="pill">'+fmt(profile.credits)+' credits</span></div>':'<form id="profile-form" class="stack"><div><label for="alias">Choose a study alias</label><input id="alias" name="name" required minlength="2" maxlength="30" placeholder="e.g. QuietReader" autocomplete="nickname"><p class="small">Use a nickname, not your full name. Your profile is saved on this device.</p></div><button class="wide" type="submit">Continue</button></form>')+(profile?'<div class="stack">'+(profile.activeSession?'<a class="button wide" href="#session/'+esc(profile.activeSession)+'">Resume active session</a>':'<a class="button wide" href="#lobby">Start a session now</a>')+'<a class="button secondary wide" href="#discover">Browse Focus Circles</a>'+(profile.credits<1000?button('Request practice credit refill','refill','secondary wide'):'')+'</div>':'')+(after?'<p class="notice">Sign in with a study alias to continue to your invitation.</p>':'')+'</section><div class="grid"><div class="stat"><small>Active now</small><strong>'+esc(stats?stats.activeNow:'—')+'</strong></div><div class="stat"><small>Total users</small><strong>'+esc(stats?stats.totalUsers:'—')+'</strong></div></div><p class="small">Credits are virtual, with no monetary value. No camera, microphone or open chat is required.</p><a href="#leaderboard">View leaderboard →</a></div>';
 const form=document.getElementById('profile-form');if(form)form.onsubmit=async e=>{e.preventDefault();await guard(form.querySelector('button'),async()=>{await api('profile','POST',{name:new FormData(form).get('name')});await fetchProfile();const target=after||'lobby';if(route().join('/')===target)await render();else go(target)})};
}
function renderLobby(){
 root.innerHTML='<div class="narrow">'+back('home','Home')+'<h1>Focus setup</h1><p>Choose your focus environment.</p><form id="lobby-form" class="card stack"><div><label>Duration</label>'+selectDuration+'</div><div><label>Environment</label>'+selectType+'</div><div><label>Category (optional)</label><select name="examType"><option value="">General focus</option>'+options(categories)+'</select></div><p class="small">A 1,000-credit virtual stake is reserved only when everyone is ready. Completing adds a 500-credit bonus.</p><button class="wide">Enter focus lobby</button></form></div>';
 const form=document.getElementById('lobby-form');form.onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(form));data.duration=Number(data.duration);data.examType=data.examType||null;await guard(form.querySelector('button'),async()=>{const s=await api('sessions','POST',data);go('session/'+s.sessionId)})};
}
function timerText(){const secs=Math.max(0,Math.ceil((session.endTime-(Date.now()+clockOffset))/1000));return String(Math.floor(secs/60)).padStart(2,'0')+':'+String(secs%60).padStart(2,'0')}
function renderSession(s){
 session=s;clockOffset=s.serverNow-Date.now();
 const me=s.members.find(m=>m.isMe);
 if(s.result||['completed','forfeited','cancelled'].includes(s.status)){
   const result=s.result||{creditsAwarded:0,creditsPenalty:0,balance:'—'};
   root.innerHTML='<div class="narrow"><section class="card result"><span class="pill">Session summary</span><h1>'+esc(s.status==='completed'?'Session complete!':s.status==='cancelled'?'Lobby closed':me?.left?'You left the session':'Session ended')+'</h1><p>Virtual credit change</p><strong class="'+(result.creditsPenalty?'negative':'positive')+'">'+(result.creditsPenalty?'-'+fmt(result.creditsPenalty):'+'+fmt(result.creditsAwarded))+'</strong><p>Current balance: '+esc(result.balance)+'</p><div class="grid"><a class="button secondary" href="#home">Home</a><a class="button" href="#lobby">Go again</a></div></section></div>';stopPolling();return;
 }
 const people=s.members.map(m=>'<div class="person '+(m.ready?'ready':'')+'"><div class="avatar">'+esc(m.name[0].toUpperCase())+'</div>'+esc(m.name)+(m.isMe?' (you)':'')+'<small>'+esc(m.left?'Left':s.status==='active'?(s.serverNow-m.lastSeen<45000?'Present recently':'Away / reconnecting'):m.ready?'Ready':'Waiting')+'</small></div>').join('');
 const active=s.status==='active';
 root.innerHTML='<section class="session"><div class="row"><span class="pill">'+esc(s.connectionType==='group'?'Car Park · Group':'Library Desk · 1-on-1')+'</span><span class="small">'+s.members.length+' / '+s.capacity+' members</span></div><h1>'+esc(active?'Deep focus':s.status==='waiting'?'Waiting for a buddy…':'Your focus lobby')+'</h1><p>'+esc(active?'Work quietly. A shared clock keeps you in sync.':s.status==='waiting'?'Keep this tab open while we find a match.':'The session begins when at least two members are present and everyone is ready.')+'</p><div class="people">'+people+'</div>'+(active?'<div class="timer" id="timer" aria-label="Time remaining">'+timerText()+'</div><div class="row">'+button('Pulse check','ping')+button('Forfeit stake','forfeit','danger')+'</div><p class="small">1,000 virtual credits reserved · Leaving explicitly forfeits the stake.</p>':'<p>'+esc(s.duration)+' minutes · '+esc(s.examType||'General focus')+'</p><div class="row">'+(!me?.ready?button("I'm ready",'ready'): '<span class="pill">Ready ✓</span>')+button('Leave lobby','forfeit','secondary')+'</div>')+'<p id="session-network" class="small" role="status">Synced with '+(demo?'local demo':backendMode==='wordpress-readonly'?'read-only backup':'shared server')+'</p></section>';
 if(s.lastPing&&!s.lastPing.isMe&&s.lastPing.at>lastPing){lastPing=s.lastPing.at;inform(s.lastPing.from+' sent a focus pulse. Keep going!')}
}
function startPolling(id,gen){
 stopPolling();
 tickTimer=setInterval(()=>{const el=document.getElementById('timer');if(el&&session?.endTime)el.textContent=timerText()},250);
 const loop=async()=>{if(gen!==generation)return;try{if(!pending){const s=await api('sessions/'+id);if(gen!==generation)return;const prior=session;const signature=x=>JSON.stringify([x.status,x.members.map(m=>[m.name,m.ready,m.left,x.serverNow-m.lastSeen<45000]),x.lastPing,x.result]);if(!prior||signature(prior)!==signature(s))renderSession(s);else{session=s;clockOffset=s.serverNow-Date.now();const n=document.getElementById('session-network');if(n)n.textContent='Synced with '+(demo?'local demo':backendMode==='wordpress-readonly'?'read-only backup':'shared server')}if((s.result||['completed','forfeited','cancelled'].includes(s.status))&&backendMode!=='wordpress-readonly')return;}}catch(e){const el=document.getElementById('session-network');if(el)el.textContent='Connection interrupted — reconnecting. Timer uses the last server clock.';if(e.status===403||e.status===404){statusError(e);go('home');return}}if(gen===generation)pollTimer=setTimeout(loop,demo?1200:6000)};
 pollTimer=setTimeout(loop,demo?1200:6000);
}
async function renderDiscover(query={}){
 const gen=generation, circles=await api('circles','GET',{},query);if(gen!==generation)return;
 root.innerHTML=back('home','Home')+'<div class="row"><div><h1>Discover Focus Circles</h1><p>Find a recurring study group or create your own.</p></div><a class="button" href="#create-circle">+ Create circle</a></div><form class="card stack" id="filter"><div><label>Search circles</label><input name="search" maxlength="80" value="'+esc(query.search||'')+'" placeholder="Search title or category"></div><div class="grid"><div><label>Category</label><select name="category"><option value="">All categories</option>'+options(categories,query.category)+'</select></div><div><label>Day</label><select name="day"><option value="">Any day</option>'+options(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],query.day)+'</select></div><div><label>Duration</label><select name="duration"><option value="">Any duration</option>'+options([25,50,120],query.duration)+'</select></div><div><label>Environment</label><select name="connectionType"><option value="">Any environment</option><option value="oneOnOne"'+(query.connectionType==='oneOnOne'?' selected':'')+'>1-on-1</option><option value="group"'+(query.connectionType==='group'?' selected':'')+'>Group</option></select></div></div><button class="secondary wide">Apply filters</button></form>'+(circles.length?circles.map(c=>'<a class="card circle-card" href="#circle/'+esc(c.shareToken)+'"><div class="row"><span class="pill">'+esc(c.category)+'</span><span class="small">'+esc(c.participantCount)+' / '+esc(c.maxParticipants)+' joined</span></div><h2>'+esc(c.title)+'</h2><p>'+esc(c.days.join(' · '))+' · '+esc(c.duration)+' min'+(c.time?' · '+esc(c.time)+' WAT':'')+'</p><p class="small">'+esc(c.creatorName)+' · '+esc(c.status)+'</p></a>').join(''):'<div class="card"><h2>No circles yet</h2><p>Create the first one or change your filters.</p></div>');
 const form=document.getElementById('filter');form.onsubmit=async e=>{e.preventDefault();await guard(form.querySelector('button'),()=>renderDiscover(Object.fromEntries([...new FormData(form)].filter(([,v])=>v))))};
}
function renderCreate(){
 root.innerHTML=back('discover','Discover')+'<h1>Create a Focus Circle</h1><p>Schedule a recurring session and invite others.</p><form class="card stack" id="create"><div><label>Circle title</label><input name="title" required minlength="3" maxlength="60" placeholder="JAMB Math Deep Dive"></div><div><label>Category</label><select name="category">'+options(categories)+'</select></div><div><label>Duration</label>'+selectDuration+'</div><div><label>Environment</label>'+selectType+'</div><div><label>Group capacity (2–20)</label><input type="number" name="maxParticipants" min="2" max="20" value="4"></div><fieldset><legend>Recurring days</legend><div class="choices">'+['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>'<label><input type="checkbox" name="days" value="'+d+'"> '+d+'</label>').join('')+'</div></fieldset><div><label>Suggested time (West Africa Time, UTC+1)</label><input type="time" name="time"></div><div><label>Description (optional)</label><textarea name="description" maxlength="200" rows="3" placeholder="Focus topic only; do not share contact details."></textarea></div><button class="wide">Create circle</button></form>';
 const form=document.getElementById('create');form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form),data=Object.fromEntries(f);data.days=f.getAll('days');data.duration=Number(data.duration);data.maxParticipants=Number(data.maxParticipants);await guard(form.querySelector('button'),async()=>{const c=await api('circles','POST',data);go('circle/'+c.shareToken)})};
}
async function renderCircle(id){
 const gen=generation,c=await api('circles/'+id);if(gen!==generation)return;
 root.innerHTML='<div class="narrow">'+back('discover','Discover')+'<section class="card stack"><div class="row"><span class="pill">'+esc(c.category)+'</span><span class="small">'+esc(c.duration)+' min</span></div><h1>'+esc(c.title)+'</h1><p>Created by '+esc(c.creatorName)+'</p><div class="grid"><div class="stat"><small>Days</small><p>'+esc(c.days.join(' · '))+'</p></div><div class="stat"><small>Time (WAT)</small><p>'+esc(c.time||'Flexible')+'</p></div><div class="stat"><small>Environment</small><p>'+esc(c.connectionType==='group'?'Group':'1-on-1')+'</p></div><div class="stat"><small>Joined</small><p>'+esc(c.participantCount)+' / '+esc(c.maxParticipants)+'</p></div></div><p>'+esc(c.description)+'</p>'+(c.status==='cancelled'?'<p class="notice">Circle cancelled.</p>':c.isMember?button('Enter circle focus lobby','circle-start','wide'):(c.status==='full'?'<p class="notice">Circle is full.</p>':button('Join this circle','circle-join','wide')))+button('Copy invite link','copy','secondary wide')+(c.isOwner&&c.status!=='cancelled'?button('Cancel circle','circle-cancel','danger wide'):c.isMember&&c.status!=='cancelled'?button('Leave circle','circle-leave','secondary wide'):'')+'<p class="small">The recurring schedule is a suggested meetup time; circle members enter the live lobby manually.</p></section></div>';
}
async function renderLeaderboard(){const gen=generation, list=await api('leaderboard');if(gen!==generation)return;root.innerHTML=back('home','Home')+'<h1>Focus leaderboard</h1><p>Virtual credit balances and completed sessions.</p><div class="card">'+(list.length?list.map((u,i)=>'<div class="rank row"><div><strong>'+esc(i+1)+'. '+esc(u.userName)+'</strong><div class="small muted">'+esc(u.sessionsCompleted)+' completed</div></div><span class="pill">'+fmt(u.totalCredits)+'</span></div>').join(''):'<p>No entries yet. Complete a session to build your focus record.</p>')+'</div>'}
async function render(){
 const gen=++generation;stopPolling();session=null;lastPing=0;loading();
 let [page,id]=route();
 try{
  try{await fetchProfile();liveError=''}catch(e){if(!demo){profile=null;liveError=e.message}else throw e}if(gen!==generation)return;setMode();
  if(page==='home'||(!profile&&page!=='leaderboard')){let stats=null;try{stats=await api('stats')}catch(e){if(!demo)liveError=e.message;setMode()}if(gen!==generation)return;renderHome(stats,page==='home'?'':route().join('/'));return}
  if(page==='lobby')renderLobby();
  else if(page==='discover')await renderDiscover();
  else if(page==='create-circle')renderCreate();
  else if(page==='circle'&&id)await renderCircle(id);
  else if(page==='session'&&id){const s=await api('sessions/'+id);if(gen!==generation)return;renderSession(s);if(!s.result&&['waiting','matched','active'].includes(s.status))startPolling(id,gen)}
  else if(page==='leaderboard')await renderLeaderboard();
  else root.innerHTML=back('home','Home')+'<div class="card"><h1>Page not found</h1></div>';
 }catch(e){if(gen!==generation)return;root.innerHTML=back('home','Home')+'<section class="card narrow"><h2>Unable to load</h2><p>'+esc(e.message)+'</p>'+button('Retry','retry','secondary')+(!demo?button('Try local demo','demo','secondary'):'')+'</section>'}
}
async function guard(btn,fn){if(pending)return;pending=true;if(btn)btn.disabled=true;try{await fn()}catch(e){statusError(e)}finally{pending=false;if(btn&&btn.isConnected)btn.disabled=false}}
document.addEventListener('click',e=>{
 const btn=e.target.closest('[data-action]');if(!btn)return;
 const action=btn.dataset.action,[page,id]=route();
 if(action==='demo'){location.href='/?demo=1#home';return}
 if(action==='live'){location.href='/#home';return}
 if(action==='demo-reset'){if(confirm('Start a separate demo identity? Your previous local profile will no longer be available in this tab.')){identityStore.removeItem(key+'.token');location.href='/?demo=1#home';location.reload()}return}
 guard(btn,async()=>{
  if(action==='retry'){await render();return}
  if(action==='refill'){await api('practice','POST');await render();return}
  if(action==='copy'){await navigator.clipboard.writeText(location.href);inform('Invite link copied.');return}
  if(['ready','ping','forfeit'].includes(action)){
    if(action==='forfeit'&&!confirm(session?.status==='active'?'Leave this session and forfeit your virtual stake?':'Leave this lobby? No credits will be charged.'))return;
    const s=await api('sessions/'+id+'/'+action,'POST');
    if(action==='forfeit'&&!s.members){go('home');return}
    if(action==='ping')inform('Pulse sent.');
    renderSession(s);return;
  }
  if(action.startsWith('circle-')){
    const op=action.slice(7);
    if(op==='cancel'&&!confirm('Cancel this focus circle for all members?'))return;
    const result=await api('circles/'+id+'/'+op,'POST');
    if(op==='start')go('session/'+result.sessionId);else await renderCircle(id);
  }
 })
});
window.addEventListener('hashchange',render);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&route()[0]==='session'&&!pending)render()});
setMode();render();
