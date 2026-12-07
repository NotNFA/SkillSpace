'use strict';

module.exports = function registerPaymentsRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, sign, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, createZoomMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();

router.get('/api/payments/method',auth,async(req,res)=>{
 try {
  if(req.user.role!=='creator')return res.status(403).json({error:'Creator account required.'});
  const m=await pg.one('SELECT upi_id,account_holder,account_number,ifsc,preferred_method,updated_at FROM creator_payment_methods WHERE creator_id=$1',[req.user.id]);
  res.json({paymentMethod:m||null});
 } catch(e){console.error('Payment method read failed:',e.message);res.status(500).json({error:'Could not load payment details.'});}
});

router.put('/api/payments/method',auth,async(req,res)=>{
 try {
  if(req.user.role!=='creator')return res.status(403).json({error:'Creator account required.'});
  const b=req.body||{},upi=String(b.upiId||'').trim(),holder=String(b.accountHolder||'').trim(),account=String(b.accountNumber||'').replace(/\s/g,''),ifsc=String(b.ifsc||'').trim().toUpperCase(),preferred=['upi','bank'].includes(b.preferredMethod)?b.preferredMethod:'upi';
  if(upi.length>100||holder.length>120||account.length>34||ifsc.length>11)return res.status(400).json({error:'Payment details are too long.'});
  if(preferred==='upi'&&!/^[\w.\-]{2,256}@[\w]{2,64}$/.test(upi))return res.status(400).json({error:'Enter a valid UPI ID.'});
  if(preferred==='bank'&&(!holder||!/^[0-9]{8,34}$/.test(account)||! /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)))return res.status(400).json({error:'For bank transfer, enter account holder, valid account number and IFSC.'});
  await pg.query(`INSERT INTO creator_payment_methods(creator_id,upi_id,account_holder,account_number,ifsc,preferred_method,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)
    ON CONFLICT(creator_id) DO UPDATE SET upi_id=EXCLUDED.upi_id,account_holder=EXCLUDED.account_holder,account_number=EXCLUDED.account_number,ifsc=EXCLUDED.ifsc,preferred_method=EXCLUDED.preferred_method,updated_at=CURRENT_TIMESTAMP`,[req.user.id,upi,holder,account,ifsc,preferred]);
  res.json({message:'Private payment details saved.'});
 } catch(e){console.error('Payment method save failed:',e.message);res.status(500).json({error:'Could not save payment details.'});}
});

router.get('/api/payments',auth,async(req,res)=>{
 try {
  const rows=await pg.many(`SELECT mp.*,p.title AS project_title,m.title AS milestone_title,c.name AS client_name,r.name AS creator_name
    FROM milestone_payments mp JOIN assurance_projects p ON p.id=mp.project_id JOIN project_milestones m ON m.id=mp.milestone_id
    JOIN users c ON c.id=mp.client_id JOIN users r ON r.id=mp.creator_id
    WHERE mp.client_id=$1 OR mp.creator_id=$1 ORDER BY mp.id DESC`,[req.user.id]);
  const payments=await Promise.all(rows.map(async x=>{
    const isClient=req.user.id===x.client_id;
    const method=isClient?await pg.one('SELECT upi_id,account_holder,account_number,ifsc,preferred_method FROM creator_payment_methods WHERE creator_id=$1',[x.creator_id]):null;
    return {...x,paymentMethod:method,amount:Number(x.amount_paise)/100,role:isClient?'client':'creator'};
  }));
  res.json({payments});
 } catch(e){console.error('Payment history read failed:',e.message);res.status(500).json({error:'Could not load payment history.'});}
});

router.post('/api/payments/:id/proof',auth,async(req,res)=>{
 try {
  const p=await pg.one('SELECT * FROM milestone_payments WHERE id=$1',[Number(req.params.id)]);
  if(!p)return res.status(404).json({error:'Payment record not found.'});
  if(req.user.id!==p.client_id||req.user.role!=='client')return res.status(403).json({error:'Only the project client can submit payment proof.'});
  if(!['AWAITING_PAYMENT','DISPUTED'].includes(p.status))return res.status(409).json({error:'This payment is not awaiting proof.'});
  if(!await pg.one('SELECT 1 FROM creator_payment_methods WHERE creator_id=$1',[p.creator_id]))return res.status(409).json({error:'Creator has not added payment details yet.'});
  const method=String(req.body?.method||'').toLowerCase(),utr=String(req.body?.utr||'').trim(),paidAt=String(req.body?.paidAt||'').trim(),note=String(req.body?.note||'').trim().slice(0,500);
  if(!['upi','bank'].includes(method)||utr.length<6||utr.length>100||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(paidAt))return res.status(400).json({error:'Enter payment method, valid UTR/reference (6–100 characters) and payment date.'});
  const updated=await pg.query("UPDATE milestone_payments SET status='PROOF_SUBMITTED',payment_method=$1,utr=$2,paid_at=$3,client_note=$4,client_confirmed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$5 AND status IN ('AWAITING_PAYMENT','DISPUTED')",[method,utr,paidAt,note,p.id]);
  if(!updated.rowCount)return res.status(409).json({error:'Payment status changed. Refresh and try again.'});
  await recordAssuranceNotificationPg(p.creator_id,'payment_proof',`Client submitted direct payment proof for milestone #${p.milestone_id}. Please confirm funds received in your account.`,p.project_id);
  emitUser(p.creator_id,'notification:new',{type:'payment_proof',paymentId:p.id,projectId:p.project_id});
  res.json({message:'Payment proof submitted. The creator must confirm actual receipt.'});
 } catch(e){console.error('Payment proof submission failed:',e.message);res.status(500).json({error:'Could not submit payment proof.'});}
});

router.post('/api/payments/:id/confirm',auth,async(req,res)=>{
 try {
  const p=await pg.one('SELECT * FROM milestone_payments WHERE id=$1',[Number(req.params.id)]);
  if(!p)return res.status(404).json({error:'Payment record not found.'});
  if(req.user.id!==p.creator_id||req.user.role!=='creator')return res.status(403).json({error:'Only the assigned creator can confirm receipt.'});
  if(!['PROOF_SUBMITTED','DISPUTED'].includes(p.status)||!p.utr)return res.status(409).json({error:'No submitted payment proof is awaiting confirmation.'});
  if(req.body?.received!==true)return res.status(400).json({error:'Explicit receipt confirmation is required.'});
  await pg.transaction(async tx=>{
    const updated=await tx.query("UPDATE milestone_payments SET status='CREATOR_CONFIRMED',creator_confirmed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND status IN ('PROOF_SUBMITTED','DISPUTED')",[p.id]);
    if(!updated.rowCount)throw new Error('Payment status changed before confirmation.');
    await tx.query('INSERT INTO payment_documents(payment_id,document_type,document_number,issued_to) VALUES($1,$2,$3,$4) ON CONFLICT(payment_id,document_type,issued_to) DO NOTHING',[p.id,'client_payment_acknowledgement',`CH-PAY-${p.id}-C`,p.client_id]);
    await tx.query('INSERT INTO payment_documents(payment_id,document_type,document_number,issued_to) VALUES($1,$2,$3,$4) ON CONFLICT(payment_id,document_type,issued_to) DO NOTHING',[p.id,'creator_receipt',`CH-PAY-${p.id}-R`,p.creator_id]);
  });
  await recordAssuranceNotificationPg(p.client_id,'payment_confirmed',`Creator confirmed receipt of payment for milestone #${p.milestone_id}.`,p.project_id);
  emitUser(p.client_id,'notification:new',{type:'payment_confirmed',paymentId:p.id});
  res.json({message:'Payment marked as confirmed by the creator.'});
 } catch(e){console.error('Payment confirmation failed:',e.message);res.status(e.message?.includes('status changed')?409:500).json({error:e.message?.includes('status changed')?e.message:'Could not confirm payment.'});}
});

router.post('/api/payments/:id/dispute',auth,async(req,res)=>{
 try {
  const p=await pg.one('SELECT * FROM milestone_payments WHERE id=$1',[Number(req.params.id)]);
  if(!p)return res.status(404).json({error:'Payment record not found.'});
  if(req.user.id!==p.client_id&&req.user.id!==p.creator_id)return res.status(403).json({error:'You are not part of this payment.'});
  if(!['AWAITING_PAYMENT','PROOF_SUBMITTED'].includes(p.status))return res.status(409).json({error:'This payment cannot be disputed in its current state.'});
  const reason=String(req.body?.reason||'').trim().slice(0,1000);if(!reason)return res.status(400).json({error:'Provide a dispute reason.'});
  const updated=await pg.query("UPDATE milestone_payments SET status='DISPUTED',client_note=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND status IN ('AWAITING_PAYMENT','PROOF_SUBMITTED')",[reason,p.id]);
  if(!updated.rowCount)return res.status(409).json({error:'Payment status changed. Refresh and try again.'});
  await Promise.all([recordAssuranceNotificationPg(p.client_id,'payment_disputed',`Payment dispute: ${reason}`,p.project_id),recordAssuranceNotificationPg(p.creator_id,'payment_disputed',`Payment dispute: ${reason}`,p.project_id)]);
  res.json({message:'Payment marked as disputed. Resolve it directly with the other party.'});
 } catch(e){console.error('Payment dispute failed:',e.message);res.status(500).json({error:'Could not update payment dispute.'});}
});

router.get('/api/payments/:id/document',auth,async(req,res)=>{
 try {
  const p=await pg.one(`SELECT mp.*,pr.title AS project_title,m.title AS milestone_title,c.name AS client_name,r.name AS creator_name
    FROM milestone_payments mp JOIN assurance_projects pr ON pr.id=mp.project_id JOIN project_milestones m ON m.id=mp.milestone_id
    JOIN users c ON c.id=mp.client_id JOIN users r ON r.id=mp.creator_id WHERE mp.id=$1`,[Number(req.params.id)]);
  if(!p)return res.status(404).json({error:'Payment record not found.'});
  if(req.user.id!==p.client_id&&req.user.id!==p.creator_id)return res.status(403).json({error:'You cannot access this payment document.'});
  if(p.status!=='CREATOR_CONFIRMED')return res.status(409).json({error:'Document is available after creator confirms receipt.'});
  const type=req.query.type==='creator'?'creator':'client';if((type==='client'&&req.user.id!==p.client_id)||(type==='creator'&&req.user.id!==p.creator_id))return res.status(403).json({error:'This document belongs to the other party.'});
  const num=`CH-PAY-${p.id}-${type==='client'?'C':'R'}`;
  const escHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>${num}</title><style>body{font:16px Arial;max-width:760px;margin:40px auto;color:#18202a}h1{margin-bottom:4px}.muted{color:#667085}.row{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid #ddd}.amount{font-size:28px;font-weight:bold}button{padding:10px 16px}@media print{button{display:none}}</style></head><body><button onclick="window.print()">Print / Save PDF</button><h1>SkillSpace payment record</h1><p class="muted">${type==='client'?'Client payment acknowledgement':'Creator payment receipt'} · ${num}</p><div class="row"><b>Project</b><span>${escHtml(p.project_title)}</span></div><div class="row"><b>Milestone</b><span>${escHtml(p.milestone_title)}</span></div><div class="row"><b>Client</b><span>${escHtml(p.client_name)}</span></div><div class="row"><b>Creator</b><span>${escHtml(p.creator_name)}</span></div><div class="row"><b>Amount</b><span class="amount">₹${(Number(p.amount_paise)/100).toLocaleString('en-IN',{minimumFractionDigits:2})}</span></div><div class="row"><b>Payment method</b><span>${escHtml(String(p.payment_method||'').toUpperCase())}</span></div><div class="row"><b>UTR / reference</b><span>${escHtml(p.utr)}</span></div><div class="row"><b>Payment date</b><span>${escHtml(p.paid_at)}</span></div><p class="muted">Both parties confirmed the direct payment. SkillSpace records this confirmation but did not collect, hold, process or transfer the funds. This document is not a GST tax invoice or independent bank settlement proof.</p></body></html>`);
 } catch(e){console.error('Payment document read failed:',e.message);res.status(500).json({error:'Could not generate payment document.'});}
});

  app.use(router);
  return router;
};
