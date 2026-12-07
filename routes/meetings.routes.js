'use strict';

module.exports = function registerMeetingsRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/meeting-contacts',auth,async(req,res)=>{
 try { const role=req.user.role==='client'?'creator':'client'; const rows=await pg.many('SELECT id,name,role FROM users WHERE role=$1 AND id<>$2 ORDER BY name',[role,req.user.id]); res.json({contacts:rows}); }
 catch(e){ console.error('Meeting contacts failed:',e.message); res.status(500).json({error:'Could not load meeting contacts.'}); }
});

router.post('/api/meetings',auth,async(req,res)=>{
 try {
  const {receiverId,title,purpose='',meetingDate,duration=30,meetingType='video'}=req.body||{};
  const expectedRole=req.user.role==='client'?'creator':req.user.role==='creator'?'client':null;
  if(!expectedRole)return res.status(403).json({error:'Only Creator and Client accounts can schedule meetings.'});
  const receiver=await pg.one('SELECT id,name,role,email FROM users WHERE id=$1',[Number(receiverId)]); if(!receiver||receiver.role!==expectedRole)return res.status(404).json({error:`Select a valid ${expectedRole} account.`});
  if(!title||!String(title).trim()||!meetingDate)return res.status(400).json({error:'Meeting title and date/time are required.'});
  if(![15,30,45,60].includes(Number(duration)))return res.status(400).json({error:'Choose a duration of 15, 30, 45 or 60 minutes.'});
  if(!['video','audio'].includes(meetingType))return res.status(400).json({error:'Choose video or audio meeting type.'});
  const dt=new Date(meetingDate); if(Number.isNaN(dt.getTime())||dt.getTime()<=Date.now())return res.status(400).json({error:'Choose a future date and time.'}); const start=dt.toISOString();
  const overlap=await pg.one(`SELECT id FROM meetings WHERE status='confirmed' AND (requester_id IN ($1,$2) OR receiver_id IN ($1,$2)) AND meeting_date::timestamptz < ($3::timestamptz + duration * INTERVAL '1 minute') AND (meeting_date::timestamptz + duration * INTERVAL '1 minute') > $3::timestamptz LIMIT 1`,[req.user.id,receiver.id,start]);
  if(overlap)return res.status(409).json({error:'One of the participants already has a confirmed meeting at that time.'});
  const saved=await pg.one(`INSERT INTO meetings(requester_id,receiver_id,title,purpose,meeting_date,duration,meeting_type,status) VALUES($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING id`,[req.user.id,receiver.id,String(title).trim(),String(purpose).trim(),start,Number(duration),meetingType]);
  const createdMeeting=await meetingForUser(saved.id,req.user.id); emitUser(receiver.id,'meeting:request',{id:createdMeeting.id,requester_id:createdMeeting.requester_id,receiver_id:createdMeeting.receiver_id,title:createdMeeting.title,status:createdMeeting.status,created_at:createdMeeting.created_at}); emitUser(receiver.id,'notification:new',{type:'meeting',meetingId:createdMeeting.id,status:'pending'});
  res.status(201).json({message:`Meeting request sent to ${receiver.name}.`,meeting:publicMeetingForUser(createdMeeting)});
 } catch(e){console.error('Create meeting:',e.message);res.status(500).json({error:'Could not send meeting request.'});}
});

router.get('/api/meetings',auth,async(req,res)=>{
 try {
  const rows=await pg.many(`SELECT m.*,a.name AS requester_name,a.email AS requester_email,a.role AS requester_role,b.name AS receiver_name,b.email AS receiver_email,b.role AS receiver_role FROM meetings m JOIN users a ON a.id=m.requester_id JOIN users b ON b.id=m.receiver_id WHERE m.requester_id=$1 OR m.receiver_id=$1 ORDER BY m.meeting_date::timestamptz ASC,m.id DESC`,[req.user.id]);
  const visibleRows=rows.map(m=>publicMeetingForUser(req.user.role==='client'&&m.requester_id===req.user.id&&m.status!=='confirmed'?{...m,title:'Meeting request',purpose:'',meeting_date:null,duration:null,meeting_type:'',zoom_meeting_id:'',join_url:''}:m)); res.json({meetings:visibleRows});
 } catch(e){console.error('Meetings list failed:',e.message);res.status(500).json({error:'Could not load meetings.'});}
});

router.get('/api/meetings/:id/host-start',auth,async(req,res)=>{
 try {
  const meeting=await meetingForUser(Number(req.params.id),req.user.id);
  if(!meeting)return res.status(404).json({error:'Meeting not found.'});
  if(meeting.requester_id!==req.user.id)return res.status(403).json({error:'Only the person who originally scheduled this meeting can start it as host.'});
  if(meeting.status!=='confirmed'||!meeting.host_start_url)return res.status(409).json({error:'Host start link is not available. Confirm or recreate the Zoom meeting first.'});
  res.set('Cache-Control','no-store, private');
  res.json({startUrl:meeting.host_start_url});
 } catch(e){console.error('Host start link failed:',e.message);res.status(500).json({error:'Could not retrieve the private host start link.'});}
});

router.patch('/api/meetings/:id/accept',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(m.receiver_id!==req.user.id)return res.status(403).json({error:'Only the person receiving this request can accept it.'}); if(!['pending','reschedule_requested'].includes(m.status))return res.status(409).json({error:'This meeting request is no longer pending.'});
  const host=await pg.one('SELECT email FROM users WHERE id=$1',[m.requester_id]); const zoom=await createZoomMeeting(m,host.email);
  await pg.query("UPDATE meetings SET status='confirmed',zoom_meeting_id=$1,join_url=$2,host_start_url=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4",[zoom.id,zoom.join_url,zoom.start_url,m.id]); const confirmed=await meetingForUser(m.id,req.user.id); emitMeeting(confirmed,'meeting:confirmed'); res.json({message:'Meeting confirmed. The original scheduler remains the host; both users can use the same participant link.',meeting:publicMeetingForUser(confirmed)});
 } catch(e){console.error('Accept meeting:',e.message);res.status(502).json({error:e.message||'Could not create the Zoom meeting.'});}
});

router.patch('/api/meetings/:id/reject',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(!((m.receiver_id===req.user.id&&m.status==='pending')||(m.requester_id===req.user.id&&m.status==='reschedule_requested')))return res.status(403).json({error:'You cannot reject this meeting request.'});
  await pg.query("UPDATE meetings SET status='rejected',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[m.id]); emitMeeting(await meetingForUser(m.id,req.user.id),'meeting:rejected'); res.json({message:'Meeting request rejected.'});
 } catch(e){console.error('Reject meeting:',e.message);res.status(500).json({error:'Could not reject meeting.'});}
});

router.patch('/api/meetings/:id/reschedule',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(m.receiver_id!==req.user.id||req.user.role!=='creator')return res.status(403).json({error:'Only the creator receiving this request can reschedule it.'}); if(m.status!=='pending')return res.status(409).json({error:'Only a pending meeting request can be rescheduled.'});
  const {meetingDate,title=m.title,purpose=m.purpose,duration=m.duration,meetingType=m.meeting_type}=req.body||{}; if(!meetingDate||!String(title).trim())return res.status(400).json({error:'Meeting title and date/time are required.'});
  if(![15,30,45,60].includes(Number(duration)))return res.status(400).json({error:'Choose a duration of 15, 30, 45 or 60 minutes.'}); if(!['video','audio'].includes(meetingType))return res.status(400).json({error:'Choose video or audio meeting type.'});
  const dt=new Date(meetingDate); if(Number.isNaN(dt.getTime())||dt.getTime()<=Date.now())return res.status(400).json({error:'Choose a future date and time.'}); const start=dt.toISOString();
  const overlap=await pg.one(`SELECT id FROM meetings WHERE id<>$1 AND status='confirmed' AND (requester_id IN ($2,$3) OR receiver_id IN ($2,$3)) AND meeting_date::timestamptz < ($4::timestamptz + duration * INTERVAL '1 minute') AND (meeting_date::timestamptz + duration * INTERVAL '1 minute') > $4::timestamptz LIMIT 1`,[m.id,m.requester_id,m.receiver_id,start]); if(overlap)return res.status(409).json({error:'One of the participants already has a confirmed meeting at that time.'});
  const updated={...m,title:String(title).trim(),purpose:String(purpose||'').trim(),meeting_date:start,duration:Number(duration),meeting_type:meetingType}; const host=await pg.one('SELECT email FROM users WHERE id=$1',[m.requester_id]); const zoom=await createZoomMeeting(updated,host.email);
  await pg.query("UPDATE meetings SET title=$1,purpose=$2,meeting_date=$3,duration=$4,meeting_type=$5,status='confirmed',zoom_meeting_id=$6,join_url=$7,host_start_url=$8,updated_at=CURRENT_TIMESTAMP WHERE id=$9",[updated.title,updated.purpose,updated.meeting_date,updated.duration,updated.meeting_type,zoom.id,zoom.join_url,zoom.start_url,m.id]);
  const rescheduled=await meetingForUser(m.id,req.user.id); emitMeeting(rescheduled,'meeting:rescheduled'); res.json({message:'Meeting rescheduled. The original scheduler remains the host and both users keep the same updated participant link.',meeting:publicMeetingForUser(rescheduled)});
 } catch(e){console.error('Reschedule meeting:',e.message);res.status(502).json({error:e.message||'Could not create the rescheduled Zoom meeting.'});}
});

router.patch('/api/meetings/:id/approve-reschedule',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'}); if(m.requester_id!==req.user.id||m.status!=='reschedule_requested')return res.status(403).json({error:'Only the requester can approve this proposed time.'});
  const host=await pg.one('SELECT email FROM users WHERE id=$1',[m.requester_id]); const zoom=await createZoomMeeting(m,host.email); await pg.query("UPDATE meetings SET status='confirmed',zoom_meeting_id=$1,join_url=$2,host_start_url=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4",[zoom.id,zoom.join_url,zoom.start_url,m.id]); res.json({message:'Rescheduled meeting confirmed. New Zoom link is ready.'});
 } catch(e){console.error('Approve reschedule failed:',e.message);res.status(502).json({error:e.message||'Could not create the rescheduled Zoom meeting.'});}
});

router.patch('/api/meetings/:id/cancel',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'}); if(!['pending','reschedule_requested','confirmed'].includes(m.status))return res.status(409).json({error:'This meeting cannot be cancelled.'});
  await pg.query("UPDATE meetings SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[m.id]); emitMeeting(await meetingForUser(m.id,req.user.id),'meeting:cancelled'); res.json({message:'Meeting cancelled.'});
 } catch(e){console.error('Cancel meeting failed:',e.message);res.status(500).json({error:'Could not cancel meeting.'});}
});

  app.use(router);
  return router;
};
