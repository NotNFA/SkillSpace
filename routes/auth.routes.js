'use strict';

module.exports = function registerAuthRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/auth/registration-config', (req,res)=>{res.setHeader('Cache-Control','no-store');res.json({adminRegistration:isAdminEmail(req.query.email)});});

router.post('/api/auth/register',authRateLimit,async(req,res)=>{
 const {name,email,password,role='creator',category='UI/UX Designer',portfolio=''}=req.body||{};
 if(!name||!email||!password)return res.status(400).json({error:'Name, email and password are required.'});
 if(password.length<8)return res.status(400).json({error:'Password must be at least 8 characters.'});
 const adminRegistration=isAdminEmail(email);
 if(!adminRegistration&&!['creator','client'].includes(role))return res.status(400).json({error:'Invalid account type.'});
 if(!adminRegistration&&role==='creator'&&!TALENT_CATEGORIES.includes(category))return res.status(400).json({error:'Choose a valid talent category.'});
 const storedRole=adminRegistration?'client':role;
 try{
  const hash=await bcrypt.hash(password,12);
  const user=await pg.transaction(async tx=>{
   const created=await tx.one('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role',[name.trim(),email.trim().toLowerCase(),hash,storedRole]);
   if(!adminRegistration){if(storedRole==='creator')await tx.query('INSERT INTO creator_profiles(user_id,category,portfolio_url) VALUES($1,$2,$3)',[created.id,category,portfolio||'']);else await tx.query('INSERT INTO client_profiles(user_id) VALUES($1)',[created.id]);}
   return created;
  });
  res.status(201).json({message:'Account created successfully.',token:sign(user),user:publicUser(user)});
 }catch(e){if(e.code==='23505'||String(e.message).includes('UNIQUE'))return res.status(409).json({error:'An account with this email already exists. Please log in.'});console.error('Registration failed:',e.message);res.status(500).json({error:'Could not create account.'});}
});

router.post('/api/auth/login',authRateLimit,async(req,res)=>{
 try{
  const {email,password,role}=req.body||{}; if(!email||!password)return res.status(400).json({error:'Email and password are required.'}); if(role&&!['creator','client'].includes(role))return res.status(400).json({error:'Invalid account type.'});
  const user=await pg.one('SELECT * FROM users WHERE LOWER(email)=LOWER($1)',[email.trim()]);
  if(!user||!(await bcrypt.compare(password,user.password_hash)))return res.status(401).json({error:'Incorrect email or password.'});
  if(!isAdminEmail(user.email)){const ban=await pg.one('SELECT reason FROM user_bans WHERE user_id=$1',[user.id]);if(ban)return res.status(403).json({error:'This SkillSpace account is banned. Reason: '+(ban.reason||'Not specified'),code:'USER_BANNED'});}
  if(role&&!isAdminEmail(user.email)&&user.role!==role)return res.status(403).json({error:`This account is registered as a ${user.role==='creator'?'Creator / Editor':'Client / Hirer'}. Choose the correct account type.`});
  res.json({message:'Login successful.',token:sign(user),user:publicUser(user)});
 }catch(e){console.error('Login failed:',e.message);res.status(500).json({error:'Could not log in.'});}
});

router.get('/api/me',auth,async(req,res)=>{
 try{const user=await pg.one('SELECT id,name,email,role,created_at FROM users WHERE id=$1',[req.user.id]);if(!user)return res.status(404).json({error:'User not found.'});res.json({user:publicUser(user)});}
 catch(e){console.error('Current user lookup failed:',e.message);res.status(500).json({error:'Could not load account.'});}
});

router.delete('/api/account',auth,async(req,res)=>{
 try{
  const current=await pg.one('SELECT id,email FROM users WHERE id=$1',[req.user.id]);
  if(!current)return res.status(404).json({error:'Account not found.'});
  const relatedUploads=await pg.many(`SELECT DISTINCT ps.zip_path FROM project_submissions ps LEFT JOIN assurance_projects ap ON ap.id=ps.project_id WHERE ps.creator_id=$1 OR ap.client_id=$1`,[req.user.id]);
  await pg.query('DELETE FROM users WHERE id=$1',[req.user.id]);
  for(const item of relatedUploads){
   if(String(item.zip_path||'').startsWith('cloudinary:')){
    try{await cloudinaryStorage.destroyAsset(item.zip_path.slice('cloudinary:'.length));}
    catch(cleanupError){console.error('Account deletion Cloudinary cleanup failed; orphaned asset may need manual cleanup.');}
   }else if(item.zip_path){try{const localPath=path.resolve(__dirname,item.zip_path);if(localPath.startsWith(path.resolve(__dirname,'uploads')+path.sep)&&fs.existsSync(localPath))fs.unlinkSync(localPath);}catch{}}
  }
  res.json({message:'Your SkillSpace account has been deleted.'});
 }catch(e){console.error('Account deletion failed:',e.message);res.status(500).json({error:'Account could not be deleted because some related records could not be safely removed. Please contact support.'});}
});

  app.use(router);
  return router;
};
