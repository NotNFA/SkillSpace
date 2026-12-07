'use strict';

module.exports = function registerProfilesRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.put('/api/creator-profile',auth,async(req,res)=>{
 try{
  if(req.user.role!=='creator')return res.status(403).json({error:'Creator account required.'});const b=req.body||{};const category=String(b.category||'UI/UX Designer');if(!TALENT_CATEGORIES.includes(category))return res.status(400).json({error:'Choose a valid talent category.'});const exp=Math.max(0,parseInt(b.experience_years,10)||0);const socials={instagram:String(b.instagram||''),linkedin:String(b.linkedin||''),behance:String(b.behance||''),website:String(b.website||'')};
  await pg.query(`UPDATE creator_profiles SET category=$1,experience_years=$2,qualifications=$3,skills=$4,bio=$5,portfolio_url=$6,social_url=$7,socials_json=$8,sample_works=$9,work_mode=$10,expected_salary=$11,hourly_rate=$12,profile_saved=1 WHERE user_id=$13`,[category,exp,String(b.qualifications||''),String(b.skills||''),String(b.bio||''),String(b.portfolio_url||''),String(b.social_url||''),JSON.stringify(socials),String(b.sample_works||''),String(b.work_mode||'Part-time'),String(b.expected_salary||''),Math.max(0,parseInt(b.hourly_rate,10)||0),req.user.id]);
  const savedCreator=await creatorData(req.user.id);const publicCreator={...savedCreator};delete publicCreator.email;io.emit('profile:updated',{creatorId:req.user.id,creator:publicCreator});res.json({message:'Creator profile saved.',creator:savedCreator});
 }catch(e){console.error('Creator profile save failed:',e.message);res.status(500).json({error:'Could not save creator profile.'});}
});

router.get('/api/creator-profile',auth,async(req,res)=>{
 try{if(req.user.role!=='creator')return res.status(403).json({error:'Creator account required.'});const c=await creatorData(req.user.id);if(!c)return res.status(404).json({error:'Creator profile not found.'});c.socials=safeJson(c.socials_json);res.json({creator:c});}
 catch(e){console.error('Creator profile read failed:',e.message);res.status(500).json({error:'Could not load creator profile.'});}
});

router.put('/api/client-profile',auth,async(req,res)=>{
 try{if(req.user.role!=='client')return res.status(403).json({error:'Client account required.'});const b=req.body||{};await pg.query(`INSERT INTO client_profiles(user_id,company,bio,social_url,profile_saved) VALUES($1,$2,$3,$4,1) ON CONFLICT(user_id) DO UPDATE SET company=EXCLUDED.company,bio=EXCLUDED.bio,social_url=EXCLUDED.social_url,profile_saved=1`,[req.user.id,String(b.company||''),String(b.bio||''),String(b.social_url||'')]);res.json({message:'Client profile saved.',client:await clientData(req.user.id)});}
 catch(e){console.error('Client profile save failed:',e.message);res.status(500).json({error:'Could not save client profile.'});}
});

router.get('/api/client-profile',auth,async(req,res)=>{
 try{if(req.user.role!=='client')return res.status(403).json({error:'Client account required.'});res.json({client:await clientData(req.user.id)});}
 catch(e){console.error('Client profile read failed:',e.message);res.status(500).json({error:'Could not load client profile.'});}
});

  app.use(router);
  return router;
};
