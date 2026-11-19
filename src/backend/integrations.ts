import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import crypto from 'node:crypto';
import { verifyProviderConnection, executeProviderAction } from './providerAdapters';
import { verifyGmailSmtp } from './gmailSmtp';
import { INTEGRATION_CATALOG, EXTERNAL_FEATURES } from '../shared/integrationCatalog';
import { checkRateLimit } from './rateLimiter';

const PROVIDERS = new Set(['other','maps','analytics','messaging','booking','crm','reviews','forms','resend','gmail_smtp','hubspot','cal.com', ...INTEGRATION_CATALOG.map(p => p.id)]);
const databaseProvider = (provider: string) => ({
  maps: 'google_maps',
  analytics: 'google_analytics',
  google_business_profile: 'google_business_profile',
  google_maps: 'google_maps',
  google_analytics: 'google_analytics',
  meta: 'meta',
  stripe: 'stripe',
}[provider] || (INTEGRATION_CATALOG.some(item=>item.id===provider) ? 'other' : provider));
const canonicalCredentialProvider = (row:any) => String(row?.provider_key || row?.provider || '');
const FEATURES = new Set(['booking','enquiries','estimates','email','sms','notifications','maps','analytics','chat','crm','scheduling','forms','reviews','other']);
const NATIVE_FEATURES = new Set(['booking','enquiries','estimates','email','crm','scheduling','forms']);
const encoder = new TextEncoder();
const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));

async function encryptionKey(env: any): Promise<CryptoKey> {
  // Prefer a dedicated vault key. If it has not been provisioned yet, retain
  // compatibility with the existing RATE_LIMIT_SECRET-derived vault so
  // current credentials remain decryptable and new credentials can be saved.
  const root = String(env?.CREDENTIALS_ENCRYPTION_KEY || env?.RATE_LIMIT_SECRET || '');
  if (root.length < 32) throw new Error('Credential vault is unavailable: configure a 32+ character CREDENTIALS_ENCRYPTION_KEY or RATE_LIMIT_SECRET.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(root), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name:'HKDF', hash:'SHA-256', salt:encoder.encode('Novel Web Agency credential vault v1'), info:encoder.encode('AES-256-GCM tenant credential encryption') },
    material,
    { name:'AES-GCM', length:256 },
    false,
    ['encrypt','decrypt']
  );
}

async function encryptSecret(value: string, env: any) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(env);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv}, key, encoder.encode(value));
  return { encrypted_value: toB64(new Uint8Array(encrypted)), iv: toB64(iv) };
}

async function decryptSecret(record: any, env: any): Promise<string> {
  const iv=fromB64(record.iv),ciphertext=fromB64(record.encrypted_value);
  try {
    const key=await encryptionKey(env);
    return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext));
  } catch {
    // Backward compatibility for credentials encrypted before the dedicated vault secret was introduced.
    const legacyRoot=String(env?.RATE_LIMIT_SECRET||'');
    if(legacyRoot.length<32)throw new Error('Credential decryption failed.');
    const material=await crypto.subtle.importKey('raw',encoder.encode(legacyRoot),'HKDF',false,['deriveKey']);
    const legacyKey=await crypto.subtle.deriveKey(
      {name:'HKDF',hash:'SHA-256',salt:encoder.encode('Novel Web Agency credential vault v1'),info:encoder.encode('AES-256-GCM tenant credential encryption')},
      material,{name:'AES-GCM',length:256},false,['decrypt']
    );
    return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},legacyKey,ciphertext));
  }
}


function randomHex(bytes=32){return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),v=>v.toString(16).padStart(2,'0')).join('');}
async function sha256(value:string){const digest=await crypto.subtle.digest('SHA-256',encoder.encode(value));return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');}
async function recordUsage(db:any,input:any){await db.execute('INSERT INTO integration_usage_events(id,client_id,website_id,integration_id,credential_id,provider,feature,action,status,http_status,latency_ms,units,error_code,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',['usage-'+crypto.randomUUID(),input.client_id,input.website_id,input.integration_id||null,input.credential_id||null,input.provider,input.feature,input.action,input.status,input.http_status??null,input.latency_ms??null,input.units??1,input.error_code||null,new Date().toISOString()]);}
async function integrationCredential(db:any,env:any,integration:any){if(!integration?.credential_id)return null;const row=await db.queryFirst('SELECT * FROM client_integration_credentials WHERE id=? AND client_id=? AND revoked_at IS NULL AND (website_id=? OR website_id IS NULL)',[integration.credential_id,integration.client_id,integration.website_id]);if(!row)return null;return{row,secret:await decryptSecret(row,env)};}
export async function executeAuthorizedIntegrationAction(db:any,env:any,websiteId:string,feature:string,action:string,payload:any,userId?:string){
 if(feature==='payments')return{ok:false,status:410,message:'Website payment processing is not supported by NexusWeb.'};
 const integration=await db.queryFirst('SELECT * FROM website_integrations WHERE website_id=? AND feature=? AND mode=\'external\' AND status=\'connected\'',[websiteId,feature]);
 if(!integration)return{ok:false,status:409,message:'No connected external integration is configured.'};
 const permission=await db.queryFirst('SELECT can_execute_actions FROM integration_agent_permissions WHERE integration_id=? AND website_id=? AND client_id=?',[integration.id,websiteId,integration.client_id]);
 if(!permission?.can_execute_actions)return{ok:false,status:403,message:'Agent action permission has not been granted for this integration.'};
 const resolved=await integrationCredential(db,env,integration);
 if(!resolved)return{ok:false,status:409,message:'The integration credential is missing or revoked.'};
 const started=Date.now();
 const result=await executeProviderAction({feature,provider:integration.provider,secret:resolved.secret,action,payload,settings:JSON.parse(integration.settings_json||'{}')});
 await recordUsage(db,{client_id:integration.client_id,website_id:websiteId,integration_id:integration.id,credential_id:resolved.row.id,provider:result.provider||integration.provider,feature,action,status:result.ok?'success':'error',http_status:result.httpStatus,latency_ms:Date.now()-started,error_code:result.ok?null:'provider_action_failed'});
 await db.execute('UPDATE client_integration_credentials SET last_used_at=? WHERE id=?',[new Date().toISOString(),resolved.row.id]);
 return{...result,status:result.ok?200:502};
}

/** Internal server-side resolver. Never expose its return value to browser responses or logs. */
export async function getClientIntegrationSecret(db: any, env: any, clientId: string, provider: string, websiteId?: string): Promise<string | null> {
  const row = await db.queryFirst(
    `SELECT * FROM client_integration_credentials
     WHERE client_id = ? AND (provider_key = ? OR (provider_key IS NULL AND provider = ?)) AND revoked_at IS NULL
       AND (website_id = ? OR website_id IS NULL)
     ORDER BY CASE WHEN website_id = ? THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
    [clientId, provider, provider, websiteId || null, websiteId || null]
  );
  if (!row) return null;
  const value = await decryptSecret(row, env);
  await db.execute('UPDATE client_integration_credentials SET last_used_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
  return value;
}

export async function getCredentialSecretById(db:any,env:any,credentialId:string,clientId:string,websiteId:string):Promise<string|null>{
  const row=await db.queryFirst('SELECT * FROM client_integration_credentials WHERE id=? AND client_id=? AND revoked_at IS NULL AND (website_id=? OR website_id IS NULL)',[credentialId,clientId,websiteId]);
  if(!row)return null;
  const value=await decryptSecret(row,env);
  await db.execute('UPDATE client_integration_credentials SET last_used_at=? WHERE id=?',[new Date().toISOString(),row.id]);
  return value;
}

export async function executeConfiguredIntegrationAction(db:any,env:any,websiteId:string,feature:string,action:string,payload:any):Promise<{ok:boolean;message:string;httpStatus?:number;data?:any}>{
 if(feature==='payments')return{ok:false,message:'Website payment processing is not supported by NexusWeb.'};
 const integration=await db.queryFirst("SELECT * FROM website_integrations WHERE website_id=? AND feature=? AND mode='external' AND status='connected'",[websiteId,feature]);
 if(!integration)return{ok:false,message:'No connected external provider.'};
 const resolved=await integrationCredential(db,env,integration);if(!resolved)return{ok:false,message:'Integration credential is missing or revoked.'};
 const started=Date.now(),result=await executeProviderAction({feature,provider:integration.provider,secret:resolved.secret,action,payload,settings:JSON.parse(integration.settings_json||'{}')});
 await recordUsage(db,{client_id:integration.client_id,website_id:websiteId,integration_id:integration.id,credential_id:resolved.row.id,provider:result.provider||integration.provider,feature,action,status:result.ok?'success':'error',http_status:result.httpStatus,latency_ms:Date.now()-started,error_code:result.ok?null:'provider_action_failed'});
 await db.execute('UPDATE client_integration_credentials SET last_used_at=? WHERE id=?',[new Date().toISOString(),resolved.row.id]);
 return result;
}

/** Server-side agent resolver. No route returns the decrypted value to a browser or model. */
export async function getAgentAuthorizedIntegrationSecret(db:any,env:any,websiteId:string,feature:string):Promise<string|null>{
  const row=await db.queryFirst(`SELECT c.* FROM website_integrations i
    JOIN integration_agent_permissions p ON p.integration_id=i.id AND p.website_id=i.website_id
    JOIN client_integration_credentials c ON c.id=i.credential_id
    WHERE i.website_id=? AND i.feature=? AND i.mode='external' AND i.status='connected'
      AND p.can_execute_actions=1 AND c.revoked_at IS NULL LIMIT 1`,[websiteId,feature]);
  if(!row)return null;
  const secret=await decryptSecret(row,env);
  await db.execute('UPDATE client_integration_credentials SET last_used_at=? WHERE id=?',[new Date().toISOString(),row.id]);
  return secret;
}


/**
 * Website-facing unified execution path. Provider ownership is resolved here,
 * so callers never select a credential or talk to a vendor directly.
 * Client-owned credentials take precedence; agency-owned credentials are the
 * fallback for the same configured provider and tenant.
 */
export async function executeUnifiedIntegrationAction(db:any,env:any,websiteId:string,feature:string,action:string,payload:any,requestId:string){
  const allowedFeatures=new Set(['sms','maps','reviews','analytics','chat']);
  if(!allowedFeatures.has(feature))return{ok:false,status:400,message:'Unsupported integration feature.'};
  if(feature==='sms'&&action!=='send_sms')return{ok:false,status:400,message:'Unsupported SMS action.'};
  const site=await db.queryFirst("SELECT id,client_id,status FROM websites WHERE id=?",[websiteId]);
  if(!site||site.status!=='active')return{ok:false,status:404,message:'Website is not active.'};
  const integration=await db.queryFirst("SELECT * FROM website_integrations WHERE website_id=? AND client_id=? AND feature=? AND mode='external'",[websiteId,site.client_id,feature]);
  if(!integration)return{ok:false,status:409,message:'This feature has not been configured for the website.'};
  if(integration.status!=='connected')return{ok:false,status:409,message:'The configured integration has not passed its connection test.'};
  const catalogue=INTEGRATION_CATALOG.find(item=>item.id===integration.provider&&item.feature===feature);
  if(!catalogue)return{ok:false,status:409,message:'The configured provider is no longer supported.'};
  const enabled=await db.queryFirst('SELECT enabled FROM integration_provider_catalogue WHERE provider=?',[integration.provider]);
  if(enabled&&Number(enabled.enabled)!==1)return{ok:false,status:409,message:'The agency has disabled this provider.'};
  // The scoped Novel website API key is the explicit execution grant for this server-to-server request.
  const credentials=await db.query(`SELECT * FROM client_integration_credentials
    WHERE client_id=? AND (provider_key=? OR (provider_key IS NULL AND provider=?))
      AND revoked_at IS NULL AND connection_status='connected'
      AND (website_id=? OR website_id IS NULL)
    ORDER BY CASE WHEN credential_owner='client' THEN 0 ELSE 1 END,
      CASE WHEN id=? THEN 0 ELSE 1 END,
      CASE WHEN website_id=? THEN 0 ELSE 1 END, updated_at DESC`,
    [site.client_id,integration.provider,integration.provider,integration.credential_id||'',websiteId,websiteId]);
  const credential=credentials.find((row:any)=>row.credential_owner==='client')||credentials.find((row:any)=>row.credential_owner==='agency');
  if(!credential)return{ok:false,status:409,message:'No verified client-managed or agency-managed credential is available for this provider.'};
  let secret:string;
  try{secret=await decryptSecret(credential,env)}catch{return{ok:false,status:503,message:'The integration credential could not be decrypted. Contact the agency.'};}
  const started=Date.now();
  let result:any;
  try{result=await executeProviderAction({feature,provider:integration.provider,secret,action,payload:payload&&typeof payload==='object'&&!Array.isArray(payload)?payload:{},settings:JSON.parse(integration.settings_json||'{}')});}
  catch{result={ok:false,message:'The provider request failed.'};}
  await recordUsage(db,{client_id:site.client_id,website_id:websiteId,integration_id:integration.id,credential_id:credential.id,provider:integration.provider,feature,action,status:result.ok?'success':'error',http_status:result.httpStatus,latency_ms:Date.now()-started,error_code:result.ok?null:'provider_action_failed'});
  await db.execute('UPDATE client_integration_credentials SET last_used_at=? WHERE id=?',[new Date().toISOString(),credential.id]);
  return{...result,status:result.ok?200:(result.httpStatus&&result.httpStatus>=400?502:502),request_id:requestId,credential_owner:credential.credential_owner};
}

export function registerIntegrationRoutes(app: Hono<Env>) {
  // Server-to-server API keys. Never embed these keys in browser JavaScript.
  app.post('/api/integrations/api-keys', requireAuth, async c => {
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB);
    if(user.role!=='admin'&&user.role!=='client')return c.json({error:'Forbidden'},403);
    const websiteId=String(body.website_id||''),label=String(body.label||'').trim().slice(0,80);
    const scopes: string[]=[]; if(Array.isArray(body.scopes)){for(const candidate of body.scopes){if(typeof candidate==='string'&&!scopes.includes(candidate))scopes.push(candidate);}}
    const validScopes=new Set(['sms.send_sms','maps.geocode','maps.route','reviews.lookup_reviews','reviews.list_reviews','reviews.reply_to_review','analytics.track_event','chat.create_contact','chat.create_conversation','chat.send_message','chat.list_conversations']);
    if(!websiteId||label.length<2||!scopes.length||scopes.some(scope=>!validScopes.has(scope)))return c.json({error:'Validation Error',message:'Provide a website, a descriptive label and supported feature.action scopes.'},400);
    const site=await db.queryFirst('SELECT id,client_id,status FROM websites WHERE id=?',[websiteId]);
    if(!site||(user.role==='client'&&site.client_id!==user.client_id))return c.json({error:'Forbidden'},403);
    const token='nvl_live_'+randomHex(32),now=new Date().toISOString(),id='wkey-'+crypto.randomUUID();
    await db.execute('INSERT INTO website_api_keys(id,client_id,website_id,label,key_hash,key_prefix,scopes_json,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)',[id,site.client_id,websiteId,label,await sha256(token),token.slice(0,16),JSON.stringify(scopes),user.id,now]);
    await logAuditEvent(db,user.id,site.client_id,'WEBSITE_API_KEY_CREATED','WEBSITE_API_KEY',id,{website_id:websiteId,label,scopes},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,api_key:token,key:{id,website_id:websiteId,label,key_prefix:token.slice(0,16),scopes,created_at:now},warning:'Copy this key now. It will not be shown again. Store it only in your website server environment, never in browser JavaScript.'},201);
  });
  app.get('/api/integrations/api-keys', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),websiteId=String(c.req.query('website_id')||'');
    if(user.role!=='admin'&&user.role!=='client')return c.json({error:'Forbidden'},403);
    if(!websiteId)return c.json({error:'Validation Error',message:'website_id is required.'},400);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||(user.role==='client'&&site.client_id!==user.client_id))return c.json({error:'Forbidden'},403);
    const keys=await db.query('SELECT id,website_id,label,key_prefix,scopes_json,last_used_at,expires_at,revoked_at,created_at FROM website_api_keys WHERE website_id=? ORDER BY created_at DESC',[websiteId]);
    return c.json({keys:keys.map((k:any)=>({...k,scopes:JSON.parse(k.scopes_json||'[]')}))});
  });
  app.delete('/api/integrations/api-keys/:id', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),key=await db.queryFirst('SELECT id,client_id,website_id FROM website_api_keys WHERE id=?',[c.req.param('id')]);
    if(user.role!=='admin'&&user.role!=='client')return c.json({error:'Forbidden'},403);
    if(!key||(user.role==='client'&&key.client_id!==user.client_id))return c.json({error:'Not Found'},404);
    await db.execute('UPDATE website_api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL',[new Date().toISOString(),key.id]);
    await logAuditEvent(db,user.id,key.client_id,'WEBSITE_API_KEY_REVOKED','WEBSITE_API_KEY',key.id,{website_id:key.website_id},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true});
  });

  // Stable Novel API contract for a trusted website backend. Vendor credentials
  // and provider selection are resolved exclusively inside Novel.
  app.post('/api/v1/websites/:websiteId/integrations/:feature/:action', async c => {
    const requestId='req-'+crypto.randomUUID(),websiteId=c.req.param('websiteId');
    const auth=c.req.header('authorization')||'';
    if(!auth.startsWith('Bearer '))return c.json({error:'Unauthorized',message:'A website API bearer key is required.',request_id:requestId},401);
    const raw=auth.slice(7).trim();
    if(!raw.startsWith('nvl_live_')||raw.length>160)return c.json({error:'Unauthorized',message:'Invalid website API key.',request_id:requestId},401);
    const db=getDb(c.env?.DB),key=await db.queryFirst('SELECT * FROM website_api_keys WHERE key_hash=? AND website_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)',[await sha256(raw),websiteId,new Date().toISOString()]);
    if(!key)return c.json({error:'Unauthorized',message:'Invalid or revoked website API key.',request_id:requestId},401);
    let scopes:string[]=[];try{scopes=JSON.parse(key.scopes_json||'[]')}catch{}
    const feature=c.req.param('feature'),action=c.req.param('action'),scope=feature+'.'+action;
    if(!scopes.includes(scope))return c.json({error:'Forbidden',message:'This API key is not authorized for the requested action.',request_id:requestId},403);
    const ip=c.req.header('cf-connecting-ip')||'unknown';
    const rateOptions={secret:c.env?.RATE_LIMIT_SECRET,isProduction:c.env?.ENVIRONMENT==='production'};
    const [keyLimit,ipLimit]=await Promise.all([checkRateLimit(db,'novel_api_key',key.id,120,60_000,rateOptions),checkRateLimit(db,'novel_api_ip',key.id+':'+ip,60,60_000,rateOptions)]);
    if(!keyLimit.allowed||!ipLimit.allowed)return c.json({error:'Too Many Requests',message:'API rate limit exceeded. Retry shortly.',request_id:requestId},429);
    const parsedBody=await c.req.json().catch(()=>({}));
    const body=parsedBody&&typeof parsedBody==='object'&&!Array.isArray(parsedBody)?parsedBody:{};
    if(feature==='sms'&&action==='send_sms'){
      if(body.consent!==true)return c.json({error:'Consent Required',message:'SMS sending requires explicit recipient consent.',request_id:requestId},400);
      if(typeof body.to!=='string'||!/^\+[1-9]\d{7,14}$/.test(body.to)||typeof body.message!=='string'||!body.message.trim()||body.message.length>1600)return c.json({error:'Validation Error',message:'Provide an E.164 destination and a message of at most 1,600 characters.',request_id:requestId},400);
    }

    // All write actions require an idempotency key so retries cannot duplicate
    // SMS, chat messages, review replies, contacts or conversations.
    const readOnly=(feature==='maps'&&(action==='geocode'||action==='route'))||
      (feature==='reviews'&&(action==='lookup_reviews'||action==='list_reviews'))||
      (feature==='chat'&&action==='list_conversations');
    let idempotencyId:string|null=null;
    if(!readOnly){
      const clientKey=c.req.header('idempotency-key')||'';
      if(clientKey.length<8||clientKey.length>128||!/^[A-Za-z0-9._:-]+$/.test(clientKey))return c.json({error:'Idempotency Key Required',message:'Supply an Idempotency-Key header (8–128 letters, numbers, dots, underscores, colons or hyphens) for write actions.',request_id:requestId},400);
      const keyHash=await sha256(clientKey),requestHash=await sha256(JSON.stringify({feature,action,payload:body})),now=new Date().toISOString();
      let prior=await db.queryFirst('SELECT * FROM website_api_idempotency WHERE website_api_key_id=? AND idempotency_key_hash=?',[key.id,keyHash]);
      if(prior&&prior.expires_at<=now){await db.execute('DELETE FROM website_api_idempotency WHERE id=?',[prior.id]);prior=null;}
      if(prior){
        if(prior.request_hash!==requestHash)return c.json({error:'Idempotency Conflict',message:'This Idempotency-Key was already used with a different request payload.',request_id:requestId},409);
        if(prior.status==='completed'&&prior.response_json){let cached:any;try{cached=JSON.parse(prior.response_json)}catch{cached=null;}if(cached)return c.json(cached,(Number(prior.response_status)||200) as any);}
        return c.json({error:'Request In Progress',message:'A request with this Idempotency-Key is already being processed. Retry shortly using the same key.',request_id:requestId},409);
      }
      idempotencyId='idem-'+crypto.randomUUID();
      try{
        await db.execute('INSERT INTO website_api_idempotency(id,website_api_key_id,idempotency_key_hash,request_hash,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[idempotencyId,key.id,keyHash,requestHash,'pending',new Date(Date.now()+24*60*60*1000).toISOString(),now,now]);
      }catch{
        prior=await db.queryFirst('SELECT * FROM website_api_idempotency WHERE website_api_key_id=? AND idempotency_key_hash=?',[key.id,keyHash]);
        if(prior&&prior.request_hash!==requestHash)return c.json({error:'Idempotency Conflict',message:'This Idempotency-Key was already used with a different request payload.',request_id:requestId},409);
        if(prior?.status==='completed'&&prior.response_json){let cached:any;try{cached=JSON.parse(prior.response_json)}catch{cached=null;}if(cached)return c.json(cached,(Number(prior.response_status)||200) as any);}
        return c.json({error:'Request In Progress',message:'A request with this Idempotency-Key is already being processed. Retry shortly using the same key.',request_id:requestId},409);
      }
    }

    let result:any;
    try{result=await executeUnifiedIntegrationAction(db,c.env,websiteId,feature,action,body,requestId);}
    catch{result={ok:false,status:502,message:'The integration request failed. Use a new idempotency key only after checking the request status.'};}
    await db.execute('UPDATE website_api_keys SET last_used_at=? WHERE id=?',[new Date().toISOString(),key.id]);
    const status=Number(result.status)||500;
    const response={success:!!result.ok,data:result.ok?(result.data??null):undefined,error:result.ok?undefined:{message:result.message},request_id:requestId};
    if(idempotencyId)await db.execute('UPDATE website_api_idempotency SET status=\'completed\',response_json=?,response_status=?,updated_at=? WHERE id=?',[JSON.stringify(response),status,new Date().toISOString(),idempotencyId]);
    return c.json(response,status as any);
  });

  app.get('/api/integrations/catalog', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB);
    const rows=await db.query<any>('SELECT provider,feature,enabled,client_credentials_allowed FROM integration_provider_catalogue');
    const overrides=new Map(rows.map((row:any)=>[row.provider,{enabled:Number(row.enabled)===1,client_credentials_allowed:Number(row.client_credentials_allowed)!==0}]));
    const providers=INTEGRATION_CATALOG.map(item=>{const policy=overrides.get(item.id);return{...item,enabled:policy?policy.enabled:true,client_credentials_allowed:policy?policy.client_credentials_allowed:true};});
    return c.json({providers:user.role==='admin'?providers:providers.filter(item=>item.enabled)});
  });

  app.put('/api/integrations/catalog/:provider', requireAdmin, async c => {
    const provider=String(c.req.param('provider')||'');
    const item=INTEGRATION_CATALOG.find(entry=>entry.id===provider);
    const body=await c.req.json().catch(()=>({}));
    if(!item||(typeof body.enabled!=='boolean'&&typeof body.client_credentials_allowed!=='boolean'))return c.json({error:'Validation Error',message:'Choose a supported provider and at least one policy setting.'},400);
    const db=getDb(c.env?.DB),now=new Date().toISOString(),user=c.get('user');
    const prior=await db.queryFirst('SELECT enabled,client_credentials_allowed FROM integration_provider_catalogue WHERE provider=?',[provider]);
    const enabled=typeof body.enabled==='boolean'?body.enabled:Number(prior?.enabled??1)===1;
    const clientCredentialsAllowed=typeof body.client_credentials_allowed==='boolean'?body.client_credentials_allowed:Number(prior?.client_credentials_allowed??1)===1;
    await db.execute('INSERT INTO integration_provider_catalogue (provider,feature,enabled,client_credentials_allowed,updated_by,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET feature=excluded.feature,enabled=excluded.enabled,client_credentials_allowed=excluded.client_credentials_allowed,updated_by=excluded.updated_by,updated_at=excluded.updated_at',[provider,item.feature,enabled?1:0,clientCredentialsAllowed?1:0,user.id,now]);
    await logAuditEvent(db,user.id,null,'INTEGRATION_PROVIDER_CATALOGUE_UPDATED','INTEGRATION_PROVIDER',provider,{feature:item.feature,enabled,client_credentials_allowed:clientCredentialsAllowed},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,provider,enabled,client_credentials_allowed:clientCredentialsAllowed});
  });

  app.get('/api/integrations/vault/status', requireAdmin, async c => {
    const db=getDb(c.env?.DB),dedicated=String(c.env?.CREDENTIALS_ENCRYPTION_KEY||''),fallback=String(c.env?.RATE_LIMIT_SECRET||'');
    const source=dedicated.length>=32?'dedicated':'RATE_LIMIT_SECRET fallback';
    try{
      const probe='nexus-vault-probe-'+randomHex(16),encrypted=await encryptSecret(probe,c.env),decrypted=await decryptSecret(encrypted,c.env);
      if(decrypted!==probe)return c.json({configured:false,connected:false,message:'Credential vault encryption round-trip failed.'},200);
      const records=await db.query<any>('SELECT * FROM client_integration_credentials WHERE revoked_at IS NULL ORDER BY updated_at DESC LIMIT 50');
      for(const record of records)await decryptSecret(record,c.env);
      return c.json({configured:true,connected:true,key_source:source,checked_credentials:records.length,message:records.length?'Vault encryption and existing credential decryption checks passed.':'Vault encryption round-trip passed; no existing client credentials are stored yet.'});
    }catch{
      return c.json({configured:false,connected:false,key_source:source,checked_credentials:0,message:'Credential vault check failed. Verify the configured encryption secret and stored credential compatibility.'},503);
    }
  });

  app.post('/api/integrations/credentials/:id/test', requireAuth, async c => {
    const user=c.get('user');
    const db=getDb(c.env?.DB),row=await db.queryFirst('SELECT * FROM client_integration_credentials WHERE id=? AND revoked_at IS NULL',[c.req.param('id')]);
    if(!row)return c.json({error:'Not Found',message:'Credential not found.'},404);
    if(user.role!=='admin'&&row.client_id!==user.client_id)return c.json({error:'Forbidden'},403);
    const integration=await db.queryFirst('SELECT * FROM website_integrations WHERE credential_id=? AND client_id=? ORDER BY updated_at DESC LIMIT 1',[row.id,row.client_id]);
    if(!integration)return c.json({success:false,provider_verified:false,message:'Credential is stored but is not assigned to a website feature.'},409);
    const started=Date.now();
    try{
      const secret=await decryptSecret(row,c.env);
      const result=await verifyProviderConnection(integration.feature,integration.provider,secret,JSON.parse(integration.settings_json||'{}'));
      const now=new Date().toISOString();
      await db.execute('UPDATE client_integration_credentials SET last_used_at=?,connection_status=? WHERE id=?',[now,result.ok?'connected':'error',row.id]);
      await db.execute('UPDATE website_integrations SET status=?,updated_at=? WHERE id=?',[result.ok?'connected':'error',now,integration.id]);
      await recordUsage(db,{client_id:row.client_id,website_id:integration.website_id,integration_id:integration.id,credential_id:row.id,provider:result.provider,feature:integration.feature,action:'connection_test',status:result.ok?'success':'error',http_status:result.httpStatus,latency_ms:Date.now()-started,error_code:result.ok?null:'provider_verification_failed'});
      return c.json({success:result.ok,provider_verified:result.ok,message:result.message,provider:result.provider,latency_ms:Date.now()-started});
    }catch{return c.json({success:false,provider_verified:false,message:'Credential decryption or provider verification failed. Check the vault key and provider configuration.'},503);}
  });
  app.get('/api/integrations/usage',requireAuth,async c=>{
    const user=c.get('user'),db=getDb(c.env?.DB),clientId=user.role==='admin'?String(c.req.query('client_id')||''):String(user.client_id||''),websiteId=String(c.req.query('website_id')||'');
    if(!clientId||!websiteId)return c.json({error:'Validation Error'},400);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    const usage=await db.query('SELECT provider,feature,action,status,http_status,latency_ms,units,error_code,created_at FROM integration_usage_events WHERE client_id=? AND website_id=? ORDER BY created_at DESC LIMIT 100',[clientId,websiteId]);
    const totals=await db.query('SELECT provider,feature,status,COUNT(*) AS calls,SUM(units) AS units,AVG(latency_ms) AS avg_latency_ms FROM integration_usage_events WHERE client_id=? AND website_id=? GROUP BY provider,feature,status ORDER BY calls DESC',[clientId,websiteId]);
    return c.json({usage,totals});
  });
  app.get('/api/integrations/agent/available',requireAuth,async c=>{
    const user=c.get('user'),db=getDb(c.env?.DB),websiteId=String(c.req.query('website_id')||'');
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||(user.role==='client'&&site.client_id!==user.client_id))return c.json({error:'Forbidden'},403);
    const integrations=await db.query<any>(`SELECT i.id,i.feature,i.provider,i.mode,i.status,p.can_read_metadata,p.can_execute_actions
      FROM website_integrations i JOIN integration_agent_permissions p ON p.integration_id=i.id AND p.website_id=i.website_id
      WHERE i.website_id=? AND i.client_id=? AND i.status='connected' AND (p.can_read_metadata=1 OR p.can_execute_actions=1)
      ORDER BY i.feature`,[websiteId,site.client_id]);
    return c.json({website_id:websiteId,integrations:integrations.map((i:any)=>({id:i.id,feature:i.feature,provider:i.provider,mode:i.mode,can_read_metadata:!!i.can_read_metadata,can_execute_actions:!!i.can_execute_actions}))});
  });
  app.post('/api/integrations/agent/execute',requireAuth,async c=>{
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB),websiteId=String(body.website_id||''),feature=String(body.feature||''),action=String(body.action||'');
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);if(!site||(user.role==='client'&&site.client_id!==user.client_id))return c.json({error:'Forbidden'},403);
    const result=await executeAuthorizedIntegrationAction(db,c.env,websiteId,feature,action,body.payload||{},user.id);
    return c.json(result,result.status as any||200);
  });


  app.post('/api/integrations/gmail/connect', requireAuth, async c => {
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB);
    const clientId=user.role==='admin'?String(body.client_id||''):String(user.client_id||'');
    const websiteId=String(body.website_id||''),email=String(body.email||'').trim().toLowerCase(),appPassword=String(body.app_password||'').replace(/\s/g,'');
    if(!websiteId)return c.json({error:'Validation Error',message:'Select a website first.'},400);
    if(!clientId)return c.json({error:'Validation Error',message:'This website is not linked to a client. Assign its client first.'},400);
    if(!/^[^\s@]+@gmail\.com$/i.test(email))return c.json({error:'Validation Error',message:'Enter a valid Gmail address ending in @gmail.com.'},400);
    if(!/^[a-z0-9]{16}$/i.test(appPassword))return c.json({error:'Validation Error',message:'Enter the complete 16-character Google App Password. Spaces are ignored.'},400);
    const site=await db.queryFirst('SELECT id,client_id,config_json FROM websites WHERE id=? AND client_id=?',[websiteId,clientId]);
    if(!site||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    const secret=JSON.stringify({email,appPassword}),test=await verifyGmailSmtp(secret);
    if(!test.ok)return c.json({error:'Gmail Connection Failed',message:test.message},400);
    let sealed;try{sealed=await encryptSecret(secret,c.env)}catch(error:any){return c.json({error:'Credential Vault Not Ready',message:error.message},503)}
    const now=new Date().toISOString(),credentialId='cred-'+crypto.randomUUID(),integrationId=await db.queryFirst('SELECT id FROM website_integrations WHERE website_id=? AND feature=\'email\'',[websiteId]);
    await db.execute('INSERT INTO client_integration_credentials (id,client_id,website_id,provider,provider_key,label,encrypted_value,iv,created_by,created_at,updated_at,credential_owner,connection_method,connection_status,integration_kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[credentialId,clientId,websiteId,'other','gmail_smtp','Gmail SMTP · '+email,sealed.encrypted_value,sealed.iv,user.id,now,now,user.role==='admin'&&body.credential_owner==='agency'?'agency':'client','api_key','connected','email']);
    const id=integrationId?.id||'int-'+crypto.randomUUID();
    if(integrationId)await db.execute("UPDATE website_integrations SET provider='gmail_smtp',credential_owner=?,mode='external',status='connected',credential_id=?,settings_json='{}',updated_at=? WHERE id=?",[user.role==='admin'&&body.credential_owner==='agency'?'agency':'client',credentialId,now,id]);
    else await db.execute("INSERT INTO website_integrations (id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,settings_json,created_at,updated_at) VALUES (?,?,?,'email','gmail_smtp',?,'external','connected',?,'{}',?,?)",[id,clientId,websiteId,user.role==='admin'&&body.credential_owner==='agency'?'agency':'client',credentialId,now,now]);
    let websiteConfig:any={};try{websiteConfig=JSON.parse(site.config_json||'{}')}catch{};websiteConfig.notification_email=email;await db.execute('UPDATE websites SET config_json=?,updated_at=? WHERE id=? AND client_id=?',[JSON.stringify(websiteConfig),now,websiteId,clientId]);
    await logAuditEvent(db,user.id,clientId,'GMAIL_EMAIL_CONNECTED','WEBSITE_INTEGRATION',id,{website_id:websiteId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,message:'Gmail connected and test email accepted.',email,credential_id:credentialId});
  });

  app.get('/api/integrations/credentials', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const requestedClient = c.req.query('client_id');
    const clientId = user.role === 'admin' ? requestedClient : user.client_id;
    if (!clientId) return c.json({credentials:[]});
    if (user.role === 'client' && requestedClient && requestedClient !== user.client_id) return c.json({error:'Forbidden'},403);
    const websiteId = c.req.query('website_id') || null;
    if (websiteId) {
      const website = await db.queryFirst('SELECT id,client_id FROM websites WHERE id = ?', [websiteId]);
      if (!website || website.client_id !== clientId) return c.json({error:'Not Found',message:'Website not found for this client.'},404);
    }
    const rows = await db.query<any>(
      `SELECT id,client_id,website_id,provider,provider_key,label,credential_owner,connection_method,connection_status,created_at,updated_at,last_used_at
       FROM client_integration_credentials WHERE client_id = ? AND revoked_at IS NULL
       AND (? IS NULL OR website_id = ? OR website_id IS NULL) ORDER BY updated_at DESC`,
      [clientId, websiteId, websiteId]
    );
    return c.json({credentials:rows.map((row:any)=>({...row,provider:canonicalCredentialProvider(row)}))});
  });

  app.post('/api/integrations/credentials', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const body = await c.req.json().catch(() => ({}));
    const provider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
    const storedProvider = databaseProvider(provider);
    const label = typeof body.label === 'string' ? body.label.trim().slice(0,80) : '';
    const credentialPayload = body.api_credentials && typeof body.api_credentials === 'object' && !Array.isArray(body.api_credentials) ? body.api_credentials : null;
    const providerDefinition=INTEGRATION_CATALOG.find(item=>item.id===provider);
    const secret = credentialPayload ? JSON.stringify(credentialPayload) : (typeof body.api_key === 'string' ? body.api_key.trim() : '');
    const credentialOwner = user.role === 'admin' && body.credential_owner === 'agency' ? 'agency' : 'client';
    const connectionMethod = ['api_key','oauth','delegated'].includes(body.connection_method) ? body.connection_method : 'api_key';
    if (!PROVIDERS.has(provider) || !label || !secret || secret.length > 24000) return c.json({error:'Validation Error',message:'Provide a supported provider, label, and credential fields under 24 KB.'},400);
    if(providerDefinition){
      if(user.role!=='admin'&&providerDefinition.agencySetupOnly)return c.json({error:'Agency Setup Required',message:'This provider must be configured by the agency.'},403);
      if(user.role!=='admin'){const policy=await db.queryFirst('SELECT client_credentials_allowed FROM integration_provider_catalogue WHERE provider=?',[provider]);if(policy&&Number(policy.client_credentials_allowed)!==1)return c.json({error:'Client Credentials Disabled',message:'The agency requires this provider to be connected with agency-managed credentials. Contact the agency.'},403);}
      if(!credentialPayload)return c.json({error:'Provider Credential Schema Required',message:'Submit provider-specific fields in api_credentials.'},400);
      const missing=providerDefinition.credentialFields.filter(field=>field.required!==false&&!String(credentialPayload[field.id]??'').trim());
      if(missing.length)return c.json({error:'Missing Credential Fields',message:'Complete: '+missing.map(field=>field.label).join(', ')},400);
      if(provider==='google_business_profile'){
        const access=String(credentialPayload.oauth_access_token||'').trim();
        const refresh=String(credentialPayload.oauth_refresh_token||'').trim();
        const oauthClient=String(credentialPayload.oauth_client_id||'').trim();
        const oauthSecret=String(credentialPayload.oauth_client_secret||'').trim();
        if(!access&&!(refresh&&oauthClient&&oauthSecret))return c.json({error:'Missing OAuth Credentials',message:'Provide an OAuth access token, or all three refresh-token fields: OAuth Refresh Token, OAuth Client ID and OAuth Client Secret.'},400);
      }
      const allowed=new Set(providerDefinition.credentialFields.map(field=>field.id));
      if(Object.keys(credentialPayload).some(key=>!allowed.has(key)))return c.json({error:'Unexpected Credential Field',message:'Only the listed provider-specific fields are accepted.'},400);
    }
    const clientId = user.role === 'admin' ? String(body.client_id || '') : String(user.client_id || '');
    if (!clientId) return c.json({error:'Validation Error',message:'A client must be selected.'},400);
    const client = await db.queryFirst('SELECT id FROM clients WHERE id = ?', [clientId]);
    if (!client) return c.json({error:'Not Found',message:'Client not found.'},404);
    if (user.role === 'client' && clientId !== user.client_id) return c.json({error:'Forbidden'},403);
    const websiteId = body.website_id ? String(body.website_id) : null;
    if (websiteId) {
      const website = await db.queryFirst('SELECT id,client_id FROM websites WHERE id = ?', [websiteId]);
      if (!website || website.client_id !== clientId) return c.json({error:'Validation Error',message:'Website does not belong to this client.'},400);
    }
    let sealed;
    try { sealed = await encryptSecret(secret,c.env); }
    catch (error:any) { return c.json({error:'Credential Vault Not Ready',message:error.message},503); }
    const id = 'cred-' + crypto.randomUUID();
    const now = new Date().toISOString();
    await db.execute(
      'INSERT INTO client_integration_credentials (id,client_id,website_id,provider,provider_key,label,encrypted_value,iv,created_by,created_at,updated_at,credential_owner,connection_method,connection_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id,clientId,websiteId,storedProvider,provider,label,sealed.encrypted_value,sealed.iv,user.id,now,now,credentialOwner,connectionMethod,'stored']
    );
    await logAuditEvent(db,user.id,clientId,'INTEGRATION_CREDENTIAL_CREATED','INTEGRATION_CREDENTIAL',id,{provider,label,website_id:websiteId,credential_owner:credentialOwner,connection_method:connectionMethod},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,credential:{id,provider,label,website_id:websiteId,credential_owner:credentialOwner,connection_method:connectionMethod,connection_status:'stored',created_at:now},message:'Credential encrypted and stored. Its value cannot be viewed again.'},201);
  });

  app.delete('/api/integrations/credentials/:id', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const row = await db.queryFirst('SELECT * FROM client_integration_credentials WHERE id = ? AND revoked_at IS NULL',[c.req.param('id')]);
    if (!row) return c.json({error:'Not Found',message:'Credential not found.'},404);
    if (user.role === 'client' && row.client_id !== user.client_id) return c.json({error:'Forbidden'},403);
    const now = new Date().toISOString();
    await db.execute('UPDATE client_integration_credentials SET revoked_at = ?, updated_at = ? WHERE id = ?',[now,now,row.id]);
    await logAuditEvent(db,user.id,row.client_id,'INTEGRATION_CREDENTIAL_REVOKED','INTEGRATION_CREDENTIAL',row.id,{provider:row.provider},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true});
  });
  app.get('/api/integrations/config', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),clientId=user.role==='admin'?String(c.req.query('client_id')||''):String(user.client_id||''),websiteId=String(c.req.query('website_id')||'');
    if(!clientId||!websiteId)return c.json({error:'Validation Error',message:'Select a client and website.'},400);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    return c.json({integrations:await db.query('SELECT id,feature,provider,credential_owner,mode,status,credential_id,settings_json,updated_at FROM website_integrations WHERE client_id=? AND website_id=? ORDER BY feature',[clientId,websiteId])});
  });

  app.put('/api/integrations/config', requireAuth, async c => {
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB);
    const clientId=user.role==='admin'?String(body.client_id||''):String(user.client_id||''),websiteId=String(body.website_id||''),feature=String(body.feature||''),mode=body.mode==='external'?'external':'native';
    const provider=typeof body.provider==='string'?body.provider.trim().slice(0,80):'nexus_native';
    const owner=body.credential_owner==='agency'?'agency':'client';
    const credentialId=typeof body.credential_id==='string'&&body.credential_id?body.credential_id:null;
    const settings=body.settings_json&&typeof body.settings_json==='object'&&!Array.isArray(body.settings_json)?body.settings_json:{};
    const settingsJson=JSON.stringify(settings);if(settingsJson.length>4096)return c.json({error:'Validation Error',message:'Integration settings must be under 4 KB.'},400);
    if(!clientId||!websiteId||!FEATURES.has(feature))return c.json({error:'Validation Error',message:'Choose a client, website and supported feature.'},400);
    if(mode==='external'&&NATIVE_FEATURES.has(feature))return c.json({error:'Novel Native Feature',message:'This feature is provided by Novel natively. External provider selection is not available for it.'},409);
    if(mode==='external'&&(EXTERNAL_FEATURES as readonly string[]).includes(feature)){
      const catalogueItem=INTEGRATION_CATALOG.find(item=>item.id===provider&&item.feature===feature);
      if(!catalogueItem)return c.json({error:'Unsupported Provider',message:'Choose a provider listed for this feature.'},400);
      if(user.role!=='admin'&&catalogueItem.agencySetupOnly&&owner!=='agency')return c.json({error:'Agency Setup Required',message:'This provider requires agency-managed credentials. Select agency-managed ownership and the agency will connect it.'},403);
      if(user.role!=='admin'){
        const enabled=await db.queryFirst('SELECT enabled FROM integration_provider_catalogue WHERE provider=?',[provider]);
        if(enabled&&Number(enabled.enabled)!==1)return c.json({error:'Provider Unavailable',message:'The agency has disabled this provider. Choose another available provider.'},409);
      }
    }
    if(mode==='native'&&!NATIVE_FEATURES.has(feature))return c.json({error:'Built-in Feature Unavailable',message:'This capability is not yet implemented as a NexusWeb built-in module. Connect a compatible external API provider or leave it unconfigured.'},409);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    if(mode==='external'&&!credentialId&&!(user.role==='client'&&owner==='agency'))return c.json({error:'Credential Required',message:'Client-owned external providers require a credential. For agency-managed credentials, select agency ownership and the agency will attach its vault credential.'},400);
    let actualOwner=owner;
    if(credentialId){
      const credential=await db.queryFirst('SELECT id,client_id,website_id,provider,provider_key,revoked_at,connection_status,credential_owner FROM client_integration_credentials WHERE id=?',[credentialId]);
      if(!credential||credential.client_id!==clientId||credential.revoked_at||(credential.website_id&&credential.website_id!==websiteId))return c.json({error:'Invalid Credential',message:'The selected credential is not available to this client and website.'},400);
      if(canonicalCredentialProvider(credential)!==provider)return c.json({error:'Credential Provider Mismatch',message:'Select a credential belonging to the configured provider.'},400);
      actualOwner=credential.credential_owner==='agency'?'agency':'client';
    }
    if(credentialId){
      const credentialKind=['booking','email','sms','payments','maps','analytics'].includes(feature)?feature:'other';
      await db.execute('UPDATE client_integration_credentials SET integration_kind=? WHERE id=?',[credentialKind,credentialId]);
    }
    const existing=await db.queryFirst('SELECT id FROM website_integrations WHERE website_id=? AND feature=?',[websiteId,feature]);
    const id=existing?.id||'int-'+crypto.randomUUID(),now=new Date().toISOString(),integrationStatus=mode==='native'?'connected':!credentialId?'pending_authorization':((await db.queryFirst('SELECT connection_status FROM client_integration_credentials WHERE id=?',[credentialId]))?.connection_status==='connected')?'connected':'not_connected';
    if(existing)await db.execute('UPDATE website_integrations SET provider=?,credential_owner=?,mode=?,status=?,credential_id=?,settings_json=?,updated_at=? WHERE id=?',[provider,actualOwner,mode,integrationStatus,credentialId,settingsJson,now,id]);
    else await db.execute('INSERT INTO website_integrations (id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,settings_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,clientId,websiteId,feature,provider,actualOwner,mode,integrationStatus,credentialId,settingsJson,now,now]);
    await logAuditEvent(db,user.id,clientId,'WEBSITE_INTEGRATION_CONFIGURED','WEBSITE_INTEGRATION',id,{feature,provider,mode,credential_owner:actualOwner},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,integration:{id,feature,provider,credential_owner:actualOwner,mode,status:integrationStatus,credential_id:credentialId}});
  });

  app.get('/api/integrations/agent-permissions',requireAuth,async c=>{
    const user=c.get('user'),db=getDb(c.env?.DB),clientId=user.role==='admin'?String(c.req.query('client_id')||''):String(user.client_id||''),websiteId=String(c.req.query('website_id')||'');
    if(!clientId||!websiteId)return c.json({error:'Validation Error'},400);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    return c.json({permissions:await db.query('SELECT integration_id,can_read_metadata,can_execute_actions FROM integration_agent_permissions WHERE client_id=? AND website_id=?',[clientId,websiteId])});
  });

  app.put('/api/integrations/agent-permission', requireAuth, async c => {
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB);
    const clientId=user.role==='admin'?String(body.client_id||''):String(user.client_id||''),websiteId=String(body.website_id||''),integrationId=String(body.integration_id||'');
    if(!clientId||!websiteId||!integrationId)return c.json({error:'Validation Error'},400);
    const integration=await db.queryFirst('SELECT id FROM website_integrations WHERE id=? AND client_id=? AND website_id=?',[integrationId,clientId,websiteId]);
    if(!integration||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    const read=body.can_read_metadata===true?1:0,execute=body.can_execute_actions===true?1:0,now=new Date().toISOString();
    const prior=await db.queryFirst('SELECT id FROM integration_agent_permissions WHERE website_id=? AND integration_id=?',[websiteId,integrationId]);
    if(prior)await db.execute('UPDATE integration_agent_permissions SET can_read_metadata=?,can_execute_actions=?,updated_at=? WHERE id=?',[read,execute,now,prior.id]);
    else await db.execute('INSERT INTO integration_agent_permissions (id,client_id,website_id,integration_id,can_read_metadata,can_execute_actions,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',['perm-'+crypto.randomUUID(),clientId,websiteId,integrationId,read,execute,now,now]);
    await logAuditEvent(db,user.id,clientId,'AGENT_INTEGRATION_PERMISSION_UPDATED','INTEGRATION_AGENT_PERMISSION',integrationId,{can_read_metadata:!!read,can_execute_actions:!!execute},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,can_read_metadata:!!read,can_execute_actions:!!execute});
  });


  // Tenant-scoped client website monitoring. Reports only recorded events and
  // native business activity; it does not claim synthetic uptime or page views.
  app.get('/api/portal/websites/:id/monitoring', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),websiteId=c.req.param('id');
    const site=await db.queryFirst<any>('SELECT id,client_id,name,status,preview_url,slug,updated_at FROM websites WHERE id=?',[websiteId]);
    if(!site || (user.role!=='admin' && site.client_id!==user.client_id)) return c.json({error:'Not Found',message:'Website not found.'},404);
    const since=new Date(Date.now()-30*24*60*60*1000).toISOString();
    const [usage,sms,failures,bookings,enquiries,estimates,integrations,recent] = await Promise.all([
      db.queryFirst<any>('SELECT COUNT(*) AS total, SUM(CASE WHEN status=\'success\' THEN 1 ELSE 0 END) AS successful FROM integration_usage_events WHERE client_id=? AND website_id=? AND created_at>=?',[site.client_id,site.id,since]),
      db.queryFirst<any>("SELECT COUNT(*) AS total, SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) AS successful FROM integration_usage_events WHERE client_id=? AND website_id=? AND feature='sms' AND created_at>=?",[site.client_id,site.id,since]),
      db.queryFirst<any>("SELECT COUNT(*) AS total FROM integration_usage_events WHERE client_id=? AND website_id=? AND status IN ('error','denied') AND created_at>=?",[site.client_id,site.id,since]),
      db.queryFirst<any>('SELECT COUNT(*) AS total, SUM(CASE WHEN status=\'new\' THEN 1 ELSE 0 END) AS pending FROM website_bookings WHERE client_id=? AND website_id=? AND created_at>=?',[site.client_id,site.id,since]),
      db.queryFirst<any>('SELECT COUNT(*) AS total, SUM(CASE WHEN status=\'new\' THEN 1 ELSE 0 END) AS pending FROM website_enquiries WHERE client_id=? AND website_id=? AND created_at>=?',[site.client_id,site.id,since]),
      db.queryFirst<any>('SELECT COUNT(*) AS total, SUM(CASE WHEN status IN (\'new\',\'reviewing\') THEN 1 ELSE 0 END) AS pending FROM website_estimates WHERE client_id=? AND website_id=? AND created_at>=?',[site.client_id,site.id,since]),
      db.query<any>('SELECT feature,provider,credential_owner,mode,status,updated_at FROM website_integrations WHERE client_id=? AND website_id=? ORDER BY feature',[site.client_id,site.id]),
      db.query<any>('SELECT provider,feature,action,status,http_status,latency_ms,error_code,created_at FROM integration_usage_events WHERE client_id=? AND website_id=? ORDER BY created_at DESC LIMIT 8',[site.client_id,site.id])
    ]);
    return c.json({
      website:{id:site.id,name:site.name,status:site.status,preview_url:site.preview_url,slug:site.slug,updated_at:site.updated_at},
      period_days:30,
      activity:{api_calls:Number(usage?.total||0),successful_calls:Number(usage?.successful||0),failed_calls:Number(failures?.total||0),sms_sent:Number(sms?.successful||0),sms_attempts:Number(sms?.total||0),bookings:Number(bookings?.total||0),pending_bookings:Number(bookings?.pending||0),enquiries:Number(enquiries?.total||0),pending_enquiries:Number(enquiries?.pending||0),estimates:Number(estimates?.total||0),pending_estimates:Number(estimates?.pending||0)},
      integrations,
      recent_activity:recent
    });
  });

}
