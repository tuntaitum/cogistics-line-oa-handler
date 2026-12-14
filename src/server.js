import 'dotenv/config';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createContactRecord, updateDetailsRecord } from './larkbase.js';
import { shouldSendForm, buildFormUrl, replyLineMessage, sendThankYouMessage } from './line.js';

const app=express();
const publicDir=join(dirname(fileURLToPath(import.meta.url)),'../public');
app.use(express.json({limit:'64kb'}));
app.use(express.static(publicDir));
app.get('/ping',(_,res)=>res.json({status:'alive'}));
app.get('/',(_,res)=>res.redirect('/form'));
app.get('/form',(_,res)=>res.sendFile(join(publicDir,'new_form.html')));

// Single-process draft storage: use durable shared storage before multi-instance production.
const requests=new Map(), drafts=new Map();
const ttl=24*60*60*1000;
setInterval(()=>{for(const [key,d] of requests) if(d.expires<Date.now()&&!d.pending){requests.delete(key);drafts.delete(d.token);}},60000).unref();
const str=(d,k)=>typeof d?.[k]==='string'?d[k].trim():'';
app.post('/form/draft/contact',async(req,res)=>{
  const b=req.body; const d=Object.fromEntries(['company','contact','email','phone','solution','lineUserId'].map(k=>[k,str(b,k)]));
  const requestId=str(b,'requestId');
  if(!/^[\w-]{16,100}$/.test(requestId)||!d.company||!d.contact||!d.phone||!['veggie','food'].includes(d.solution)||(d.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email))) return res.status(400).json({error:'Invalid contact details'});
  let entry=requests.get(requestId); const fingerprint=JSON.stringify(d);
  if(entry && entry.fingerprint!==fingerprint) return res.status(409).json({error:'Request ID already used'});
  if(!entry){
    entry={fingerprint,token:randomBytes(32).toString('hex'),contact:d,expires:Date.now()+ttl};
    requests.set(requestId,entry);
    entry.pending=createContactRecord(d).then(id=>{entry.id=id;drafts.set(entry.token,entry);}).finally(()=>{entry.pending=null;});
  }
  try{if(entry.pending) await entry.pending;if(!entry.id) throw new Error('No record ID');return res.json({token:entry.token});}
  catch(e){if(requests.get(requestId)===entry) requests.delete(requestId);console.error('Contact save:',e.message);return res.status(502).json({error:'Contact save failed'});}
});
app.post('/form/draft/details',async(req,res)=>{
  const b=req.body; const entry=drafts.get(str(b,'token'));
  if(!entry||entry.expires<Date.now()) return res.status(410).json({error:'Draft expired or unavailable'});
  const solution=entry.contact.solution;
  if(str(b,'solution')!==solution) return res.status(400).json({error:'Solution mismatch'});
  const keys=solution==='veggie'?['vegProduct','vegPainPoints','vegDetails']:['foodNeeds','foodProduct','foodEndpoints'];
  const d={solution,...Object.fromEntries(keys.map(k=>[k,str(b,k)]))};
  if(solution==='veggie'?!d.vegProduct:!d.foodNeeds||!d.foodProduct||!d.foodEndpoints) return res.status(400).json({error:'Missing required requirements'});
  const fingerprint=JSON.stringify(d);
  if(entry.completed) return entry.completed===fingerprint?res.json({success:true}):res.status(409).json({error:'Draft already submitted'});
  if(entry.updating) return res.status(409).json({error:'Submission in progress; retry shortly'});
  entry.updating=true;
  try{await updateDetailsRecord(entry.id,d);entry.completed=fingerprint;res.json({success:true});
    // Notification is best effort and never changes a successful Base update.
    sendThankYouMessage(entry.contact.lineUserId,entry.contact.contact,entry.contact.company).catch(e=>console.error('LINE notification failed:',e.message));
  }catch(e){console.error('Details save:',e.message);res.status(502).json({error:'Details save failed'});}finally{entry.updating=false;}
});
app.post('/line-webhook',async(req,res)=>{
  res.status(200).json({status:'ok'});
  for(const event of req.body?.events||[]){try{const userId=event.source?.userId,replyToken=event.replyToken;if(!userId||!replyToken||!shouldSendForm(event))continue;await replyLineMessage(replyToken,buildFormUrl(userId));}catch(e){console.error('LINE event:',e.message);}}
});
app.listen(process.env.PORT||3000,()=>console.log('LINE OA Handler running'));
