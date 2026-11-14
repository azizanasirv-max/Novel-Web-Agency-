import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import crypto from 'node:crypto';
import { verifyProviderConnection, executeProviderAction } from './providerAdapters';

const PROVIDERS = new Set(['google_business_profile','google_maps','google_analytics','meta','stripe','other']);
const FEATURES = new Set(['booking','email','sms','payments','maps','analytics','chat','other']);
const encoder = new TextEncoder();
const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));

async function encryptionKey(env: any): Promise<CryptoKey> {
  // Use a dedicated high-entropy secret for credential encryption, isolated from rate-limit signing.
  const root = String(env?.CREDENTIALS_ENCRYPTION_KEY || '');
  if (root.length < 32) throw new Error('CREDENTIALS_ENCRYPTION_KEY must contain at least 32 characters before the credential vault can be used.');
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
     WHERE client_id = ? AND provider = ? AND revoked_at IS NULL
       AND (website_id = ? OR website_id IS NULL)
     ORDER BY CASE WHEN website_id = ? THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
    [clientId, provider, websiteId || null, websiteId || null]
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

export function registerIntegrationRoutes(app: Hono<Env>) {
  app.post('/api/integrations/credentials/:id/test', requireAdmin, async c => {
    const db=getDb(c.env?.DB),row=await db.queryFirst('SELECT * FROM client_integration_credentials WHERE id=? AND revoked_at IS NULL',[c.req.param('id')]);
    if(!row)return c.json({error:'Not Found',message:'Credential not found.'},404);
    const integration=await db.queryFirst('SELECT * FROM website_integrations WHERE credential_id=? AND client_id=? ORDER BY updated_at DESC LIMIT 1',[row.id,row.client_id]);
    if(!integration)return c.json({success:false,provider_verified:false,message:'Credential is stored but is not assigned to a website feature.'},409);
    const started=Date.now();
    try{
      const secret=await decryptSecret(row,c.env),result=await verifyProviderConnection(integration.feature,integration.provider,secret),now=new Date().toISOString();
      await db.execute('UPDATE client_integration_credentials SET last_used_at=?,connection_status=? WHERE id=?',[now,result.ok?'connected':'error',row.id]);
      await db.execute('UPDATE website_integrations SET status=?,updated_at=? WHERE id=?',[result.ok?'connected':'error',now,integration.id]);
      await recordUsage(db,{client_id:row.client_id,website_id:integration.website_id,integration_id:integration.id,credential_id:row.id,provider:result.provider,feature:integration.feature,action:'connection_test',status:result.ok?'success':'error',http_status:result.httpStatus,latency_ms:Date.now()-started,error_code:result.ok?null:'provider_verification_failed'});
      return c.json({success:result.ok,provider_verified:result.ok,message:result.message,provider:result.provider,latency_ms:Date.now()-started});
    }catch{return c.json({success:false,provider_verified:false,message:'Credential decryption or provider verification failed. Check the vault key and provider configuration.'},503);}
  });
  app.post('/api/integrations/oauth/stripe/start',requireAuth,async c=>{
    const user=c.get('user'),body=await c.req.json().catch(()=>({})),db=getDb(c.env?.DB);
    const clientId=user.role==='admin'?String(body.client_id||''):String(user.client_id||''),websiteId=String(body.website_id||''),feature=String(body.feature||'payments'),owner=body.credential_owner==='agency'?'agency':'client';
    if(!clientId||!websiteId||feature!=='payments')return c.json({error:'Validation Error',message:'Select a client, website and payments feature.'},400);
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    const clientIdSecret=String(c.env?.STRIPE_CONNECT_CLIENT_ID||'');if(!clientIdSecret)return c.json({error:'OAuth Not Configured',message:'Set STRIPE_CONNECT_CLIENT_ID before connecting Stripe accounts.'},503);
    const state=randomHex(),stateHash=await sha256(state),now=new Date(),expires=new Date(now.getTime()+10*60*1000).toISOString();
    await db.execute('INSERT INTO integration_oauth_states_v2(id,state_hash,client_id,website_id,feature,credential_owner,provider,created_by,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',['oauth-'+crypto.randomUUID(),stateHash,clientId,websiteId,feature,owner,'stripe',user.id,expires,now.toISOString()]);
    const redirect=(c.env?.APP_URL||new URL(c.req.url).origin).replace(/\/+$/,'')+'/api/integrations/oauth/stripe/callback';
    const url=new URL('https://connect.stripe.com/oauth/authorize');url.searchParams.set('response_type','code');url.searchParams.set('client_id',clientIdSecret);url.searchParams.set('scope','read_write');url.searchParams.set('state',state);url.searchParams.set('redirect_uri',redirect);
    return c.json({authorization_url:url.toString(),expires_at:expires});
  });
  app.get('/api/integrations/oauth/stripe/callback',async c=>{
    const db=getDb(c.env?.DB),state=String(c.req.query('state')||''),code=String(c.req.query('code')||''),error=String(c.req.query('error')||'');
    if(error||!state||!code)return c.html('<h1>Stripe connection not completed</h1><p>Return to NexusWeb and try again.</p>',400);
    const stateHash=await sha256(state),row=await db.queryFirst('SELECT * FROM integration_oauth_states_v2 WHERE state_hash=? AND used_at IS NULL AND expires_at>?',[stateHash,new Date().toISOString()]);
    if(!row)return c.html('<h1>Invalid or expired authorization</h1><p>Start a new connection from NexusWeb.</p>',400);
    const now=new Date().toISOString(),consumed=await db.execute('UPDATE integration_oauth_states_v2 SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?',[now,row.id,now]);if(!consumed.changes)return c.html('<h1>Authorization already used</h1><p>Start a new connection from NexusWeb.</p>',409);
    const clientSecret=String(c.env?.STRIPE_CONNECT_CLIENT_SECRET||'');if(!clientSecret)return c.html('<h1>Stripe OAuth is not configured</h1><p>Contact the agency administrator.</p>',503);
    const redirect=(c.env?.APP_URL||new URL(c.req.url).origin).replace(/\/+$/,'')+'/api/integrations/oauth/stripe/callback';
    const form=new URLSearchParams({grant_type:'authorization_code',code,client_secret:clientSecret,redirect_uri:redirect});
    const response=await fetch('https://connect.stripe.com/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form.toString()});
    const token:any=await response.json().catch(()=>({}));
    if(!response.ok||!token.access_token)return c.html('<h1>Stripe authorization failed</h1><p>Return to NexusWeb and review the Stripe connection diagnostics.</p>',502);
    const sealed=await encryptSecret(JSON.stringify(token),c.env),credentialId='cred-'+crypto.randomUUID(),createdAt=new Date().toISOString();
    await db.execute('INSERT INTO client_integration_credentials(id,client_id,website_id,provider,label,encrypted_value,iv,created_by,created_at,updated_at,credential_owner,connection_method,integration_kind,connection_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[credentialId,row.client_id,row.website_id,'stripe','Stripe Connect · '+String(token.stripe_user_id||'account'),sealed.encrypted_value,sealed.iv,row.created_by,createdAt,createdAt,row.credential_owner,'oauth','payments','connected']);
    const existing=await db.queryFirst('SELECT id FROM website_integrations WHERE website_id=? AND feature=?',[row.website_id,'payments']),integrationId=existing?.id||'int-'+crypto.randomUUID();
    if(existing)await db.execute("UPDATE website_integrations SET provider='Stripe',credential_owner=?,mode='external',status='connected',credential_id=?,updated_at=? WHERE id=?",[row.credential_owner,credentialId,createdAt,integrationId]);
    else await db.execute("INSERT INTO website_integrations(id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,created_at,updated_at) VALUES(?,?,?,'payments','Stripe',?,'external','connected',?,?,?)",[integrationId,row.client_id,row.website_id,row.credential_owner,credentialId,createdAt,createdAt]);
    await logAuditEvent(db,row.created_by,row.client_id,'STRIPE_CONNECT_OAUTH_COMPLETED','WEBSITE_INTEGRATION',integrationId,{website_id:row.website_id,credential_owner:row.credential_owner},null);
    const appUrl=(c.env?.APP_URL||new URL(c.req.url).origin).replace(/\/+$/,'');return c.redirect(appUrl+'/?stripe=connected',302);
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
      `SELECT id,client_id,website_id,provider,label,credential_owner,connection_method,connection_status,created_at,updated_at,last_used_at
       FROM client_integration_credentials WHERE client_id = ? AND revoked_at IS NULL
       AND (? IS NULL OR website_id = ? OR website_id IS NULL) ORDER BY updated_at DESC`,
      [clientId, websiteId, websiteId]
    );
    return c.json({credentials:rows});
  });

  app.post('/api/integrations/credentials', requireAuth, async c => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const provider = typeof body.provider === 'string' ? body.provider : '';
    const label = typeof body.label === 'string' ? body.label.trim().slice(0,80) : '';
    const secret = typeof body.api_key === 'string' ? body.api_key.trim() : '';
    const credentialOwner = body.credential_owner === 'agency' ? 'agency' : 'client';
    const connectionMethod = ['api_key','oauth','delegated'].includes(body.connection_method) ? body.connection_method : 'api_key';
    if (!PROVIDERS.has(provider) || !label || !secret || secret.length > 8192) return c.json({error:'Validation Error',message:'Provide a supported provider, label, and credential under 8 KB.'},400);
    const db = getDb(c.env?.DB);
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
      'INSERT INTO client_integration_credentials (id,client_id,website_id,provider,label,encrypted_value,iv,created_by,created_at,updated_at,credential_owner,connection_method,connection_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id,clientId,websiteId,provider,label,sealed.encrypted_value,sealed.iv,user.id,now,now,credentialOwner,connectionMethod,'stored']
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
    const site=await db.queryFirst('SELECT id,client_id FROM websites WHERE id=?',[websiteId]);
    if(!site||site.client_id!==clientId||(user.role==='client'&&clientId!==user.client_id))return c.json({error:'Forbidden'},403);
    if(mode==='external'&&!credentialId)return c.json({error:'Credential Required',message:'An external provider requires a connected credential. Choose NexusWeb built-in instead if you do not want to connect one.'},400);
    if(credentialId){
      const credential=await db.queryFirst('SELECT id,client_id,website_id,revoked_at,connection_status FROM client_integration_credentials WHERE id=?',[credentialId]);
      if(!credential||credential.client_id!==clientId||credential.revoked_at||(credential.website_id&&credential.website_id!==websiteId))return c.json({error:'Invalid Credential',message:'The selected credential is not available to this client and website.'},400);
    }
    if(credentialId)await db.execute('UPDATE client_integration_credentials SET integration_kind=?,credential_owner=? WHERE id=?',[feature,owner,credentialId]);
    const existing=await db.queryFirst('SELECT id FROM website_integrations WHERE website_id=? AND feature=?',[websiteId,feature]);
    const id=existing?.id||'int-'+crypto.randomUUID(),now=new Date().toISOString(),integrationStatus=mode==='native'?'connected':credentialId&&((await db.queryFirst('SELECT connection_status FROM client_integration_credentials WHERE id=?',[credentialId]))?.connection_status==='connected')?'connected':'not_connected';
    if(existing)await db.execute('UPDATE website_integrations SET provider=?,credential_owner=?,mode=?,status=?,credential_id=?,settings_json=?,updated_at=? WHERE id=?',[provider,owner,mode,integrationStatus,credentialId,settingsJson,now,id]);
    else await db.execute('INSERT INTO website_integrations (id,client_id,website_id,feature,provider,credential_owner,mode,status,credential_id,settings_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,clientId,websiteId,feature,provider,owner,mode,integrationStatus,credentialId,settingsJson,now,now]);
    await logAuditEvent(db,user.id,clientId,'WEBSITE_INTEGRATION_CONFIGURED','WEBSITE_INTEGRATION',id,{feature,provider,mode,credential_owner:owner},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,integration:{id,feature,provider,credential_owner:owner,mode,status:integrationStatus,credential_id:credentialId}});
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

}
