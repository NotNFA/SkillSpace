'use strict';

const crypto = require('node:crypto');


module.exports = function registerMeetingsRoutes(app, context) {
  const { express, path, fs, bcrypt, jwt, http, multer, yauzl, cloudinaryStorage, JWT_SECRET, pg, server, IS_PRODUCTION, allowedClientOrigins, io, authRateLimit, PORT, TALENT_CATEGORIES, auth, ADMIN_EMAILS, isAdminEmail, adminOnly, publicUser, safeJson, creatorData, clientData, emitUser, emitMeeting, meetingForUser, publicMeetingForUser, assuranceUpload, ASSURANCE_UPLOAD_DIR, MAX_AI_RETRIES, AI_RETRY_COOLDOWN_MS, assuranceAmount, cleanAssuranceStrings, validAssuranceDate, safeZipName, redactSecrets, inspectZip, callGeminiInteractionsJson, deterministicChecks, AI_REQUEST_TIMEOUT_MS, buildVerificationPrompt, AI_RESPONSE_SCHEMA, fetchJsonWithTimeout, extractAssistantText, callOpenAICompatibleJson, callOneAIProvider, validateProviderPayload, verifyRequirementsWithGemini, persistValidation, runSubmissionValidation, queueSubmissionValidation, projectForUserPg, projectDetailsPg, makeBlueprintSnapshotPg, saveBlueprintRevisionPg, recordAssuranceNotificationPg } = context;
  const router = express.Router();
  const ZOOM_API = 'https://api.zoom.us/v2';
  const ZOOM_TOKEN_URL = 'https://zoom.us/oauth/token';
  const zoomClientId = () => process.env.ZOOM_CLIENT_ID || '';
  const zoomClientSecret = () => process.env.ZOOM_CLIENT_SECRET || '';
  const zoomRedirectUri = () => process.env.ZOOM_REDIRECT_URI || '';
  const tokenKey = () => crypto.createHash('sha256').update(`${JWT_SECRET}:skillspace:zoom-oauth-token:v1`).digest();
  function encryptZoomToken(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
    const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  }
  function decryptZoomToken(value) {
    const [version, iv, tag, encrypted] = String(value || '').split('.');
    if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Stored Zoom authorization is invalid. Reconnect Zoom.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  }
  function zoomAppConfigured() { return Boolean(zoomClientId() && zoomClientSecret() && zoomRedirectUri()); }
  async function zoomTokenRequest(params) {
    const basic = Buffer.from(`${zoomClientId()}:${zoomClientSecret()}`).toString('base64');
    const response = await fetch(ZOOM_TOKEN_URL, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw new Error(data.reason || data.message || 'Zoom OAuth authorization failed.');
    return data;
  }
  async function getZoomAccessToken(userId) {
    const connection = await pg.one('SELECT * FROM zoom_user_connections WHERE user_id=$1', [userId]);
    if (!connection) throw new Error('The original meeting requester must connect their own Zoom account before the meeting can be created.');
    if (new Date(connection.token_expires_at).getTime() > Date.now() + 60_000) return decryptZoomToken(connection.access_token_encrypted);
    const refreshed = await zoomTokenRequest({ grant_type: 'refresh_token', refresh_token: decryptZoomToken(connection.refresh_token_encrypted) });
    const expiresAt = new Date(Date.now() + Number(refreshed.expires_in || 3600) * 1000);
    await pg.query(`UPDATE zoom_user_connections SET access_token_encrypted=$1,refresh_token_encrypted=$2,token_expires_at=$3,scope=$4,updated_at=NOW() WHERE user_id=$5`, [encryptZoomToken(refreshed.access_token), encryptZoomToken(refreshed.refresh_token || decryptZoomToken(connection.refresh_token_encrypted)), expiresAt.toISOString(), refreshed.scope || connection.scope || '', userId]);
    return refreshed.access_token;
  }
  async function zoomApi(userId, path, options = {}) {
    const accessToken = await getZoomAccessToken(userId);
    const response = await fetch(`${ZOOM_API}${path}`, { ...options, headers: { Authorization: `Bearer ${accessToken}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
    if (!response.ok) throw new Error(data.message || `Zoom API request failed (${response.status}).`);
    return data;
  }
  async function createUserZoomMeeting(meeting, hostUserId) {
    const start = new Date(meeting.meeting_date);
    const data = await zoomApi(hostUserId, '/users/me/meetings', { method: 'POST', body: JSON.stringify({
      topic: meeting.title, type: 2, start_time: start.toISOString(), duration: Number(meeting.duration), timezone: 'Asia/Kolkata', agenda: meeting.purpose || '',
      // Allow-before-host is the provisional Zoom setting; participant links stay hidden until the host saves their choices.
      settings: { join_before_host: true, waiting_room: false, approval_type: 2 }
    }) });
    if (!data.join_url || !data.start_url || !data.id) throw new Error('Zoom did not return both meeting links. Check the connected account and app permissions.');
    return { id: String(data.id), join_url: data.join_url, start_url: data.start_url };
  }
  function meetingPayloadForUser(meeting, userId) {
    const safe = publicMeetingForUser(meeting);
    if (!safe) return safe;
    if (Number(meeting.requester_id) === Number(userId) || !meeting.meeting_settings_applied) delete safe.join_url;
    return safe;
  }

router.get('/api/zoom/connection', auth, async (req, res) => {
 try {
  const row = await pg.one('SELECT zoom_email,zoom_user_id,connected_at FROM zoom_user_connections WHERE user_id=$1', [req.user.id]);
  res.json({configured:zoomAppConfigured(),connected:Boolean(row),email:row?.zoom_email||'',connectedAt:row?.connected_at||null,connectUrl:zoomAppConfigured()?'/api/zoom/connect':null});
 } catch(e) { console.error('Zoom connection status failed:', e.message); res.status(500).json({error:'Could not check Zoom connection.'}); }
});

router.post('/api/zoom/connect', auth, async (req, res) => {
 if (!zoomAppConfigured()) return res.status(503).json({error:'Zoom OAuth is not configured. Add ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET and ZOOM_REDIRECT_URI in Render.'});
 const state = jwt.sign({purpose:'zoom_oauth',userId:req.user.id}, JWT_SECRET, {expiresIn:'10m'});
 const params = new URLSearchParams({response_type:'code',client_id:zoomClientId(),redirect_uri:zoomRedirectUri(),state});
 res.json({authorizeUrl:`https://zoom.us/oauth/authorize?${params.toString()}`});
});

router.get('/api/zoom/callback', async (req, res) => {
 const returnTo = String(process.env.CLIENT_URL || process.env.RENDER_EXTERNAL_URL || '/').split(',')[0].trim().replace(/\/+$/, '') || '/';
 try {
  if (req.query.error) throw new Error('Zoom account connection was cancelled or denied.');
  if (!zoomAppConfigured() || typeof req.query.code !== 'string' || typeof req.query.state !== 'string') throw new Error('Zoom authorization response is incomplete.');
  const state = jwt.verify(req.query.state, JWT_SECRET);
  if (state.purpose !== 'zoom_oauth' || !state.userId) throw new Error('Zoom authorization state is invalid.');
  const tokens = await zoomTokenRequest({grant_type:'authorization_code',code:req.query.code,redirect_uri:zoomRedirectUri()});
  const userResponse = await fetch(`${ZOOM_API}/users/me`, {headers:{Authorization:`Bearer ${tokens.access_token}`}});
  const zoomUser = await userResponse.json().catch(()=>({}));
  if (!userResponse.ok || !zoomUser.id) throw new Error(zoomUser.message || 'Could not identify the connected Zoom account.');
  if (!tokens.refresh_token) throw new Error('Zoom did not issue a refresh token. Check that the OAuth app has offline access enabled.');
  const existingZoomConnection=await pg.one('SELECT zoom_user_id FROM zoom_user_connections WHERE user_id=$1',[state.userId]);
  if(existingZoomConnection&&String(existingZoomConnection.zoom_user_id)!==String(zoomUser.id)){
   const upcomingHostMeeting=await pg.one("SELECT id FROM meetings WHERE requester_id=$1 AND status='confirmed' AND meeting_date::timestamptz>=NOW() LIMIT 1",[state.userId]);
   if(upcomingHostMeeting)throw new Error('This account has upcoming meetings under its current Zoom account. Finish or cancel those meetings before switching to another Zoom account.');
  }
  await pg.query(`INSERT INTO zoom_user_connections(user_id,zoom_user_id,zoom_email,access_token_encrypted,refresh_token_encrypted,token_expires_at,scope,connected_at,updated_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),NOW()) ON CONFLICT(user_id) DO UPDATE SET zoom_user_id=EXCLUDED.zoom_user_id,zoom_email=EXCLUDED.zoom_email,access_token_encrypted=EXCLUDED.access_token_encrypted,refresh_token_encrypted=EXCLUDED.refresh_token_encrypted,token_expires_at=EXCLUDED.token_expires_at,scope=EXCLUDED.scope,connected_at=NOW(),updated_at=NOW()`,
   [state.userId,String(zoomUser.id),String(zoomUser.email||''),encryptZoomToken(tokens.access_token),encryptZoomToken(tokens.refresh_token),new Date(Date.now()+Number(tokens.expires_in||3600)*1000).toISOString(),tokens.scope||'']);
  res.redirect(returnTo === '/' ? '/?zoom=connected' : `${returnTo}/?zoom=connected`);
 } catch(e) { console.error('Zoom OAuth callback failed:',e.message); res.redirect(returnTo === '/' ? '/?zoom=error' : `${returnTo}/?zoom=error`); }
});

router.delete('/api/zoom/connection', auth, async (req,res) => {
 try { await pg.query('DELETE FROM zoom_user_connections WHERE user_id=$1',[req.user.id]); res.json({message:'Zoom account disconnected.'}); }
 catch(e) { console.error('Zoom disconnect failed:',e.message); res.status(500).json({error:'Could not disconnect Zoom.'}); }
});

router.get('/api/meeting-contacts',auth,async(req,res)=>{
 try { const role=req.user.role==='client'?'creator':'client'; const rows=await pg.many('SELECT id,name,role FROM users WHERE role=$1 AND id<>$2 ORDER BY name',[role,req.user.id]); res.json({contacts:rows}); }
 catch(e){ console.error('Meeting contacts failed:',e.message); res.status(500).json({error:'Could not load meeting contacts.'}); }
});

router.post('/api/meetings',auth,async(req,res)=>{
 try {
  const {receiverId,title,purpose='',meetingDate,duration=30,meetingType='video'}=req.body||{};
  const expectedRole=req.user.role==='client'?'creator':req.user.role==='creator'?'client':null;
  if(!expectedRole)return res.status(403).json({error:'Only Creator and Client accounts can schedule meetings.'});
  if(!await pg.one('SELECT user_id FROM zoom_user_connections WHERE user_id=$1',[req.user.id]))return res.status(409).json({error:'Connect your own Zoom account before scheduling a meeting.'});
  const receiver=await pg.one('SELECT id,name,role,email FROM users WHERE id=$1',[Number(receiverId)]); if(!receiver||receiver.role!==expectedRole)return res.status(404).json({error:`Select a valid ${expectedRole} account.`});
  if(!title||!String(title).trim()||!meetingDate)return res.status(400).json({error:'Meeting title and date/time are required.'});
  if(![15,30,45,60].includes(Number(duration)))return res.status(400).json({error:'Choose a duration of 15, 30, 45 or 60 minutes.'});
  if(!['video','audio'].includes(meetingType))return res.status(400).json({error:'Choose video or audio meeting type.'});
  const dt=new Date(meetingDate); if(Number.isNaN(dt.getTime())||dt.getTime()<=Date.now())return res.status(400).json({error:'Choose a future date and time.'}); const start=dt.toISOString();
  const overlap=await pg.one(`SELECT id FROM meetings WHERE status='confirmed' AND (requester_id IN ($1,$2) OR receiver_id IN ($1,$2)) AND meeting_date::timestamptz < ($3::timestamptz + duration * INTERVAL '1 minute') AND (meeting_date::timestamptz + duration * INTERVAL '1 minute') > $3::timestamptz LIMIT 1`,[req.user.id,receiver.id,start]);
  if(overlap)return res.status(409).json({error:'One of the participants already has a confirmed meeting at that time.'});
  const saved=await pg.one(`INSERT INTO meetings(requester_id,receiver_id,title,purpose,meeting_date,duration,meeting_type,status) VALUES($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING id`,[req.user.id,receiver.id,String(title).trim(),String(purpose).trim(),start,Number(duration),meetingType]);
  const createdMeeting=await meetingForUser(saved.id,req.user.id); emitUser(receiver.id,'meeting:request',{id:createdMeeting.id,requester_id:createdMeeting.requester_id,receiver_id:createdMeeting.receiver_id,title:createdMeeting.title,status:createdMeeting.status,created_at:createdMeeting.created_at}); emitUser(receiver.id,'notification:new',{type:'meeting',meetingId:createdMeeting.id,status:'pending'});
  res.status(201).json({message:`Meeting request sent to ${receiver.name}.`,meeting:publicMeetingForUser(createdMeeting)});
 } catch(e){console.error('Create meeting:',e.message);res.status(500).json({error:'Could not send meeting request.'});}
});

router.get('/api/meetings',auth,async(req,res)=>{
 try {
  const rows=await pg.many(`SELECT m.*,a.name AS requester_name,a.email AS requester_email,a.role AS requester_role,b.name AS receiver_name,b.email AS receiver_email,b.role AS receiver_role FROM meetings m JOIN users a ON a.id=m.requester_id JOIN users b ON b.id=m.receiver_id WHERE (m.requester_id=$1 OR m.receiver_id=$1) AND NOT EXISTS (SELECT 1 FROM meeting_history_hidden h WHERE h.meeting_id=m.id AND h.user_id=$1) ORDER BY m.meeting_date::timestamptz ASC,m.id DESC`,[req.user.id]);
  const visibleRows=rows.map(m=>meetingPayloadForUser(req.user.role==='client'&&m.requester_id===req.user.id&&m.status!=='confirmed'?{...m,title:'Meeting request',purpose:'',meeting_date:null,duration:null,meeting_type:'',zoom_meeting_id:'',join_url:''}:m,req.user.id)); res.json({meetings:visibleRows});
 } catch(e){console.error('Meetings list failed:',e.message);res.status(500).json({error:'Could not load meetings.'});}
});

// Hide only this account's current meeting history. The shared meeting rows remain untouched.
router.post('/api/account/history/meetings/clear',auth,async(req,res)=>{
 try {
  const result=await pg.query(`INSERT INTO meeting_history_hidden (meeting_id,user_id) SELECT id,$1 FROM meetings WHERE requester_id=$1 OR receiver_id=$1 ON CONFLICT (meeting_id,user_id) DO NOTHING`,[req.user.id]);
  res.json({message:'Your meeting history has been cleared. Other participants can still see their own history.',hiddenCount:result.rowCount||0});
 } catch(e){console.error('Clear meeting history failed:',e.message);res.status(500).json({error:'Could not clear meeting history.'});}
});

router.get('/api/meetings/:id/host-start',auth,async(req,res)=>{
 try {
  const meeting=await meetingForUser(Number(req.params.id),req.user.id);
  if(!meeting)return res.status(404).json({error:'Meeting not found.'});
  if(Number(meeting.requester_id)!==Number(req.user.id))return res.status(403).json({error:'Only the person who originally scheduled this meeting can start it as host.'});
  if(meeting.status!=='confirmed'||!meeting.host_start_url||!meeting.meeting_settings_applied)return res.status(409).json({error:'Save your meeting settings before starting the Zoom meeting.'});
  res.set('Cache-Control','no-store, private');
  res.json({startUrl:meeting.host_start_url});
 } catch(e){console.error('Host start link failed:',e.message);res.status(500).json({error:'Could not retrieve the private host start link.'});}
});

router.post('/api/meetings/:id/host-settings', auth, async (req,res) => {
 try {
  const meeting=await meetingForUser(Number(req.params.id),req.user.id);
  if(!meeting)return res.status(404).json({error:'Meeting not found.'});
  if(Number(meeting.requester_id)!==Number(req.user.id))return res.status(403).json({error:'Only the original requester can configure and start this meeting.'});
  if(meeting.status!=='confirmed'||!meeting.zoom_meeting_id||!meeting.host_start_url)return res.status(409).json({error:'The Zoom meeting is not ready for configuration.'});
  const {requireHostFirst,waitingRoom}=req.body||{};
  if(typeof requireHostFirst!=='boolean'||typeof waitingRoom!=='boolean')return res.status(400).json({error:'Choose both host-first and Waiting Room settings.'});
  await zoomApi(req.user.id,`/meetings/${encodeURIComponent(meeting.zoom_meeting_id)}`,{method:'PATCH',body:JSON.stringify({settings:{join_before_host:!requireHostFirst,waiting_room:waitingRoom,approval_type:2}})});
  const zoomDetails=await zoomApi(req.user.id,`/meetings/${encodeURIComponent(meeting.zoom_meeting_id)}`,{method:'GET'});
  const freshStartUrl=zoomDetails.start_url||meeting.host_start_url;
  if(!freshStartUrl)throw new Error('Zoom did not provide a current host start URL. Please try again.');
  await pg.query('UPDATE meetings SET host_start_url=$1,join_before_host=$2,waiting_room=$3,meeting_settings_applied=TRUE,updated_at=NOW() WHERE id=$4',[freshStartUrl,!requireHostFirst,waitingRoom,meeting.id]);
  const updated=await meetingForUser(meeting.id,req.user.id);
  emitMeeting(updated,'meeting:settings-updated');
  res.set('Cache-Control','no-store, private');
  res.json({message:'Meeting settings saved. Zoom is ready to open.',startUrl:updated.host_start_url,meeting:meetingPayloadForUser(updated,req.user.id)});
 } catch(e) { console.error('Save Zoom meeting settings failed:',e.message); res.status(502).json({error:e.message||'Could not apply the selected Zoom settings.'}); }
});

router.patch('/api/meetings/:id/accept',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(Number(m.receiver_id)!==Number(req.user.id))return res.status(403).json({error:'Only the person receiving this request can accept it.'}); if(!['pending','reschedule_requested'].includes(m.status))return res.status(409).json({error:'This meeting request is no longer pending.'});
  const zoom=await createUserZoomMeeting(m,m.requester_id);
  await pg.query("UPDATE meetings SET status='confirmed',zoom_meeting_id=$1,join_url=$2,host_start_url=$3,join_before_host=TRUE,waiting_room=FALSE,meeting_settings_applied=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=$4",[zoom.id,zoom.join_url,zoom.start_url,m.id]); const confirmed=await meetingForUser(m.id,req.user.id); emitMeeting(confirmed,'meeting:confirmed'); res.json({message:'Meeting confirmed. The original requester remains the host. The participant link will appear after the host saves meeting settings.',meeting:meetingPayloadForUser(confirmed,req.user.id)});
 } catch(e){console.error('Accept meeting:',e.message);res.status(502).json({error:e.message||'Could not create the Zoom meeting.'});}
});

router.patch('/api/meetings/:id/reject',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(!((m.receiver_id===req.user.id&&m.status==='pending')||(m.requester_id===req.user.id&&m.status==='reschedule_requested')))return res.status(403).json({error:'You cannot reject this meeting request.'});
  await pg.query("UPDATE meetings SET status='rejected',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[m.id]); emitMeeting(await meetingForUser(m.id,req.user.id),'meeting:rejected'); res.json({message:'Meeting request rejected.'});
 } catch(e){console.error('Reject meeting:',e.message);res.status(500).json({error:'Could not reject meeting.'});}
});

router.patch('/api/meetings/:id/reschedule',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'});
  if(m.receiver_id!==req.user.id||req.user.role!=='creator')return res.status(403).json({error:'Only the creator receiving this request can reschedule it.'}); if(m.status!=='pending')return res.status(409).json({error:'Only a pending meeting request can be rescheduled.'});
  const {meetingDate,title=m.title,purpose=m.purpose,duration=m.duration,meetingType=m.meeting_type}=req.body||{}; if(!meetingDate||!String(title).trim())return res.status(400).json({error:'Meeting title and date/time are required.'});
  if(![15,30,45,60].includes(Number(duration)))return res.status(400).json({error:'Choose a duration of 15, 30, 45 or 60 minutes.'}); if(!['video','audio'].includes(meetingType))return res.status(400).json({error:'Choose video or audio meeting type.'});
  const dt=new Date(meetingDate); if(Number.isNaN(dt.getTime())||dt.getTime()<=Date.now())return res.status(400).json({error:'Choose a future date and time.'}); const start=dt.toISOString();
  const overlap=await pg.one(`SELECT id FROM meetings WHERE id<>$1 AND status='confirmed' AND (requester_id IN ($2,$3) OR receiver_id IN ($2,$3)) AND meeting_date::timestamptz < ($4::timestamptz + duration * INTERVAL '1 minute') AND (meeting_date::timestamptz + duration * INTERVAL '1 minute') > $4::timestamptz LIMIT 1`,[m.id,m.requester_id,m.receiver_id,start]); if(overlap)return res.status(409).json({error:'One of the participants already has a confirmed meeting at that time.'});
  const updated={...m,title:String(title).trim(),purpose:String(purpose||'').trim(),meeting_date:start,duration:Number(duration),meeting_type:meetingType}; const zoom=await createUserZoomMeeting(updated,m.requester_id);
  await pg.query("UPDATE meetings SET title=$1,purpose=$2,meeting_date=$3,duration=$4,meeting_type=$5,status='confirmed',zoom_meeting_id=$6,join_url=$7,host_start_url=$8,join_before_host=TRUE,waiting_room=FALSE,meeting_settings_applied=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=$9",[updated.title,updated.purpose,updated.meeting_date,updated.duration,updated.meeting_type,zoom.id,zoom.join_url,zoom.start_url,m.id]);
  const rescheduled=await meetingForUser(m.id,req.user.id); emitMeeting(rescheduled,'meeting:rescheduled'); res.json({message:'Meeting rescheduled. The original requester remains the host. The host must save settings before the participant link is released.',meeting:meetingPayloadForUser(rescheduled,req.user.id)});
 } catch(e){console.error('Reschedule meeting:',e.message);res.status(502).json({error:e.message||'Could not create the rescheduled Zoom meeting.'});}
});

router.patch('/api/meetings/:id/approve-reschedule',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'}); if(Number(m.requester_id)!==Number(req.user.id)||m.status!=='reschedule_requested')return res.status(403).json({error:'Only the requester can approve this proposed time.'});
  const zoom=await createUserZoomMeeting(m,m.requester_id); await pg.query("UPDATE meetings SET status='confirmed',zoom_meeting_id=$1,join_url=$2,host_start_url=$3,join_before_host=TRUE,waiting_room=FALSE,meeting_settings_applied=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=$4",[zoom.id,zoom.join_url,zoom.start_url,m.id]); res.json({message:'Rescheduled meeting confirmed. The host must save settings before the participant link is released.'});
 } catch(e){console.error('Approve reschedule failed:',e.message);res.status(502).json({error:e.message||'Could not create the rescheduled Zoom meeting.'});}
});

router.patch('/api/meetings/:id/cancel',auth,async(req,res)=>{
 try {
  const m=await meetingForUser(Number(req.params.id),req.user.id); if(!m)return res.status(404).json({error:'Meeting not found.'}); if(!['pending','reschedule_requested','confirmed'].includes(m.status))return res.status(409).json({error:'This meeting cannot be cancelled.'});
  await pg.query("UPDATE meetings SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[m.id]); emitMeeting(await meetingForUser(m.id,req.user.id),'meeting:cancelled'); res.json({message:'Meeting cancelled.'});
 } catch(e){console.error('Cancel meeting failed:',e.message);res.status(500).json({error:'Could not cancel meeting.'});}
});

  app.use(router);
  return router;
};
