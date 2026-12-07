'use strict';

module.exports = function registerNotificationsRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/notifications',auth,async(req,res)=>{
 try{
  let notifications=[];
  if(req.user.role==='creator'){
   const hiring=(await pg.many(`SELECT h.id,h.status,h.created_at,h.client_user_id,h.client_name,h.client_email,h.contact_url FROM hiring_requests h WHERE h.creator_user_id=$1 ORDER BY h.id DESC`,[req.user.id])).map(r=>({...r,type:'hire',message:`${r.client_name} wants to hire you.`}));
   const community=(await pg.many(`SELECT cm.id,cm.created_at,cm.client_user_id,cm.post_id,cm.message,u.name AS client_name,cp.title FROM community_messages cm JOIN users u ON u.id=cm.client_user_id JOIN community_posts cp ON cp.id=cm.post_id WHERE cm.creator_user_id=$1 ORDER BY cm.id DESC`,[req.user.id])).map(r=>({...r,type:'community_response',message:`${r.client_name} received your Community response.`}));
   const assurance=await pg.many('SELECT id,type,message,project_id,submission_id,created_at FROM assurance_notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 100',[req.user.id]);
   notifications=[...hiring,...community,...assurance];
  }else{
   const hiring=(await pg.many(`SELECT h.id,h.status,h.created_at,h.creator_user_id,u.name AS creator_name FROM hiring_requests h JOIN users u ON u.id=h.creator_user_id WHERE h.client_user_id=$1 ORDER BY h.id DESC`,[req.user.id])).map(r=>({...r,type:'hire',message:`${r.creator_name} will reach out to you shortly.`}));
   const community=(await pg.many(`SELECT cm.id,cm.created_at,cm.creator_user_id,cm.post_id,cm.message,u.name AS creator_name,cp.title FROM community_messages cm JOIN users u ON u.id=cm.creator_user_id JOIN community_posts cp ON cp.id=cm.post_id WHERE cm.client_user_id=$1 ORDER BY cm.id DESC`,[req.user.id])).map(r=>({...r,type:'community_message',message:`${r.creator_name} is ready to work on your project.`}));
   const meetings=(await pg.many(`SELECT m.id,m.status,m.created_at,m.requester_id,m.receiver_id,a.name AS requester_name,b.name AS receiver_name,m.title FROM meetings m JOIN users a ON a.id=m.requester_id JOIN users b ON b.id=m.receiver_id WHERE m.requester_id=$1 OR m.receiver_id=$1 ORDER BY m.id DESC`,[req.user.id])).map(m=>({...m,type:'meeting',message:m.receiver_id===req.user.id?`${m.requester_name} sent you a meeting request: ${m.title}`:`Meeting with ${m.receiver_name}: ${m.title} (${m.status})`}));
   const assurance=await pg.many('SELECT id,type,message,project_id,submission_id,created_at FROM assurance_notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 100',[req.user.id]);
   notifications=[...hiring,...community,...meetings,...assurance];
  }
  const dmMessages=(await pg.many(`SELECT m.id,m.created_at,m.conversation_id,u.id AS sender_id,u.name AS sender_name FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id JOIN users u ON u.id=m.sender_id WHERE m.sender_id<>$1 AND (c.user_one=$1 OR c.user_two=$1) ORDER BY m.id DESC LIMIT 100`,[req.user.id])).map(m=>({...m,type:'dm_message',message:`New message from ${m.sender_name}.`}));
  const dmInvites=(await pg.many(`SELECT i.id,i.created_at,i.sender_id,u.name AS sender_name FROM dm_invites i JOIN users u ON u.id=i.sender_id WHERE i.receiver_id=$1 AND i.status='pending' ORDER BY i.id DESC`,[req.user.id])).map(i=>({...i,type:'dm_invite',message:`${i.sender_name} invited you to a private chat.`}));
  notifications.push(...dmMessages,...dmInvites);notifications.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  const read=await pg.one('SELECT last_seen_at FROM notification_reads WHERE user_id=$1',[req.user.id]);const lastSeen=read?.last_seen_at?new Date(read.last_seen_at).getTime():0;
  const unreadCount=notifications.filter(n=>{const t=new Date(String(n.created_at).includes('Z')?n.created_at:n.created_at+'Z').getTime();return Number.isFinite(t)&&t>lastSeen;}).length;res.json({notifications,unreadCount});
 }catch(e){console.error('Notifications load failed:',e.message);res.status(500).json({error:'Could not load notifications.'});}
});

router.post('/api/notifications/read',auth,async(req,res)=>{
 try{const now=new Date().toISOString();await pg.query(`INSERT INTO notification_reads(user_id,last_seen_at) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at`,[req.user.id,now]);res.json({message:'Notifications marked as read.',last_seen_at:now});}
 catch(e){console.error('Notifications read-state update failed:',e.message);res.status(500).json({error:'Could not mark notifications as read.'});}
});

  app.use(router);
  return router;
};
