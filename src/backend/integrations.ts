import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import crypto from 'node:crypto';

const PROVIDERS = new Set(['google_business_profile','google_maps','google_analytics','meta','stripe','other']);
const FEATURES = new Set(['booking','email','sms','payments','maps','analytics','chat','other']);
const encoder = new TextEncoder();
const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));

async function encryptionKey(env: any): Promise<CryptoKey> {
  // Derive a dedicated vault key from an existing high-entropy Worker secret.
  // HKDF domain separation prevents reuse of RATE_LIMIT_SECRET directly as an AES key.
  const root = String(env?.RATE_LIMIT_SECRET || '');
  if (root.length < 32) throw new Error('RATE_LIMIT_SECRET must contain at least 32 characters before the credential vault can be used.');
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
  const key = await encryptionKey(env);
  const decrypted = await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(record.iv)}, key, fromB64(record.encrypted_value));
  return new TextDecoder().decode(decrypted);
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

export function registerIntegrationRoutes(app: Hono<Env>) {
  app.post('/api/integrations/credentials/:id/test', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const row = await db.queryFirst<any>('SELECT * FROM client_integration_credentials WHERE id = ? AND revoked_at IS NULL', [c.req.param('id')]);
    if (!row) return c.json({error:'Not Found',message:'Credential not found.'},404);
    try {
      const value = await decryptSecret(row,c.env);
      if (!value) return c.json({success:false,message:'Credential could not be decrypted.'},503);
      await db.execute('UPDATE client_integration_credentials SET last_used_at = ? WHERE id = ?', [new Date().toISOString(),row.id]);
      return c.json({success:true,message:'Credential encryption and server-side decryption verified. Provider acceptance has not been tested.'});
    } catch { return c.json({success:false,message:'Credential decryption failed. Check the vault encryption secret.'},503); }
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
      const website = await db.queryFirst<any>('SELECT id,client_id FROM websites WHERE id = ?', [websiteId]);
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
    const client = await db.queryFirst<any>('SELECT id FROM clients WHERE id = ?', [clientId]);
    if (!client) return c.json({error:'Not Found',message:'Client not found.'},404);
    if (user.role === 'client' && clientId !== user.client_id) return c.json({error:'Forbidden'},403);
    const websiteId = body.website_id ? String(body.website_id) : null;
    if (websiteId) {
      const website = await db.queryFirst<any>('SELECT id,client_id FROM websites WHERE id = ?', [websiteId]);
      if (!website || website.client_id !== clientId) return c.json({error:'Validation Error',message:'Website does not belong to this client.'},400);
    }
    let sealed;
    try { sealed = await encryptSecret(secret,c.env); }
    catch (error:any) { return c.json({error:'Credential Vault Not Ready',message:error.message},503); }
    const id = 'cred-' + crypto.randomUUID();
    const now = new Date().toISOString();
    await db.execute(
      'INSERT INTO client_integration_credentials (id,client_id,website_id,provider,label,encrypted_value,iv,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [id,clientId,websiteId,provider,label,sealed.encrypted_value,sealed.iv,user.id,now,now]
    );
    await logAuditEvent(db,user.id,clientId,'INTEGRATION_CREDENTIAL_CREATED','INTEGRATION_CREDENTIAL',id,{provider,label,website_id:websiteId,credential_owner:credentialOwner,connection_method:connectionMethod},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,credential:{id,provider,label,website_id:websiteId,credential_owner:credentialOwner,connection_method:connectionMethod,connection_status:'connected',created_at:now},message:'Credential encrypted and stored. Its value cannot be viewed again.'},201);
  });

  app.delete('/api/integrations/credentials/:id', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const row = await db.queryFirst<any>('SELECT * FROM client_integration_credentials WHERE id = ? AND revoked_at IS NULL',[c.req.param('id')]);
    if (!row) return c.json({error:'Not Found',message:'Credential not found.'},404);
    if (user.role === 'client' && row.client_id !== user.client_id) return c.json({error:'Forbidden'},403);
    const now = new Date().toISOString();
    await db.execute('UPDATE client_integration_credentials SET revoked_at = ?, updated_at = ? WHERE id = ?',[now,now,row.id]);
    await logAuditEvent(db,user.id,row.client_id,'INTEGRATION_CREDENTIAL_REVOKED','INTEGRATION_CREDENTIAL',row.id,{provider:row.provider},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true});
  });
}
