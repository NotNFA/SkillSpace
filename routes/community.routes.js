'use strict';

module.exports = function registerCommunityRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/community/posts',async(req,res)=>{
 try{
  const category=String(req.query.category||'All');let sql=`SELECT cp.id,cp.client_user_id,cp.title,cp.category,cp.project_type,cp.description,cp.budget,cp.created_at,u.name AS client_name,cl.company,cl.bio,cl.social_url,cl.rating AS client_rating,cl.rating_count AS client_rating_count,(SELECT COUNT(*)::int FROM community_messages cm WHERE cm.post_id=cp.id) AS response_count FROM community_posts cp JOIN users u ON u.id=cp.client_user_id LEFT JOIN client_profiles cl ON cl.user_id=cp.client_user_id`;const args=[];
  if(category&&category!=='All'){args.push(category);sql+=` WHERE cp.category=$${args.length}`;}sql+=' ORDER BY cp.id DESC';const posts=await pg.many(sql,args);res.json({posts});
 }catch(e){console.error('Community list error:',e.message);res.status(500).json({error:'Could not load community projects.'});}
});

router.post('/api/community/posts',auth,async(req,res)=>{
 try{
  if(req.user.role!=='client')return res.status(403).json({error:'Only client accounts can post projects in Community.'});const b=req.body||{};const title=String(b.title||'').trim(),category=String(b.category||'').trim(),description=String(b.description||'').trim();
  if(!title||!category||!description)return res.status(400).json({error:'Project title, category and description are required.'});if(!TALENT_CATEGORIES.includes(category))return res.status(400).json({error:'Choose a valid talent category.'});if(title.length>120||description.length>1000)return res.status(400).json({error:'Please keep the project title and description concise.'});
  const post=await pg.one('INSERT INTO community_posts(client_user_id,title,category,project_type,description,budget) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[req.user.id,title,category,String(b.project_type||'').trim(),description,String(b.budget||'').trim()]);res.status(201).json({message:'Your project is now live in Community.',postId:post.id});
 }catch(e){console.error('Community post create failed:',e.message);res.status(500).json({error:'Could not publish project.'});}
});

router.get('/api/community/posts/:id',auth,async(req,res)=>{
 try{const post=await pg.one(`SELECT cp.id,cp.client_user_id,cp.title,cp.category,cp.project_type,cp.description,cp.budget,cp.created_at,u.name AS client_name,cl.company,cl.bio,cl.social_url,cl.rating AS client_rating,cl.rating_count AS client_rating_count FROM community_posts cp JOIN users u ON u.id=cp.client_user_id LEFT JOIN client_profiles cl ON cl.user_id=cp.client_user_id WHERE cp.id=$1`,[req.params.id]);if(!post)return res.status(404).json({error:'Community project not found.'});const responses=await pg.many(`SELECT cm.id,cm.creator_user_id,cm.message,cm.created_at,u.name AS creator_name,cr.rating AS creator_rating,cr.rating_count AS creator_rating_count FROM community_messages cm JOIN users u ON u.id=cm.creator_user_id JOIN creator_profiles cr ON cr.user_id=cm.creator_user_id WHERE cm.post_id=$1 ORDER BY cm.id DESC`,[post.id]);res.json({post,responses});}
 catch(e){console.error('Community post read failed:',e.message);res.status(500).json({error:'Could not load community project.'});}
});

router.post('/api/community/posts/:id/messages',auth,async(req,res)=>{
 try{
  if(req.user.role!=='creator')return res.status(403).json({error:'Only creators/editors can respond to Community projects.'});const post=await pg.one('SELECT id,client_user_id,title FROM community_posts WHERE id=$1',[req.params.id]);if(!post)return res.status(404).json({error:'Community project not found.'});
  const message=String(req.body?.message||'').trim();if(!message)return res.status(400).json({error:'Write a short message before sending.'});if(message.length>600)return res.status(400).json({error:'Message is too long. Keep it under 600 characters.'});
  const existing=await pg.one('SELECT id FROM community_messages WHERE post_id=$1 AND creator_user_id=$2',[post.id,req.user.id]);if(existing)return res.status(409).json({error:'You have already messaged this client about this project.'});
  const saved=await pg.one('INSERT INTO community_messages(post_id,client_user_id,creator_user_id,message) VALUES($1,$2,$3,$4) RETURNING id',[post.id,post.client_user_id,req.user.id,message]);emitUser(post.client_user_id,'notification:new',{type:'community_message',postId:post.id,messageId:saved.id});res.status(201).json({message:'Message sent to the client.',postId:post.id});
 }catch(e){console.error('Community response failed:',e.message);res.status(500).json({error:'Could not send message.'});}
});

router.get('/api/community/my-posts',auth,async(req,res)=>{
 try{if(req.user.role!=='client')return res.status(403).json({error:'Client account required.'});const posts=await pg.many(`SELECT cp.*, (SELECT COUNT(*)::int FROM community_messages cm WHERE cm.post_id=cp.id) AS response_count FROM community_posts cp WHERE cp.client_user_id=$1 ORDER BY cp.id DESC`,[req.user.id]);res.json({posts});}
 catch(e){console.error('My community posts failed:',e.message);res.status(500).json({error:'Could not load your projects.'});}
});

router.post('/api/hiring-requests',auth,async(req,res)=>{
 try{
  if(req.user.role!=='client')return res.status(403).json({error:'Only client accounts can send hiring requests.'});const creatorId=Number(req.body?.creatorId);if(!Number.isInteger(creatorId)||creatorId<1)return res.status(400).json({error:'Invalid creator selected.'});
  const creator=await pg.one("SELECT u.id,u.name FROM users u JOIN creator_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.role='creator'",[creatorId]);if(!creator)return res.status(404).json({error:'Creator not found. Please refresh the creators list and try again.'});
  const client=await clientData(req.user.id);if(!client)return res.status(401).json({error:'Client account not found. Please log in again.'});
  const existing=await pg.one("SELECT id FROM hiring_requests WHERE client_user_id=$1 AND creator_user_id=$2 AND status='pending'",[req.user.id,creator.id]);if(existing)return res.status(409).json({error:'You already have a pending request with this creator.'});
  const saved=await pg.one("INSERT INTO hiring_requests(client_user_id,creator_user_id,client_name,client_email,contact_url,status) VALUES($1,$2,$3,$4,$5,'pending') RETURNING id",[req.user.id,creator.id,client.name,client.email,client.social_url||'']);
  emitUser(creator.id,'notification:new',{type:'hire',requestId:saved.id});res.status(201).json({message:`${creator.name} will reach out to you shortly.`,requestId:saved.id});
 }catch(e){console.error('Hiring request error:',e.message);res.status(500).json({error:'Could not send the hiring request.'});}
});

  app.use(router);
  return router;
};
