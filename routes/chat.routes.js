'use strict';

module.exports = function registerChatRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/chat/global',auth,async(req,res)=>{
 try { const rows=await pg.many(`SELECT g.id,g.user_id,u.name,u.role,g.message,g.created_at FROM global_chat_messages g JOIN users u ON u.id=g.user_id ORDER BY g.id DESC LIMIT 100`); res.json({messages:rows.reverse()}); }
 catch(e){ console.error('Global chat read failed:',e.message); res.status(500).json({error:'Could not load global chat.'}); }
});

router.post('/api/chat/global',auth,async(req,res)=>{
 try {
  const message=String(req.body?.message||'').trim(); if(!message||message.length>1200)return res.status(400).json({error:'Write a message up to 1,200 characters.'});
  const row=await pg.one(`INSERT INTO global_chat_messages(user_id,message) VALUES($1,$2) RETURNING id,user_id,message,created_at`,[req.user.id,message]);
  const withUser=await pg.one(`SELECT g.id,g.user_id,u.name,u.role,g.message,g.created_at FROM global_chat_messages g JOIN users u ON u.id=g.user_id WHERE g.id=$1`,[row.id]);
  io.emit('chat:global-message',withUser); res.status(201).json({message:withUser});
 } catch(e){ console.error('Global chat write failed:',e.message); res.status(500).json({error:'Could not send message.'}); }
});

router.get('/api/chat/users',auth,async(req,res)=>{
 try { const users=await pg.many('SELECT id,name,role FROM users WHERE id<>$1 ORDER BY LOWER(name)',[req.user.id]); res.json({users}); }
 catch(e){ console.error('Chat users failed:',e.message); res.status(500).json({error:'Could not load users.'}); }
});

router.get('/api/chat/dm-invites',auth,async(req,res)=>{
 try { const rows=await pg.many(`SELECT i.*,s.name AS sender_name,s.role AS sender_role,r.name AS receiver_name,r.role AS receiver_role FROM dm_invites i JOIN users s ON s.id=i.sender_id JOIN users r ON r.id=i.receiver_id WHERE (i.receiver_id=$1 AND i.status='pending') OR i.sender_id=$1 ORDER BY i.id DESC`,[req.user.id]); res.json({invites:rows}); }
 catch(e){ console.error('DM invites read failed:',e.message); res.status(500).json({error:'Could not load invitations.'}); }
});

router.post('/api/chat/dm-invites',auth,async(req,res)=>{
 try {
  const receiverId=Number(req.body?.userId); if(!Number.isInteger(receiverId)||receiverId<1||receiverId===req.user.id)return res.status(400).json({error:'Choose another registered user.'});
  const target=await pg.one('SELECT id FROM users WHERE id=$1',[receiverId]); if(!target)return res.status(404).json({error:'User not found.'});
  const a=Math.min(req.user.id,receiverId),b=Math.max(req.user.id,receiverId);
  const existing=await pg.one('SELECT id FROM dm_conversations WHERE user_one=$1 AND user_two=$2',[a,b]); if(existing)return res.json({message:'A private conversation already exists.',conversationId:existing.id});
  const pending=await pg.one("SELECT id FROM dm_invites WHERE sender_id=$1 AND receiver_id=$2 AND status='pending'",[req.user.id,receiverId]); if(pending)return res.status(409).json({error:'Your invitation is already pending.'});
  const invite=await pg.one("INSERT INTO dm_invites(sender_id,receiver_id,status) VALUES($1,$2,'pending') RETURNING id",[req.user.id,receiverId]);
  emitUser(receiverId,'chat:invite',{inviteId:invite.id,senderId:req.user.id}); emitUser(receiverId,'notification:new',{type:'dm_invite'}); res.status(201).json({message:'DM invitation sent.'});
 } catch(e){ console.error('DM invite create failed:',e.message); res.status(500).json({error:'Could not send invitation.'}); }
});

router.post('/api/chat/dm-invites/:id/:action',auth,async(req,res)=>{
 try {
  const invite=await pg.one('SELECT * FROM dm_invites WHERE id=$1',[Number(req.params.id)]); if(!invite)return res.status(404).json({error:'Invitation not found.'});
  if(invite.receiver_id!==req.user.id)return res.status(403).json({error:'Only the invited user can respond.'}); if(invite.status!=='pending')return res.status(409).json({error:'This invitation is no longer pending.'});
  if(req.params.action==='reject'){await pg.query("UPDATE dm_invites SET status='rejected',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[invite.id]); emitUser(invite.sender_id,'chat:invite-updated',{inviteId:invite.id,status:'rejected'}); return res.json({message:'Invitation declined.'});}
  if(req.params.action!=='accept')return res.status(400).json({error:'Invalid invitation action.'});
  const one=Math.min(invite.sender_id,invite.receiver_id),two=Math.max(invite.sender_id,invite.receiver_id);
  const conversationId=await pg.transaction(async tx=>{
   await tx.query("UPDATE dm_invites SET status='accepted',updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND status='pending'",[invite.id]);
   const conv=await tx.one('INSERT INTO dm_conversations(user_one,user_two) VALUES($1,$2) ON CONFLICT(user_one,user_two) DO UPDATE SET user_one=EXCLUDED.user_one RETURNING id',[one,two]); return conv.id;
  });
  emitUser(invite.sender_id,'chat:dm-ready',{conversationId}); emitUser(invite.receiver_id,'chat:dm-ready',{conversationId}); res.json({message:'Invitation accepted. Your private chat is ready.',conversationId});
 } catch(e){ console.error('DM invite response failed:',e.message); res.status(500).json({error:'Could not process invitation.'}); }
});

router.post('/api/chat/connect/:userId',auth,async(req,res)=>{
 try {
  const otherId=Number(req.params.userId); if(!Number.isInteger(otherId)||otherId<1||otherId===req.user.id)return res.status(400).json({error:'Choose another registered user.'});
  const target=await pg.one('SELECT id FROM users WHERE id=$1',[otherId]); if(!target)return res.status(404).json({error:'User not found.'});
  const one=Math.min(req.user.id,otherId),two=Math.max(req.user.id,otherId);
  const conversation=await pg.one('INSERT INTO dm_conversations(user_one,user_two) VALUES($1,$2) ON CONFLICT(user_one,user_two) DO UPDATE SET user_one=EXCLUDED.user_one RETURNING id',[one,two]);
  res.json({message:'Connection ready. You can now message this user.',conversationId:conversation.id});
 } catch(e){ console.error('DM connect failed:',e.message); res.status(500).json({error:'Could not create conversation.'}); }
});

router.get('/api/chat/dms',auth,async(req,res)=>{
 try {
  const rows=await pg.many(`SELECT c.id,c.created_at,CASE WHEN c.user_one=$1 THEN c.user_two ELSE c.user_one END AS other_user_id,u.name AS other_name,u.role AS other_role,(SELECT message FROM dm_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_message,(SELECT created_at FROM dm_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_message_at FROM dm_conversations c JOIN users u ON u.id=CASE WHEN c.user_one=$1 THEN c.user_two ELSE c.user_one END WHERE c.user_one=$1 OR c.user_two=$1 ORDER BY COALESCE((SELECT created_at FROM dm_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1),c.created_at) DESC`,[req.user.id]); res.json({conversations:rows});
 } catch(e){ console.error('DM list failed:',e.message); res.status(500).json({error:'Could not load conversations.'}); }
});

router.get('/api/chat/dms/:id/messages',auth,async(req,res)=>{
 try {
  const id=Number(req.params.id); const c=await pg.one('SELECT * FROM dm_conversations WHERE id=$1 AND (user_one=$2 OR user_two=$2)',[id,req.user.id]); if(!c)return res.status(404).json({error:'Conversation not found.'});
  const rows=await pg.many(`SELECT m.id,m.sender_id,u.name AS sender_name,m.message,m.created_at FROM dm_messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=$1 ORDER BY m.id DESC LIMIT 100`,[id]); res.json({messages:rows.reverse()});
 } catch(e){ console.error('DM messages read failed:',e.message); res.status(500).json({error:'Could not load messages.'}); }
});

router.post('/api/chat/dms/:id/messages',auth,async(req,res)=>{
 try {
  const id=Number(req.params.id); const c=await pg.one('SELECT * FROM dm_conversations WHERE id=$1 AND (user_one=$2 OR user_two=$2)',[id,req.user.id]); if(!c)return res.status(404).json({error:'Conversation not found.'});
  const message=String(req.body?.message||'').trim(); if(!message||message.length>1200)return res.status(400).json({error:'Write a message up to 1,200 characters.'});
  const saved=await pg.one('INSERT INTO dm_messages(conversation_id,sender_id,message) VALUES($1,$2,$3) RETURNING id,conversation_id,sender_id,message,created_at',[id,req.user.id,message]);
  const row=await pg.one('SELECT m.id,m.conversation_id,m.sender_id,u.name AS sender_name,m.message,m.created_at FROM dm_messages m JOIN users u ON u.id=m.sender_id WHERE m.id=$1',[saved.id]);
  const other=c.user_one===req.user.id?c.user_two:c.user_one; emitUser(other,'chat:dm-message',row); emitUser(req.user.id,'chat:dm-message',row); emitUser(other,'notification:new',{type:'dm_message',senderName:row.sender_name}); res.status(201).json({message:row});
 } catch(e){ console.error('DM message send failed:',e.message); res.status(500).json({error:'Could not send message.'}); }
});

router.get('/api/testimonials',async(req,res)=>{
 try { const rows=await pg.many(`SELECT t.id,t.rating,t.message,t.created_at,u.name,u.role,p.category FROM testimonials t JOIN users u ON u.id=t.user_id LEFT JOIN creator_profiles p ON p.user_id=u.id ORDER BY t.id DESC LIMIT 30`); res.json({testimonials:rows}); }
 catch(e){console.error('Testimonials read failed:',e.message);res.status(500).json({error:'Could not load testimonials.'});}
});

router.post('/api/testimonials',auth,async(req,res)=>{
 try {
  const rating=Number(req.body?.rating),message=String(req.body?.message||'').trim(); if(!Number.isInteger(rating)||rating<1||rating>5)return res.status(400).json({error:'Choose a rating from 1 to 5 stars.'}); if(message.length<10||message.length>1000)return res.status(400).json({error:'Write a testimonial between 10 and 1,000 characters.'});
  const saved=await pg.one('INSERT INTO testimonials(user_id,rating,message) VALUES($1,$2,$3) RETURNING id',[req.user.id,rating,message]);
  const row=await pg.one(`SELECT t.id,t.rating,t.message,t.created_at,u.name,u.role,p.category FROM testimonials t JOIN users u ON u.id=t.user_id LEFT JOIN creator_profiles p ON p.user_id=u.id WHERE t.id=$1`,[saved.id]); res.status(201).json({message:'Thank you! Your testimonial has been published.',testimonial:row});
 } catch(e){console.error('Testimonial write failed:',e.message);res.status(500).json({error:'Could not publish testimonial.'});}
});

  app.use(router);
  return router;
};
