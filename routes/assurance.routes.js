'use strict';

module.exports = function registerAssuranceRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.post('/api/assurance/projects',auth,async(req,res)=>{
 try{
  if(req.user.role!=='client')return res.status(403).json({error:'Only clients can create a project blueprint.'});
  const {creatorId,title,description='',objective='',additionalInstructions='',tools=[],deadline=null,budget=0,requirements=[],milestones=[]}=req.body||{};
  const creator=await pg.one("SELECT id FROM users WHERE id=$1 AND role='creator'",[Number(creatorId)]);
  if(!creator)return res.status(404).json({error:'Creator not found.'});
  if(!Array.isArray(requirements)||requirements.length>40||!Array.isArray(milestones)||milestones.length>20||!String(title||'').trim())return res.status(400).json({error:'Enter a project title. You can add up to 40 requirements and 20 milestones.'});
  if(!validAssuranceDate(deadline)||milestones.some(m=>!validAssuranceDate(m?.deadline)))return res.status(400).json({error:'Project and milestone deadlines must use YYYY-MM-DD.'});
  const id=await pg.transaction(async tx=>{
    const hiring=await tx.one('SELECT id FROM hiring_requests WHERE client_user_id=$1 AND creator_user_id=$2 ORDER BY id DESC LIMIT 1',[req.user.id,creator.id]);
    const inserted=await tx.one("INSERT INTO assurance_projects(client_id,creator_id,hiring_request_id,title,description,budget,objective,additional_instructions,tools_json,deadline,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'awaiting_creator_agreement') RETURNING id",[req.user.id,creator.id,hiring?.id||null,String(title).trim().slice(0,120),String(description).slice(0,5000),assuranceAmount(budget),String(objective).slice(0,2000),String(additionalInstructions).slice(0,3000),JSON.stringify(cleanAssuranceStrings(tools,30,100)),deadline||null]);
    const projectId=Number(inserted.id),allowedRequirementIds=new Set();
    for(const r of requirements){
      if(!String(r?.requirement||'').trim())continue;
      const ri=await tx.one('INSERT INTO project_requirements(project_id,requirement,mandatory,check_type,category,requirement_type,validation_method,acceptance_criteria,expected_paths) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[projectId,String(r.requirement).trim().slice(0,500),r.mandatory===false?0:1,['ai','file','manual'].includes(r.checkType)?r.checkType:'ai',['UI/UX','Functionality','Performance','Design','Documentation','Technical requirements','Other'].includes(r.category)?r.category:'Other',['FUNCTIONAL','NON_FUNCTIONAL'].includes(String(r.requirementType||'').toUpperCase())?String(r.requirementType).toUpperCase():'FUNCTIONAL',String(r.validationMethod||r.checkType||'ai').slice(0,80),String(r.acceptanceCriteria||'').slice(0,1000),String(r.expectedPaths||'').slice(0,500)]);
      allowedRequirementIds.add(Number(ri.id));
    }
    let validMilestones=milestones.filter(m=>String(m?.title||'').trim());
    if(!validMilestones.length)validMilestones=[{title:'Project delivery',description:'Complete the agreed project deliverables.',amount:0,deliverables:[],acceptanceCriteria:'Client and creator will confirm the completed deliverables.'}];
    for(const m of validMilestones){
      const ids=Array.isArray(m.requirementIds)?m.requirementIds.map(Number).filter(x=>allowedRequirementIds.has(x)).slice(0,40):[];
      await tx.query('INSERT INTO project_milestones(project_id,title,description,amount,status,deadline,deliverables_json,acceptance_criteria,requirement_ids_json) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[projectId,String(m.title).trim().slice(0,120),String(m.description||'').slice(0,1000),assuranceAmount(m.amount),'NOT_STARTED',m.deadline||null,JSON.stringify(cleanAssuranceStrings(m.deliverables,30,200)),String(m.acceptanceCriteria||'').slice(0,1000),JSON.stringify(ids)]);
    }
    await saveBlueprintRevisionPg(tx,projectId,req.user.id,'Initial blueprint');
    return projectId;
  });
  try{await recordAssuranceNotificationPg(creator.id,'assurance_blueprint',`New project blueprint: ${String(title).trim()}`,id);}catch(notificationError){console.error('Blueprint notification could not be saved:',notificationError.message)}
  emitUser(creator.id,'assurance:project-created',{projectId:id,title:String(title).trim()});emitUser(creator.id,'notification:new',{type:'assurance_blueprint',projectId:id});
  res.status(201).json({project:await projectDetailsPg(id)});
 }catch(e){console.error('Create assurance project:',e.message);res.status(500).json({error:'Could not create project blueprint.'});}
});

router.get('/api/assurance/projects',auth,async(req,res)=>{
 try{
  const rows=await pg.many('SELECT id FROM assurance_projects WHERE client_id=$1 OR creator_id=$1 ORDER BY id DESC',[req.user.id]);
  const projects=await Promise.all(rows.map(async row=>{
    const project=await projectDetailsPg(row.id);
    if(project&&req.user.role==='client')project.payments=await Promise.all(project.payments.map(async pay=>({...pay,paymentMethod:await pg.one('SELECT upi_id,account_holder,account_number,ifsc,preferred_method FROM creator_payment_methods WHERE creator_id=$1',[project.creator_id])})));
    return project;
  }));
  res.json({projects});
 }catch(e){console.error('Assurance project list failed:',e.message);res.status(500).json({error:'Could not load projects.'});}
});

router.get('/api/assurance/projects/:id',auth,async(req,res)=>{
 try{const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p)return res.status(404).json({error:'Project not found.'});res.json({project:await projectDetailsPg(p.id)});}
 catch(e){console.error('Assurance project read failed:',e.message);res.status(500).json({error:'Could not load project.'});}
});

router.patch('/api/assurance/projects/:id',auth,async(req,res)=>{
 try{
  const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p||p.client_id!==req.user.id)return res.status(404).json({error:'Project not found.'});
  if(p.status!=='awaiting_creator_agreement')return res.status(409).json({error:'An agreed blueprint is immutable. Create a scope-change request instead.'});
  const body=req.body||{};if(!validAssuranceDate(body.deadline??p.deadline)||(Array.isArray(body.milestones)&&body.milestones.some(m=>!validAssuranceDate(m?.deadline))))return res.status(400).json({error:'Project and milestone deadlines must use YYYY-MM-DD.'});
  if(await pg.one('SELECT 1 FROM project_submissions WHERE project_id=$1 LIMIT 1',[p.id]))return res.status(409).json({error:'Blueprint cannot be edited after submissions exist.'});
  const version=await pg.transaction(async tx=>{
    await tx.query('UPDATE assurance_projects SET title=$1,description=$2,objective=$3,additional_instructions=$4,tools_json=$5,deadline=$6,budget=$7,updated_at=CURRENT_TIMESTAMP WHERE id=$8',[String(body.title??p.title).trim().slice(0,120),String(body.description??p.description).slice(0,5000),String(body.objective??p.objective).slice(0,2000),String(body.additionalInstructions??p.additional_instructions??'').slice(0,3000),JSON.stringify(Array.isArray(body.tools)?cleanAssuranceStrings(body.tools,30,100):cleanAssuranceStrings(safeJson(p.tools_json),30,100)),body.deadline??p.deadline,assuranceAmount(body.budget??p.budget),p.id]);
    let allowedRequirementIds=new Set((await tx.many('SELECT id FROM project_requirements WHERE project_id=$1',[p.id])).map(r=>Number(r.id)));
    if(Array.isArray(body.requirements)){
      if(body.requirements.length>40)throw new Error('You can add up to 40 requirements.');
      await tx.query('DELETE FROM project_requirements WHERE project_id=$1',[p.id]);allowedRequirementIds=new Set();
      for(const r of body.requirements){if(!String(r?.requirement||'').trim())continue;const ri=await tx.one('INSERT INTO project_requirements(project_id,requirement,mandatory,check_type,category,requirement_type,validation_method,acceptance_criteria,expected_paths) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[p.id,String(r.requirement).trim().slice(0,500),r.mandatory===false?0:1,['ai','file','manual'].includes(r.checkType)?r.checkType:'ai',['UI/UX','Functionality','Performance','Design','Documentation','Technical requirements','Other'].includes(r.category)?r.category:'Other',['FUNCTIONAL','NON_FUNCTIONAL'].includes(String(r.requirementType||'').toUpperCase())?String(r.requirementType).toUpperCase():'FUNCTIONAL',String(r.validationMethod||r.checkType||'ai').slice(0,80),String(r.acceptanceCriteria||'').slice(0,1000),String(r.expectedPaths||'').slice(0,500)]);allowedRequirementIds.add(Number(ri.id));}
      if(!Array.isArray(body.milestones))await tx.query("UPDATE project_milestones SET requirement_ids_json='[]' WHERE project_id=$1",[p.id]);
    }
    if(Array.isArray(body.milestones)){
      if(body.milestones.length>20)throw new Error('You can add up to 20 milestones.');
      await tx.query('DELETE FROM project_milestones WHERE project_id=$1',[p.id]);
      let valid=body.milestones.filter(m=>String(m?.title||'').trim());
      if(!valid.length)valid=[{title:'Project delivery',description:'Complete the agreed project deliverables.',amount:0,acceptanceCriteria:'Client and creator will confirm the completed deliverables.'}];
      for(const m of valid){const ids=Array.isArray(m.requirementIds)?m.requirementIds.map(Number).filter(x=>allowedRequirementIds.has(x)).slice(0,40):[];await tx.query('INSERT INTO project_milestones(project_id,title,description,amount,status,deadline,deliverables_json,acceptance_criteria,requirement_ids_json) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[p.id,String(m.title).trim().slice(0,120),String(m.description||'').slice(0,1000),assuranceAmount(m.amount),'NOT_STARTED',m.deadline||null,JSON.stringify(cleanAssuranceStrings(m.deliverables,30,200)),String(m.acceptanceCriteria||'').slice(0,1000),JSON.stringify(ids)]);}
    }
    return saveBlueprintRevisionPg(tx,p.id,req.user.id,'Draft blueprint update');
  });
  try{await recordAssuranceNotificationPg(p.creator_id,'assurance_blueprint',`The client updated blueprint version ${version}.`,p.id);}catch(notificationError){console.error('Blueprint update notification could not be saved:',notificationError.message)}
  emitUser(p.creator_id,'assurance:blueprint-updated',{projectId:p.id});emitUser(p.creator_id,'notification:new',{type:'assurance_blueprint',projectId:p.id});
  res.json({project:await projectDetailsPg(p.id)});
 }catch(e){console.error('Blueprint update failed:',e.message);res.status(e.message?.includes('up to')?400:500).json({error:e.message||'Could not update blueprint.'});}
});

router.post('/api/assurance/projects/:id/agree',auth,async(req,res)=>{
 try{
  const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p)return res.status(404).json({error:'Project not found.'});
  if(req.user.role!=='creator'||req.user.id!==p.creator_id)return res.status(403).json({error:'Only the assigned creator can agree to this blueprint.'});
  if(p.status==='active')return res.json({project:await projectDetailsPg(p.id),message:'Blueprint already agreed.'});
  await pg.transaction(async tx=>{
    await tx.query("UPDATE assurance_projects SET status='active',agreed_by=$1,agreed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$2",[req.user.id,p.id]);
    await tx.query("UPDATE project_milestones SET status='IN_PROGRESS',updated_at=CURRENT_TIMESTAMP WHERE id=(SELECT id FROM project_milestones WHERE project_id=$1 ORDER BY id LIMIT 1) AND status='NOT_STARTED'",[p.id]);
    await saveBlueprintRevisionPg(tx,p.id,req.user.id,'Creator agreement');
  });
  try{await recordAssuranceNotificationPg(p.client_id,'assurance_blueprint_agreed',`Creator ${p.creator_id} agreed to the project blueprint.`,p.id);}catch(notificationError){console.error('Blueprint agreement notification could not be saved:',notificationError.message)}
  emitUser(p.client_id,'assurance:blueprint-agreed',{projectId:p.id});emitUser(p.client_id,'notification:new',{type:'assurance_blueprint_agreed',projectId:p.id});
  res.json({project:await projectDetailsPg(p.id),message:'Blueprint agreed. Milestone work can begin.'});
 }catch(e){console.error('Blueprint agreement failed:',e.message);res.status(500).json({error:'Could not agree to project blueprint.'});}
});

router.post('/api/assurance/projects/:id/submissions',auth,assuranceUpload.single('projectZip'),async(req,res)=>{
 let storedPath=null;let cloudAssetId=null;let submissionPersisted=false;
 try{
  const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p)return res.status(404).json({error:'Project not found.'});if(req.user.id!==p.creator_id||req.user.role!=='creator')return res.status(403).json({error:'Only the assigned creator can submit project files.'});
  if(!['active','agreed'].includes(p.status))return res.status(409).json({error:'The creator must agree to the Project Blueprint before submissions.'});
  if(!req.file)return res.status(400).json({error:'Upload a ZIP file.'});if(!/\.zip$/i.test(req.file.originalname))return res.status(400).json({error:'Only ZIP files are accepted.'});
  const milestone=await pg.one('SELECT * FROM project_milestones WHERE id=$1 AND project_id=$2',[Number(req.body.milestoneId),p.id]);if(!milestone)return res.status(404).json({error:'Milestone not found.'});
  if(['APPROVED','approved'].includes(milestone.status))return res.status(409).json({error:'This milestone is already approved.'});if(!['IN_PROGRESS','in_progress','pending','NEEDS_REVISION'].includes(milestone.status))return res.status(409).json({error:'This milestone is not currently open for a new submission.'});
  const prior=await pg.many('SELECT id,status FROM project_milestones WHERE project_id=$1 AND id<$2 ORDER BY id',[p.id,milestone.id]);if(prior.some(x=>!['APPROVED','approved'].includes(x.status)))return res.status(409).json({error:'Complete the previous milestone before submitting this one.'});
  const files=await inspectZip(req.file.buffer);if(!files.some(f=>!f.isDirectory))return res.status(400).json({error:'The ZIP contains no files.'});
  const safeName=`project-${p.id}-milestone-${milestone.id}-${Date.now()}-${require('crypto').randomBytes(4).toString('hex')}.zip`;
  let storedLocation;
  if(cloudinaryStorage.isConfigured()){
    const cloudAsset=await cloudinaryStorage.uploadZip(req.file.buffer,`skillspace/project-submissions/${safeName}`);
    cloudAssetId=cloudAsset.assetId;
    storedLocation=`cloudinary:${cloudAsset.assetId}`;
  } else {
    if(IS_PRODUCTION)throw new Error('Cloudinary is required for ZIP submissions in production. Configure all three CLOUDINARY_* environment variables.');
    fs.mkdirSync(ASSURANCE_UPLOAD_DIR,{recursive:true,mode:0o700});
    storedPath=path.join(ASSURANCE_UPLOAD_DIR,safeName);
    fs.writeFileSync(storedPath,req.file.buffer,{flag:'wx',mode:0o600});
    storedLocation=safeName;
  }
  const allProjectRequirements=await pg.many('SELECT * FROM project_requirements WHERE project_id=$1',[p.id]);const linkedRequirementIds=safeJson(milestone.requirement_ids_json);const submissionRequirements=Array.isArray(linkedRequirementIds)&&linkedRequirementIds.length?allProjectRequirements.filter(r=>linkedRequirementIds.includes(Number(r.id))):allProjectRequirements;
  const pending={status:'needs_review',confidence:'unknown',reviewState:'queued',message:'ZIP saved successfully. Review is queued.',summary:'Submission received; verification is pending.',checks:deterministicChecks(submissionRequirements,files),files:files.length};
  const submissionId=await pg.transaction(async tx=>{
    const inserted=await tx.one("INSERT INTO project_submissions(project_id,milestone_id,creator_id,zip_name,zip_path,validation_status,validation_json,ai_attempts,last_ai_attempt_at,updated_at) VALUES($1,$2,$3,$4,$5,'needs_review',$6,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",[p.id,milestone.id,req.user.id,safeZipName(req.file.originalname),storedLocation,JSON.stringify(pending)]);
    await tx.query("UPDATE project_milestones SET status='PENDING_AI_REVIEW',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[milestone.id]);return Number(inserted.id);
  });
  submissionPersisted=true;
  try{await recordAssuranceNotificationPg(p.client_id,'assurance_submission',`New milestone submission received for ${milestone.title}. AI verification is pending.`,p.id,submissionId);}catch(notificationError){console.error('Assurance notification could not be saved:',notificationError.message)}
  const payload={projectId:p.id,submissionId,milestoneId:milestone.id,status:'needs_review'};emitUser(p.client_id,'assurance:submission-created',payload);emitUser(p.client_id,'notification:new',{type:'assurance_submission',...payload});emitUser(p.creator_id,'assurance:submission-created',payload);
  res.status(201).json({submission:{id:submissionId,milestone_id:milestone.id,zip_name:safeZipName(req.file.originalname),validation_status:'needs_review',validation:pending},canSubmitToClient:true,verification:'pending'});queueSubmissionValidation(submissionId);
 }catch(e){if(storedPath&&!submissionPersisted){try{fs.unlinkSync(storedPath)}catch{}}if(cloudAssetId&&!submissionPersisted){try{await cloudinaryStorage.destroyAsset(cloudAssetId)}catch(cleanupError){console.error('Cloudinary cleanup failed:',cleanupError.message)}}console.error('Assurance ZIP upload:',e.message);res.status(400).json({error:e.message||'Could not save this ZIP submission.'});}
});

router.get('/api/assurance/submissions/:submissionId',auth,async(req,res)=>{
 try{const s=await pg.one('SELECT s.*,p.client_id,p.creator_id FROM project_submissions s JOIN assurance_projects p ON p.id=s.project_id WHERE s.id=$1',[Number(req.params.submissionId)]);if(!s)return res.status(404).json({error:'Submission not found.'});if(req.user.id!==s.client_id&&req.user.id!==s.creator_id)return res.status(403).json({error:'You cannot access this submission.'});res.json({submission:{id:s.id,project_id:s.project_id,milestone_id:s.milestone_id,zip_name:s.zip_name,validation_status:s.validation_status,validation:safeJson(s.validation_json),ai_attempts:s.ai_attempts,created_at:s.created_at}});}
 catch(e){console.error('Submission status read failed:',e.message);res.status(500).json({error:'Could not load submission.'});}
});

router.get('/api/assurance/submissions/:submissionId/download',auth,async(req,res)=>{
 try{
  const s=await pg.one('SELECT s.*,p.client_id,p.creator_id FROM project_submissions s JOIN assurance_projects p ON p.id=s.project_id WHERE s.id=$1',[Number(req.params.submissionId)]);
  if(!s)return res.status(404).json({error:'Submission not found.'});
  if(req.user.id!==s.client_id&&req.user.id!==s.creator_id)return res.status(403).json({error:'You cannot download this submission.'});
  if(String(s.zip_path||'').startsWith('cloudinary:')){
   const buffer=await cloudinaryStorage.downloadAsset(s.zip_path.slice('cloudinary:'.length));
   res.setHeader('Content-Type','application/zip');
   res.setHeader('Content-Length',buffer.length);
   res.setHeader('Content-Disposition',`attachment; filename=\"${safeZipName(s.zip_name)}\"`);
   return res.send(buffer);
  }
  const base=path.resolve(ASSURANCE_UPLOAD_DIR),file=path.resolve(base,s.zip_path);
  if(!file.startsWith(base+path.sep)||!fs.existsSync(file))return res.status(404).json({error:'Stored ZIP file is unavailable.'});
  res.download(file,safeZipName(s.zip_name));
 }catch(e){console.error('Submission download failed:',e.message);res.status(500).json({error:'Could not download submission.'});}
});

router.post('/api/assurance/submissions/:submissionId/retry-validation',auth,async(req,res)=>{
 try{
  const s=await pg.one('SELECT s.*,p.client_id,p.creator_id,p.title,p.description,p.objective,p.tools_json,m.title AS milestone_title,m.description AS milestone_description,m.deliverables_json,m.acceptance_criteria,m.requirement_ids_json FROM project_submissions s JOIN assurance_projects p ON p.id=s.project_id JOIN project_milestones m ON m.id=s.milestone_id WHERE s.id=$1',[Number(req.params.submissionId)]);
  if(!s)return res.status(404).json({error:'Submission not found.'});if(req.user.id!==s.client_id&&req.user.id!==s.creator_id)return res.status(403).json({error:'You cannot retry this submission.'});
  if(Number(s.ai_attempts)>=MAX_AI_RETRIES)return res.status(429).json({error:'Maximum automated review attempts reached. Ask the other party for a manual review.'});
  const last=s.last_ai_attempt_at?new Date(s.last_ai_attempt_at).getTime():0;if(last&&Date.now()-last<AI_RETRY_COOLDOWN_MS)return res.status(429).json({error:'Please wait before retrying automated review.'});
  const pending={status:'needs_review',confidence:'unknown',reviewState:'queued',message:'Review retry queued.',summary:'The saved ZIP will be checked again.'};
  const reservation=await pg.query("UPDATE project_submissions SET validation_status='needs_review',ai_attempts=ai_attempts+1,last_ai_attempt_at=CURRENT_TIMESTAMP,validation_json=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND ai_attempts=$3",[JSON.stringify(pending),s.id,s.ai_attempts]);
  if(!reservation.rowCount)return res.status(409).json({error:'A validation retry was already queued. Refresh the project.'});
  res.json({message:'Validation retry queued.',validation:pending});queueSubmissionValidation(s.id);
 }catch(e){console.error('Validation retry failed:',e.message);res.status(500).json({error:'Could not retry validation.'});}
});

router.patch('/api/assurance/projects/:id/milestones/:milestoneId/approve',auth,async(req,res)=>{
 try{
  const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p||p.client_id!==req.user.id)return res.status(404).json({error:'Project not found.'});
  const m=await pg.one('SELECT * FROM project_milestones WHERE id=$1 AND project_id=$2',[Number(req.params.milestoneId),p.id]);if(!m)return res.status(404).json({error:'Milestone not found.'});
  if(['APPROVED','approved'].includes(m.status))return res.status(409).json({error:'Milestone is already approved.'});if(m.status==='NEEDS_REVISION')return res.status(409).json({error:'A revision was requested. Wait for a new submission before approving.'});
  const sub=await pg.one('SELECT * FROM project_submissions WHERE milestone_id=$1 ORDER BY id DESC LIMIT 1',[m.id]);if(!sub||sub.validation_status!=='pass')return res.status(409).json({error:'The latest submission must have a passing AI validation. Pending or failed verification cannot be approved.'});
  const payAmount=Math.max(0,Math.round(Number(m.amount||0)*100));
  const updatedMilestone=await pg.transaction(async tx=>{
    const updated=await tx.query("UPDATE project_milestones SET status='APPROVED',approved_by=$1,approved_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND status NOT IN ('APPROVED','approved')",[req.user.id,m.id]);if(!updated.rowCount)throw new Error('Milestone status changed. Refresh and try again.');
    if(payAmount>0)await tx.query("INSERT INTO milestone_payments(project_id,milestone_id,client_id,creator_id,amount_paise,status) VALUES($1,$2,$3,$4,$5,'AWAITING_PAYMENT') ON CONFLICT(project_id,milestone_id) DO NOTHING",[p.id,m.id,p.client_id,p.creator_id,payAmount]);
    const next=await tx.one("SELECT id FROM project_milestones WHERE project_id=$1 AND id>$2 AND status='NOT_STARTED' ORDER BY id LIMIT 1",[p.id,m.id]);if(next)await tx.query("UPDATE project_milestones SET status='IN_PROGRESS',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[next.id]);
    return tx.one('SELECT * FROM project_milestones WHERE id=$1',[m.id]);
  });
  if(payAmount>0){await recordAssuranceNotificationPg(p.creator_id,'payment_awaiting',`Milestone approved; direct payment of ₹${(payAmount/100).toLocaleString('en-IN')} is awaiting.`,p.id,sub.id);emitUser(p.creator_id,'notification:new',{type:'payment_awaiting',projectId:p.id,milestoneId:m.id});}
  await recordAssuranceNotificationPg(p.creator_id,'assurance_approved',`Milestone approved: ${m.title}`,p.id,sub.id);
  emitUser(p.creator_id,'assurance:milestone-approved',{projectId:p.id,milestoneId:m.id,approvedBy:req.user.id});emitUser(p.creator_id,'notification:new',{type:'assurance_approved',projectId:p.id});
  res.json({message:'Milestone approved. Direct payment tracking is available; SkillSpace does not collect or transfer funds.',milestone:updatedMilestone});
 }catch(e){console.error('Milestone approval failed:',e.message);res.status(e.message?.includes('status changed')?409:500).json({error:e.message?.includes('status changed')?e.message:'Could not approve milestone.'});}
});

router.post('/api/assurance/submissions/:submissionId/request-revision',auth,async(req,res)=>{
 try{
  const s=await pg.one('SELECT s.*,p.client_id,p.creator_id FROM project_submissions s JOIN assurance_projects p ON p.id=s.project_id WHERE s.id=$1',[Number(req.params.submissionId)]);
  if(!s)return res.status(404).json({error:'Submission not found.'});if(req.user.id!==s.client_id||req.user.role!=='client')return res.status(403).json({error:'Only the project client can request revisions.'});
  const latest=await pg.one('SELECT id FROM project_submissions WHERE milestone_id=$1 ORDER BY id DESC LIMIT 1',[s.milestone_id]);const milestone=await pg.one('SELECT status FROM project_milestones WHERE id=$1',[s.milestone_id]);
  if(!latest||Number(latest.id)!==Number(s.id)||!milestone||['APPROVED','approved'].includes(milestone.status)||!['pass','fail'].includes(s.validation_status))return res.status(409).json({error:'Only a completed latest submission for an unapproved milestone can be sent for revision.'});
  const reason=String(req.body?.reason||'').trim().slice(0,2000);if(!reason)return res.status(400).json({error:'Provide a revision reason.'});
  await pg.transaction(async tx=>{await tx.query("UPDATE project_milestones SET status='NEEDS_REVISION',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[s.milestone_id]);await tx.query('INSERT INTO project_reviews(submission_id,reviewer_id,action,reason) VALUES($1,$2,$3,$4)',[s.id,req.user.id,'revision',reason]);});
  await recordAssuranceNotificationPg(s.creator_id,'assurance_revision',`Client requested a revision: ${reason}`,s.project_id,s.id);emitUser(s.creator_id,'assurance:revision-requested',{submissionId:s.id,projectId:s.project_id,reason});emitUser(s.creator_id,'notification:new',{type:'assurance_revision',submissionId:s.id,projectId:s.project_id});
  res.json({message:'Revision request sent.'});
 }catch(e){console.error('Revision request failed:',e.message);res.status(500).json({error:'Could not request revision.'});}
});

router.post('/api/assurance/projects/:id/scope-check',auth,async(req,res)=>{
 try{
  const p=await projectForUserPg(Number(req.params.id),req.user.id);if(!p)return res.status(404).json({error:'Project not found.'});if(!['active','agreed'].includes(p.status))return res.status(409).json({error:'Scope checks are available after the creator agrees to the blueprint.'});
  const requestedChange=String(req.body?.requestedChange||'').trim();if(!requestedChange||requestedChange.length>2000)return res.status(400).json({error:'Enter a change request (maximum 2,000 characters).'});
  const requirements=await pg.many('SELECT requirement,category,requirement_type,mandatory,acceptance_criteria FROM project_requirements WHERE project_id=$1',[p.id]);
  let result={classification:'NEEDS_REVIEW',reason:'AI scope comparison is not configured; both parties should review this request.',relatedRequirement:null,suggestedAction:'Discuss the request with the other party; do not change the agreed blueprint automatically.'};
  if(process.env.GEMINI_API_KEY){try{const v=await callGeminiInteractionsJson({blueprint:{title:p.title,description:p.description,objective:p.objective,additionalInstructions:p.additional_instructions,requirements},requestedChange,instructions:'Classify only against the agreed blueprint. Do not make pricing decisions or modify the blueprint.'},{type:'object',properties:{classification:{type:'string',enum:['WITHIN_SCOPE','ADDITIONAL_SCOPE','NEEDS_REVIEW']},reason:{type:'string'},related_requirement:{type:['string','null']},suggested_action:{type:'string'}},required:['classification','reason','related_requirement','suggested_action']});result={classification:['WITHIN_SCOPE','ADDITIONAL_SCOPE','NEEDS_REVIEW'].includes(String(v.classification||'').toUpperCase())?String(v.classification).toUpperCase():'NEEDS_REVIEW',reason:String(v.reason||''),relatedRequirement:v.related_requirement&&requirements.some(r=>r.requirement.toLowerCase()===String(v.related_requirement).trim().toLowerCase())?String(v.related_requirement):null,suggestedAction:String(v.suggested_action||'Discuss and agree explicitly before changing scope.')};}catch(e){result={...result,reason:'AI comparison failed: '+e.message};}}
  const info=await pg.one('INSERT INTO project_scope_checks(project_id,requested_change,result_json,created_by) VALUES($1,$2,$3,$4) RETURNING id',[p.id,requestedChange,JSON.stringify(result),req.user.id]);
  emitUser(p.client_id,'assurance:scope-checked',{projectId:p.id,checkId:info.id});emitUser(p.creator_id,'assurance:scope-checked',{projectId:p.id,checkId:info.id});res.json({scopeCheck:{id:info.id,requestedChange,...result}});
 }catch(e){console.error('Scope check failed:',e.message);res.status(500).json({error:'Could not check scope change.'});}
});

router.get('/api/assurance/reputation/:creatorId',auth,async(req,res)=>{
 try{
  const creatorId=Number(req.params.creatorId);const creator=await pg.one("SELECT u.id,u.name FROM users u WHERE u.id=$1 AND u.role='creator'",[creatorId]);if(!creator)return res.status(404).json({error:'Creator not found.'});
  const [completedRow,approvedRow,submissionRow,deliveryRow,feedback,requirementTotals]=await Promise.all([
    pg.one("SELECT COUNT(*) AS n FROM (SELECT p.id FROM assurance_projects p JOIN project_milestones m ON m.project_id=p.id WHERE p.creator_id=$1 GROUP BY p.id HAVING COUNT(*) FILTER (WHERE m.status IN ('APPROVED','approved'))=COUNT(m.id)) completed",[creatorId]),
    pg.one("SELECT COUNT(*) AS n FROM project_milestones m JOIN assurance_projects p ON p.id=m.project_id WHERE p.creator_id=$1 AND m.status IN ('APPROVED','approved')",[creatorId]),
    pg.one("SELECT COUNT(DISTINCT s.milestone_id) AS submitted,COUNT(*) FILTER (WHERE s.validation_status IN ('pass','PASS')) AS passed FROM project_submissions s WHERE s.creator_id=$1",[creatorId]),
    pg.one("SELECT COUNT(*) FILTER (WHERE m.deadline IS NOT NULL AND (m.status IN ('APPROVED','approved') OR m.deadline::date<CURRENT_DATE)) AS eligible,COUNT(*) FILTER (WHERE m.deadline IS NOT NULL AND m.status IN ('APPROVED','approved') AND COALESCE(m.approved_at,m.updated_at)::date<=m.deadline::date) AS on_time FROM project_milestones m JOIN assurance_projects p ON p.id=m.project_id WHERE p.creator_id=$1",[creatorId]),
    pg.one('SELECT AVG(rating) AS rating,AVG(quality_rating) AS quality,COUNT(*) AS n FROM project_feedback WHERE creator_id=$1',[creatorId]),
    pg.one("SELECT COUNT(*) FILTER (WHERE COALESCE((check_item.check_json->>'mandatory')::boolean,false)) AS total,COUNT(*) FILTER (WHERE COALESCE((check_item.check_json->>'mandatory')::boolean,false) AND check_item.check_json->>'status'='pass') AS passed FROM project_milestones m JOIN assurance_projects p ON p.id=m.project_id JOIN LATERAL (SELECT (s.validation_json::jsonb)->'checks' AS checks FROM project_submissions s WHERE s.milestone_id=m.id ORDER BY s.id DESC LIMIT 1) latest ON TRUE CROSS JOIN LATERAL jsonb_array_elements(COALESCE(latest.checks,'[]'::jsonb)) AS check_item(check_json) WHERE p.creator_id=$1 AND m.status IN ('APPROVED','approved')",[creatorId])
  ]);
  const completedProjects=Number(completedRow?.n||0),approved=Number(approvedRow?.n||0),submitted=Number(submissionRow?.submitted||0),passed=Number(submissionRow?.passed||0),eligible=Number(deliveryRow?.eligible||0),onTime=Number(deliveryRow?.on_time||0);
  const factors={requirementMatch:Number(requirementTotals?.total)?Math.round(Number(requirementTotals.passed||0)/Number(requirementTotals.total)*100):null,onTimeDelivery:eligible?Math.round(onTime/eligible*100):null,milestoneCompletion:submitted?Math.round(Math.min(100,approved/Math.max(1,submitted)*100)):null,clientSatisfaction:Number(feedback?.n)?Math.round(Number(feedback.rating)/5*100):null,projectQuality:Number(feedback?.n)?Math.round(Number(feedback.quality)/5*100):null};
  const defaultWeights={requirementMatch:30,onTimeDelivery:25,milestoneCompletion:20,clientSatisfaction:15,projectQuality:10};let weights=defaultWeights;
  try{const configured=JSON.parse(process.env.CREATOR_REPUTATION_WEIGHTS||'{}');const candidate={};for(const k of Object.keys(defaultWeights))candidate[k]=Number.isFinite(Number(configured[k]))&&Number(configured[k])>=0?Number(configured[k]):defaultWeights[k];if(Object.values(candidate).some(v=>v>0))weights=candidate;}catch{}
  const available=Object.keys(weights).filter(k=>factors[k]!==null&&weights[k]>0),weightTotal=available.reduce((a,k)=>a+weights[k],0),score=completedProjects>=2&&available.length>=2&&weightTotal>0?Math.round(available.reduce((a,k)=>a+factors[k]*weights[k],0)/weightTotal):null;
  res.json({creator:{...creator,score,factors,weights,completedProjects,approvedMilestones:approved,successfulSubmissions:passed,totalSubmissions:submitted,clientFeedbackCount:Number(feedback?.n||0)},note:score===null?'Not enough verified project history to calculate a reliable reputation score.':'Score uses completed platform records and available verified factors.'});
 }catch(e){console.error('Creator reputation read failed:',e.message);res.status(500).json({error:'Could not calculate creator reputation.'});}
});

router.post('/api/assurance/projects/:id/feedback',auth,async(req,res)=>{
 try {
  const p=await pg.one('SELECT * FROM assurance_projects WHERE id=$1 AND (client_id=$2 OR creator_id=$2)',[Number(req.params.id),req.user.id]);
  if(!p||p.client_id!==req.user.id)return res.status(404).json({error:'Project not found.'});
  const counts=await pg.one("SELECT COUNT(*) FILTER (WHERE status IN ('APPROVED','approved')) AS completed,COUNT(*) AS total FROM project_milestones WHERE project_id=$1",[p.id]);
  if(!Number(counts.total)||Number(counts.completed)!==Number(counts.total))return res.status(409).json({error:'Feedback is available after all milestones are approved.'});
  if(await pg.one('SELECT id FROM project_feedback WHERE project_id=$1',[p.id]))return res.status(409).json({error:'Feedback has already been submitted for this project.'});
  const rating=Number(req.body?.rating),quality=Number(req.body?.qualityRating);
  if(!Number.isInteger(rating)||rating<1||rating>5||!Number.isInteger(quality)||quality<1||quality>5)return res.status(400).json({error:'Ratings must be whole numbers from 1 to 5.'});
  await pg.query('INSERT INTO project_feedback(project_id,client_id,creator_id,rating,quality_rating,comment) VALUES($1,$2,$3,$4,$5,$6)',[p.id,p.client_id,p.creator_id,rating,quality,String(req.body?.comment||'').slice(0,1000)]);
  res.status(201).json({message:'Project feedback saved.'});
 } catch(e){console.error('Project feedback save failed:',e.message);res.status(500).json({error:'Could not save project feedback.'});}
});

  app.use(router);
  return router;
};
