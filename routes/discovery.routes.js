'use strict';

module.exports = function registerDiscoveryRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/creators',async(req,res)=>{
 try{
  const {category='All',search=''}=req.query;let sql=`SELECT u.id,u.name,p.category,p.experience_years,p.qualifications,p.skills,p.bio,p.portfolio_url,p.social_url,p.socials_json,p.sample_works,p.work_mode,p.expected_salary,p.hourly_rate,p.verified,p.rating,p.rating_count FROM users u JOIN creator_profiles p ON p.user_id=u.id WHERE u.role='creator' AND LOWER(u.email) <> ALL($1::text[]) AND NOT EXISTS (SELECT 1 FROM user_bans ub WHERE ub.user_id=u.id)`;const args=[Array.from(ADMIN_EMAILS)];
  if(category&&category!=='All'){args.push(category);sql+=` AND p.category=$${args.length}`;}
  if(search){args.push('%'+String(search).toLowerCase()+'%');sql+=` AND LOWER(u.name||' '||p.category||' '||p.skills||' '||p.qualifications||' '||p.bio) LIKE $${args.length}`;}
  sql+=' ORDER BY p.verified DESC,u.id DESC';const rows=await pg.many(sql,args);res.json({creators:rows.map(c=>({...c,socials:safeJson(c.socials_json),sampleWorks:(c.sample_works||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}))});
 }catch(e){console.error('Creator list failed:',e.message);res.status(500).json({error:'Could not load creators.'});}
});

router.get('/api/creators/:id',async(req,res)=>{
 try{const c=await creatorData(req.params.id);if(!c)return res.status(404).json({error:'Creator not found.'});c.socials=safeJson(c.socials_json);c.sampleWorks=(c.sample_works||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);delete c.socials_json;delete c.sample_works;res.json({creator:c});}
 catch(e){console.error('Creator profile read failed:',e.message);res.status(500).json({error:'Could not load creator.'});}
});

  app.use(router);
  return router;
};
