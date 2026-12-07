'use strict';

module.exports = function registerAdminRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/admin/overview',auth,adminOnly,async(req,res)=>{
 try{
  const [users,creators,clients,projects,submissions,meetings,payments,verified,pending]=await Promise.all([
   pg.one('SELECT COUNT(*)::int AS total FROM users'),
   pg.one("SELECT COUNT(*)::int AS total FROM users WHERE role='creator' AND LOWER(email) <> ALL($1::text[])",[Array.from(ADMIN_EMAILS)]),
   pg.one("SELECT COUNT(*)::int AS total FROM users WHERE role='client' AND LOWER(email) <> ALL($1::text[])",[Array.from(ADMIN_EMAILS)]),
   pg.one('SELECT COUNT(*)::int AS total FROM assurance_projects'),
   pg.one('SELECT COUNT(*)::int AS total FROM project_submissions'),
   pg.one('SELECT COUNT(*)::int AS total FROM meetings'),
   pg.one('SELECT COUNT(*)::int AS total FROM milestone_payments'),
   pg.one("SELECT COUNT(*)::int AS total FROM creator_profiles cp JOIN users u ON u.id=cp.user_id WHERE cp.verified=1 AND LOWER(u.email) <> ALL($1::text[])",[Array.from(ADMIN_EMAILS)]),
   pg.one("SELECT COUNT(*)::int AS total FROM creator_profiles cp JOIN users u ON u.id=cp.user_id WHERE cp.verified=0 AND LOWER(u.email) <> ALL($1::text[])",[Array.from(ADMIN_EMAILS)])
  ]);
  const [paymentValue,disputes]=await Promise.all([
   pg.one('SELECT COALESCE(SUM(amount_paise),0)::bigint AS total FROM milestone_payments'),
   pg.one("SELECT COUNT(*)::int AS total FROM milestone_payments WHERE status='DISPUTED'")
  ]);
  const latest=await pg.many(`SELECT u.id,u.name,u.email,u.created_at,p.category,p.verified,p.profile_saved FROM users u JOIN creator_profiles p ON p.user_id=u.id WHERE u.role='creator' AND LOWER(u.email) <> ALL($1::text[]) ORDER BY u.created_at DESC LIMIT 100`,[Array.from(ADMIN_EMAILS)]);
  res.json({stats:{users:users.total,creators:creators.total,clients:clients.total,projects:projects.total,submissions:submissions.total,meetings:meetings.total,payments:payments.total,paymentAmountPaise:paymentValue.total,disputedPayments:disputes.total,verified:verified.total,pendingVerification:pending.total},creators:latest});
 }catch(e){console.error('Admin overview failed:',e.message);res.status(500).json({error:'Could not load admin analytics.'});}
});

router.patch('/api/admin/creators/:id/verification',auth,adminOnly,async(req,res)=>{
 try{
  // creator_profiles.verified is an INTEGER (0/1) in the existing PostgreSQL schema.
  // Accept JSON booleans and numeric/string equivalents, then persist an integer.
  const rawVerified=req.body?.verified;
  let verified;
  if(rawVerified===true||rawVerified===1||rawVerified==='1'||rawVerified==='true')verified=1;
  else if(rawVerified===false||rawVerified===0||rawVerified==='0'||rawVerified==='false')verified=0;
  else return res.status(400).json({error:'The verified field must be true/false or 1/0.'});
  const updated=await pg.one('UPDATE creator_profiles SET verified=$1 WHERE user_id=$2 RETURNING user_id,verified',[verified,req.params.id]);
  if(!updated)return res.status(404).json({error:'Creator profile not found.'});
  io.emit('profile:updated',{creatorId:Number(updated.user_id),verified:Number(updated.verified)===1});
  res.json({message:verified===1?'Creator verified successfully.':'Verification badge removed.',creator:{...updated,verified:Number(updated.verified)===1}});
 }catch(e){console.error('Creator verification update failed:',e.message);res.status(500).json({error:'Could not update creator verification.'});}
});

router.get('/api/admin/users',auth,adminOnly,async(req,res)=>{
 try{
  const q=String(req.query.q||'').trim().toLowerCase(),role=String(req.query.role||'all');
  const args=[];let sql=`SELECT u.id,u.name,u.email,u.role,u.created_at,
   CASE WHEN u.role='creator' THEN COALESCE(cp.verified,0) ELSE NULL END AS verified,
   CASE WHEN u.role='creator' THEN cp.category ELSE NULL END AS category,
   (ub.user_id IS NOT NULL) AS banned,ub.reason AS ban_reason
   FROM users u LEFT JOIN creator_profiles cp ON cp.user_id=u.id LEFT JOIN user_bans ub ON ub.user_id=u.id WHERE LOWER(u.email) <> ALL($1::text[])`;
  args.push(Array.from(ADMIN_EMAILS));
  if(['creator','client'].includes(role)){args.push(role);sql+=` AND u.role=$${args.length}`;}
  if(q){args.push('%'+q+'%');sql+=` AND (LOWER(u.name) LIKE $${args.length} OR LOWER(u.email) LIKE $${args.length})`;}
  sql+=' ORDER BY u.created_at DESC LIMIT 500';
  res.json({users:await pg.many(sql,args)});
 }catch(e){console.error('Admin users failed:',e.message);res.status(500).json({error:'Could not load users.'});}
});

router.delete('/api/admin/users/:id',auth,adminOnly,async(req,res)=>{
 try{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Invalid user ID.'});
  const target=await pg.one('SELECT id,email FROM users WHERE id=$1',[id]);
  if(!target)return res.status(404).json({error:'User not found.'});
  if(isAdminEmail(target.email))return res.status(403).json({error:'Administrator accounts cannot be deleted from user management.'});
  const uploads=await pg.many(`SELECT DISTINCT ps.zip_path FROM project_submissions ps LEFT JOIN assurance_projects ap ON ap.id=ps.project_id WHERE ps.creator_id=$1 OR ap.client_id=$1`,[id]);
  await pg.query('DELETE FROM users WHERE id=$1',[id]);
  for(const item of uploads){if(String(item.zip_path||'').startsWith('cloudinary:')){try{await cloudinaryStorage.destroyAsset(item.zip_path.slice('cloudinary:'.length));}catch{console.error('Admin deletion: Cloudinary cleanup may require manual follow-up.')}}}
  res.json({message:'User account deleted.'});
 }catch(e){console.error('Admin user deletion failed:',e.message);res.status(500).json({error:'Could not delete user account.'});}
});

router.patch('/api/admin/users/:id/ban',auth,adminOnly,async(req,res)=>{
 try{
  const id=Number(req.params.id),banned=req.body?.banned===true;
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Invalid user ID.'});
  const target=await pg.one('SELECT id,email FROM users WHERE id=$1',[id]);
  if(!target)return res.status(404).json({error:'User not found.'});
  if(isAdminEmail(target.email))return res.status(403).json({error:'Administrator accounts cannot be banned.'});
  if(banned){const reason=String(req.body?.reason||'').trim();if(reason.length<3||reason.length>1000)return res.status(400).json({error:'Enter a ban reason (3–1000 characters).'});await pg.query(`INSERT INTO user_bans(user_id,reason,banned_by) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET reason=EXCLUDED.reason,banned_by=EXCLUDED.banned_by,created_at=NOW()`,[id,reason,req.user.id]);io.in(`user:${id}`).disconnectSockets(true);res.json({message:'User banned successfully.'});}
  else{await pg.query('DELETE FROM user_bans WHERE user_id=$1',[id]);res.json({message:'User unbanned successfully.'});}
 }catch(e){console.error('Admin ban update failed:',e.message);res.status(500).json({error:'Could not update user ban status.'});}
});

router.post('/api/reports',auth,async(req,res)=>{
 try{
  const reportedUserId=Number(req.body?.reportedUserId),reason=String(req.body?.reason||'').trim();
  if(!Number.isSafeInteger(reportedUserId)||reportedUserId<1||reportedUserId===Number(req.user.id))return res.status(400).json({error:'Choose a valid profile to report.'});
  if(reason.length<10||reason.length>1500)return res.status(400).json({error:'Please provide a reason between 10 and 1500 characters.'});
  const reporter=await pg.one('SELECT id,name,email FROM users WHERE id=$1',[req.user.id]);
  const reported=await pg.one('SELECT id,name,email,role FROM users WHERE id=$1',[reportedUserId]);
  if(!reporter||!reported||!['creator','client'].includes(reported.role))return res.status(404).json({error:'The reported profile was not found.'});
  if(isAdminEmail(reported.email))return res.status(400).json({error:'Administrator accounts cannot be reported as Creator/Client profiles.'});
  const report=await pg.one(`INSERT INTO user_reports(reporter_user_id,reported_user_id,reporter_name,reporter_email,reported_name,reported_email,reported_role,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,created_at,status`,[reporter.id,reported.id,reporter.name,reporter.email,reported.name,reported.email,reported.role,reason]);
  res.status(201).json({message:'Your report has been submitted to the SkillSpace admin team.',report});
 }catch(e){console.error('User report submission failed:',e.message);res.status(500).json({error:'Could not submit your report.'});}
});

router.get('/api/admin/user-reports',auth,adminOnly,async(req,res)=>{
 try{const status=String(req.query.status||'all');const args=[];let where='';if(['open','reviewing','resolved','dismissed'].includes(status)){args.push(status);where='WHERE r.status=$1';}
  const reports=await pg.many(`SELECT r.id,r.reporter_user_id,r.reported_user_id,r.reporter_name,r.reporter_email,r.reported_name,r.reported_email,r.reported_role,r.reason,r.status,r.created_at,r.admin_note,r.resolved_at FROM user_reports r ${where} ORDER BY CASE WHEN r.status='open' THEN 0 WHEN r.status='reviewing' THEN 1 ELSE 2 END,r.created_at DESC LIMIT 500`,args);
  res.json({reports});
 }catch(e){console.error('Admin user reports failed:',e.message);res.status(500).json({error:'Could not load user reports.'});}
});

router.patch('/api/admin/user-reports/:id',auth,adminOnly,async(req,res)=>{
 try{const id=Number(req.params.id),status=String(req.body?.status||''),note=String(req.body?.adminNote||'').trim();if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Invalid report ID.'});if(!['open','reviewing','resolved','dismissed'].includes(status))return res.status(400).json({error:'Invalid report status.'});const updated=await pg.one(`UPDATE user_reports SET status=$1,admin_note=$2,resolved_at=CASE WHEN $1 IN ('resolved','dismissed') THEN NOW() ELSE NULL END WHERE id=$3 RETURNING id,status,admin_note,resolved_at`,[status,note||null,id]);if(!updated)return res.status(404).json({error:'Report not found.'});res.json({message:'Report status updated.',report:updated});}
 catch(e){console.error('Admin report update failed:',e.message);res.status(500).json({error:'Could not update report status.'});}
});

router.get('/api/admin/projects',auth,adminOnly,async(req,res)=>{
 try{const projects=await pg.many(`SELECT p.id,p.title,p.status,p.budget,p.currency,p.deadline,p.created_at,
 c.id AS client_id,c.name AS client_name,c.email AS client_email,
 r.id AS creator_id,r.name AS creator_name,r.email AS creator_email,
 (SELECT COUNT(*)::int FROM project_submissions s WHERE s.project_id=p.id) AS submissions_count
 FROM assurance_projects p JOIN users c ON c.id=p.client_id JOIN users r ON r.id=p.creator_id ORDER BY p.created_at DESC LIMIT 500`);
 res.json({projects});}catch(e){console.error('Admin projects failed:',e.message);res.status(500).json({error:'Could not load projects.'});}
});

router.get('/api/admin/submissions',auth,adminOnly,async(req,res)=>{
 try{const submissions=await pg.many(`SELECT s.id,s.project_id,s.milestone_id,s.creator_id,s.zip_name,s.validation_status,s.validation_json,s.ai_attempts,s.last_ai_attempt_at,s.created_at,
 p.title AS project_title,u.name AS creator_name,m.title AS milestone_title
 FROM project_submissions s JOIN assurance_projects p ON p.id=s.project_id JOIN users u ON u.id=s.creator_id LEFT JOIN project_milestones m ON m.id=s.milestone_id
 ORDER BY s.created_at DESC LIMIT 500`);
 res.json({submissions});}catch(e){console.error('Admin submissions failed:',e.message);res.status(500).json({error:'Could not load AI review records.'});}
});

router.get('/api/admin/payments',auth,adminOnly,async(req,res)=>{
 try{const payments=await pg.many(`SELECT mp.id,mp.project_id,mp.milestone_id,mp.client_id,mp.creator_id,mp.amount_paise,mp.status,mp.payment_method,mp.utr,mp.paid_at,mp.client_note,mp.created_at,mp.updated_at,
 p.title AS project_title,m.title AS milestone_title,c.name AS client_name,r.name AS creator_name
 FROM milestone_payments mp JOIN assurance_projects p ON p.id=mp.project_id JOIN project_milestones m ON m.id=mp.milestone_id
 JOIN users c ON c.id=mp.client_id JOIN users r ON r.id=mp.creator_id ORDER BY mp.created_at DESC LIMIT 500`);
 res.json({payments});}catch(e){console.error('Admin payments failed:',e.message);res.status(500).json({error:'Could not load payment records.'});}
});

router.get('/api/admin/meetings',auth,adminOnly,async(req,res)=>{
 try{const meetings=await pg.many(`SELECT m.id,m.title,m.purpose,m.meeting_date,m.duration,m.meeting_type,m.status,m.created_at,
 a.name AS requester_name,a.email AS requester_email,b.name AS receiver_name,b.email AS receiver_email
 FROM meetings m JOIN users a ON a.id=m.requester_id JOIN users b ON b.id=m.receiver_id ORDER BY m.meeting_date DESC LIMIT 500`);
 res.json({meetings});}catch(e){console.error('Admin meetings failed:',e.message);res.status(500).json({error:'Could not load meetings.'});}
});

router.get('/api/admin/support',auth,adminOnly,async(req,res)=>{
 try{const [notifications,disputes]=await Promise.all([
  pg.many(`SELECT n.id,n.user_id,n.type,n.message,n.project_id,n.submission_id,n.created_at,u.name AS user_name,u.email AS user_email
   FROM assurance_notifications n LEFT JOIN users u ON u.id=n.user_id ORDER BY n.id DESC LIMIT 100`),
  pg.many(`SELECT mp.id,mp.status,mp.client_note,mp.updated_at,p.title AS project_title,c.name AS client_name,r.name AS creator_name
   FROM milestone_payments mp JOIN assurance_projects p ON p.id=mp.project_id JOIN users c ON c.id=mp.client_id JOIN users r ON r.id=mp.creator_id
   WHERE mp.status='DISPUTED' ORDER BY mp.updated_at DESC LIMIT 100`)
 ]);res.json({notifications,disputes});}catch(e){console.error('Admin support failed:',e.message);res.status(500).json({error:'Could not load support activity.'});}
});

router.get('/api/admin/system',auth,adminOnly,async(req,res)=>{
 res.json({adminEmail:req.user.email,models:{gemini:process.env.GEMINI_MODEL||'not configured',groq:process.env.GROQ_MODEL||'not configured',openrouter:process.env.OPENROUTER_MODEL||'not configured'},
 providers:{gemini:Boolean(process.env.GEMINI_API_KEY),groq:Boolean(process.env.GROQ_API_KEY),openrouter:Boolean(process.env.OPENROUTER_API_KEY),cloudinary:Boolean(process.env.CLOUDINARY_CLOUD_NAME&&process.env.CLOUDINARY_API_KEY&&process.env.CLOUDINARY_API_SECRET),zoom:Boolean(process.env.ZOOM_CLIENT_ID&&process.env.ZOOM_CLIENT_SECRET&&process.env.ZOOM_REDIRECT_URI)}});
});

  app.use(router);
  return router;
};
