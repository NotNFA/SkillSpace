'use strict';

module.exports = function registerHirersRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/hirers/:id',auth,async(req,res)=>{
 try{
  if(req.user.role!=='creator')return res.status(403).json({error:'Creator account required.'});
  const allowed=await pg.one('SELECT id FROM hiring_requests WHERE creator_user_id=$1 AND client_user_id=$2 LIMIT 1',[req.user.id,req.params.id]) || await pg.one('SELECT id FROM community_messages WHERE creator_user_id=$1 AND client_user_id=$2 LIMIT 1',[req.user.id,req.params.id]);
  if(!allowed)return res.status(403).json({error:'You can only view the profile of a client who contacted you.'});const client=await clientData(req.params.id);if(!client)return res.status(404).json({error:'Client not found.'});res.json({client});
 }catch(e){console.error('Hirer profile read failed:',e.message);res.status(500).json({error:'Could not load client profile.'});}
});

  app.use(router);
  return router;
};
