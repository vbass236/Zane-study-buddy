// Standalone Sheets backend. Paste alongside Engine.gs in a new, dedicated Apps Script project.
function doGet(){return ContentService.createTextOutput('Study Buddy API — POST only')}
function doPost(e){
 const reply=(status,data,snapshot)=>ContentService.createTextOutput(JSON.stringify({status,data,...(snapshot?{snapshot}:{})})).setMimeType(ContentService.MimeType.JSON);
 let req;try{req=JSON.parse(e.postData.contents)}catch(_){return reply(400,{error:'Invalid request'})}
 if(!req||typeof req!=='object'||Array.isArray(req))return reply(400,{error:'Invalid request'});
 const props=PropertiesService.getScriptProperties(),secret=props.getProperty('STUDY_BUDDY_SECRET'),spreadsheetId=props.getProperty('STUDY_BUDDY_SHEET_ID');
 if(!secret||!spreadsheetId)return reply(503,{error:'Backend not configured'});
 if(typeof req.secret!=='string'||req.secret.length!==secret.length)return reply(403,{error:'Forbidden'});
 let diff=0;for(let i=0;i<secret.length;i++)diff|=secret.charCodeAt(i)^req.secret.charCodeAt(i);if(diff)return reply(403,{error:'Forbidden'});
 const lock=LockService.getScriptLock();if(!lock.tryLock(10000))return reply(503,{error:'Busy; retry shortly'});
 try{
   const book=SpreadsheetApp.openById(spreadsheetId);let sh=book.getSheetByName('StudyBuddyStateV1');
   if(!sh){sh=book.insertSheet('StudyBuddyStateV1');sh.getRange(1,1).setValue('Private application state — do not edit manually');}
   const width=24;if(sh.getMaxColumns()<width)sh.insertColumnsAfter(sh.getMaxColumns(),width-sh.getMaxColumns());
   const cells=sh.getRange(2,1,1,width).getValues()[0];const encoded=cells.map(String).join('');const raw=encoded?Utilities.newBlob(Utilities.base64DecodeWebSafe(encoded)).getDataAsString('UTF-8'):'';
   const state=raw?JSON.parse(raw):buddyState();
   if(!state._mirror)state._mirror={dataset:Utilities.getUuid().replace(/-/g,''),revision:0,at:0};
   const now=Date.now();
   const result=buddyRun(state,req,now,()=>Utilities.getUuid().replace(/-/g,''));
   if(JSON.stringify(state)!==raw){state._mirror.revision++;state._mirror.at=now;}
   const updated=JSON.stringify(state);const nextEncoded=Utilities.base64EncodeWebSafe(updated,Utilities.Charset.UTF_8);if(nextEncoded.length>width*40000)return reply(507,{error:'Storage limit reached; contact administrator'});
   if(updated!==raw){const chunks=Array.from({length:width},(_,i)=>nextEncoded.slice(i*40000,(i+1)*40000));sh.getRange(2,1,1,width).setNumberFormat('@').setValues([chunks]);SpreadsheetApp.flush()}
   return reply(result.status,result.data,req.mirror===true?state:null);
 }catch(err){return reply(err.status||500,{error:err.status?err.message:'Storage operation failed'})}finally{lock.releaseLock()}
}
