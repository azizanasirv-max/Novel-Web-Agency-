import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { getDb } from './db';
import {
  verifyMagicLink,
  revokeSession,
  logAuditEvent,
  maskEmail,
  SESSION_COOKIE_NAME,
  ADMIN_SESSION_COOKIE_NAME,
  CLIENT_SESSION_COOKIE_NAME,
  generateToken,
  hashToken,
  MAGIC_LINK_EXPIRY_MINUTES,
  SESSION_EXPIRY_DAYS,
  hashAdminPassword,
  secureHashEquals
} from './auth';
import {
  sessionMiddleware,
  requireAuth,
  requireAdmin,
  Env
} from './middleware/authMiddleware';
import {
  VerifyMagicLinkSchema,
  CreateClientSchema,
  CreateWebsiteSchema,
  CreateDomainSchema,
  CreateProspectSchema,
  UpdateProspectSchema,
  CreateProjectSchema,
  CreatePaymentSchema,
  CreateClientRequestSchema,
  UpdateClientRequestSchema,
  CreateServiceSchema,
  UpdateServiceSchema,
  AssignClientServiceSchema,
  UpdateClientServiceSchema,
  UpdateClientStatusSchema,
  UpdateProjectOperationsSchema,
  CreateProjectUpdateSchema
} from '../shared/schemas';
import { Client, Website, Domain, AuditEvent, User, Prospect, Project, Payment, ClientRequest, WebsiteHandover, Service, ClientService, ProjectUpdate } from '../shared/types';
import { checkRateLimit } from './rateLimiter';
import crypto from 'node:crypto';
import { registerOrderRoutes } from './orders';
import { registerProductionEngineRoutes } from './productionEngine';
import { registerIntegrationRoutes, executeConfiguredIntegrationAction } from './integrations';
import { registerMediaRoutes } from './media';
import { registerBookingRoutes } from './booking';
import { registerBusinessOperationsRoutes } from './businessOperations';
import { notifyWebsiteOwner, notifyWebsiteOwnerSms, notifyEnquiryCustomer } from './notifications';
import { registerCallRoutes } from './calls';

async function validPreviewSubmission(db:any,websiteId:string,body:any):Promise<boolean>{
 const buildId=typeof body?.preview_build_id==='string'?body.preview_build_id.slice(0,120):'';
 const key=typeof body?.preview_key==='string'?body.preview_key.slice(0,128):'';
 if(!buildId||!key)return false;
 const build=await db.queryFirst("SELECT preview_token_hash FROM website_builds WHERE id=? AND website_id=? AND status NOT IN ('failed','superseded') AND preview_expires_at>?",[buildId,websiteId,new Date().toISOString()]);
 if(!build?.preview_token_hash)return false;
 return hashToken(key)===build.preview_token_hash;
}

export const app = new Hono<Env>();

/** Resolve the browser-visible origin behind the Express preview proxy or Worker edge. */
function getPublicOrigin(c: any): string {
  const fallback = 'https://novel-web-agency.aziza-naser-et.workers.dev';
  const requestUrl = new URL(c.req.url);
  let candidate = requestUrl.origin;
  // Trust forwarded origin metadata only on the loopback request created by
  // our own Express adapter. Never trust a temporary browser/editor preview host.
  if (requestUrl.hostname === '127.0.0.1' || requestUrl.hostname === 'localhost') {
    const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0].trim();
    const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0].trim().toLowerCase();
    if (forwardedHost && (forwardedProto === 'https' || forwardedProto === 'http')) {
      try { candidate = new URL(`${forwardedProto}://${forwardedHost}`).origin; } catch {}
    }
  }
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && !host.endsWith('.weekend.dev') && !host.endsWith('.googleusercontent.com') && !host.endsWith('.webcontainer-api.io')) return parsed.origin;
  } catch {}
  return fallback;
}

// Apply defensive response headers and prevent auth responses from being cached.
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (c.req.path.startsWith('/api/auth/')) {
    c.header('Cache-Control', 'no-store, max-age=0');
    c.header('Pragma', 'no-cache');
  }
});

// Apply session middleware to all incoming requests
app.use('*', sessionMiddleware);

/**
 * Global Error Handler: Ensure ALL exceptions return a JSON response.
 * Prevents Hono from returning plain text or HTML on unexpected failures.
 */
app.onError((err, c) => {
  console.error('[API_EXCEPTION]', err);
  const status = (err as any).status || 500;
  return c.json({
    error: 'Internal Server Error',
    message: err.message || 'An unexpected server error occurred.',
    status
  }, status);
});

/**
 * Global Not Found Handler: Return JSON 404 for unknown API routes.
 */
app.notFound((c) => {
  return c.json({
    error: 'Not Found',
    message: `API route not found: ${c.req.method} ${c.req.path}`
  }, 404);
});

registerOrderRoutes(app);
registerProductionEngineRoutes(app);
registerIntegrationRoutes(app);
registerMediaRoutes(app);
registerBookingRoutes(app);
registerBusinessOperationsRoutes(app);
registerCallRoutes(app);



/**
 * Determine if current runtime context is production.
 * Evaluates Cloudflare Worker c.env.ENVIRONMENT first, then process.env.NODE_ENV.
 */
export function isProductionEnv(c: { env?: Env['Bindings'] }): boolean {
  // Production is a one-way safety override: a development/preview flag must
  // never downgrade a runtime that is actually deployed with NODE_ENV=production.
  if (c.env?.ENVIRONMENT === 'production') return true;
  if (typeof process !== 'undefined') {
    return process.env?.NODE_ENV === 'production' || process.env?.ENVIRONMENT === 'production';
  }
  return false;
}


// ----------------------------------------------------
// 1. Health & Infrastructure Route
// ----------------------------------------------------
app.get('/api/health', async (c) => {
  const db = getDb(c.env?.DB);
  let dbStatus = 'healthy';
  try {
    await db.queryFirst('SELECT 1');
  } catch (err) {
    dbStatus = 'degraded';
  }

  return c.json({
    status: 'ok',
    service: 'Novel Web Agency API Engine',
    environment: c.env?.ENVIRONMENT || 'development',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
});

/**
 * Diagnostic Ping: Verify API connectivity and method support.
 */
app.get('/api/auth/ping', (c) => c.json({ pong: true, method: 'GET' }));
app.post('/api/auth/ping', (c) => c.json({ pong: true, method: 'POST' }));

/**
 * Administrator password login.
 * The single configured agency admin is provisioned on first successful login.
 * The password is held only as a Worker secret; no plaintext password is stored.
 */
app.post('/api/auth/admin-login', async (c) => {
  const db = getDb(c.env?.DB);
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const adminEmail = (c.env?.ADMIN_EMAIL || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? 'admin@nexusweb.agency' : 'aziza.nasir.v@gmail.com')).trim().toLowerCase();
  const configuredPassword = c.env?.ADMIN_PASSWORD || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' ? process.env?.ADMIN_PASSWORD : undefined);
  const isProd = isProductionEnv(c);
  const rateLimitSecret = c.env?.RATE_LIMIT_SECRET || (typeof process !== 'undefined' ? process.env?.RATE_LIMIT_SECRET : undefined);
  const rateLimitOpts = { secret: rateLimitSecret, isProduction: isProd };
  const clientIp = c.req.header('cf-connecting-ip') || '127.0.0.1';

  if (!configuredPassword) {
    return c.json({ error: 'Service Unavailable', message: 'Administrator sign-in is not configured on this deployment.' }, 503);
  }

  const ipLimit = await checkRateLimit(db, 'admin_login_ip', clientIp, 10, 15 * 60 * 1000, rateLimitOpts);
  const emailLimit = await checkRateLimit(db, 'admin_login_email', email || 'invalid', 8, 15 * 60 * 1000, rateLimitOpts);
  if (!ipLimit.allowed || !emailLimit.allowed) {
    return c.json({ error: 'Too Many Requests', message: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' }, 429);
  }

  if (!email || !password || email !== adminEmail || !secureHashEquals(password, configuredPassword)) {
    return c.json({ error: 'Unauthorized', message: 'The administrator email or password is incorrect.' }, 401);
  }

  let user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [adminEmail]);
  if (user && (user.role !== 'admin' || user.client_id)) {
    return c.json({ error: 'Forbidden', message: 'This email is already assigned to a non-administrator account.' }, 403);
  }

  const now = new Date().toISOString();
  if (!user) {
    const userId = 'user-admin-' + crypto.randomUUID();
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)',
      [userId, adminEmail, 'Novel Web Agency Administrator', 'admin', now, now]
    );
    user = await db.queryFirst<User>('SELECT * FROM users WHERE id = ?', [userId]);
  }
  if (!user) {
    return c.json({ error: 'Internal Server Error', message: 'Administrator account could not be initialized.' }, 500);
  }

  const sessionToken = generateToken();
  const sessionId = 'sess-' + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.execute(
    'INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sessionId, user.id, hashToken(sessionToken), expiresAt, clientIp, c.req.header('user-agent') || null, now]
  );

  setCookie(c, ADMIN_SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: isProd || getPublicOrigin(c).startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_EXPIRY_DAYS * 24 * 60 * 60
  });

  await logAuditEvent(db, user.id, null, 'ADMIN_AUTHENTICATED', 'SESSION', sessionId, null, clientIp);
  return c.json({ success: true, user });
});

// ----------------------------------------------------
// 2. Authentication Routes
// ----------------------------------------------------

/**
 * Redeem a one-time client invitation link and establish a session.
 */
/**
 * Verify Client Invitation Token & Establish Session Cookie
 */
app.post('/api/auth/verify-invitation', async (c) => {
  const db=getDb(c.env?.DB),clientIp=c.req.header('cf-connecting-ip')||'127.0.0.1';
  const isProd=isProductionEnv(c),rateLimitSecret=c.env?.RATE_LIMIT_SECRET||(typeof process!=='undefined'?process.env?.RATE_LIMIT_SECRET:undefined);
  const limit=await checkRateLimit(db,'magic_link_verify_ip',clientIp,20,60000,{secret:rateLimitSecret,isProduction:isProd});
  if(!limit.allowed)return c.json({error:'Too Many Requests',message:'Too many sign-in attempts. Please wait before retrying.'},429);
  const body=await c.req.json().catch(()=>({})),parse=VerifyMagicLinkSchema.safeParse(body);
  if(!parse.success)return c.json({error:'Validation Error',details:parse.error.format()},400);
  const rawToken=parse.data.token,tokenHash=hashToken(rawToken),now=new Date().toISOString();
  const permanent=await db.queryFirst<any>(
    'SELECT a.id,a.client_id,a.user_id FROM client_portal_access a JOIN users u ON u.id=a.user_id JOIN clients cl ON cl.id=a.client_id WHERE a.token_hash=? AND a.revoked_at IS NULL AND u.role=? AND u.client_id=a.client_id AND cl.status=?',
    [tokenHash,'client','active']);
  let user:any=null,session:any=null,cookieValue='';
  if(permanent){
    user=await db.queryFirst<User>('SELECT * FROM users WHERE id=? AND role=? AND client_id=?',[permanent.user_id,'client',permanent.client_id]);
    if(user){
      cookieValue=generateToken();const sessionId='sess-'+crypto.randomUUID();
      const sessionExpiresAt=new Date(Date.now()+SESSION_EXPIRY_DAYS*24*60*60*1000).toISOString();
      await db.execute('INSERT INTO sessions(id,user_id,token,expires_at,ip_address,user_agent,created_at) VALUES(?,?,?,?,?,?,?)',[sessionId,user.id,hashToken(cookieValue),sessionExpiresAt,clientIp,c.req.header('user-agent')||null,now]);
      session={id:sessionId,expires_at:sessionExpiresAt};
      await db.execute('UPDATE client_portal_access SET last_used_at=? WHERE id=?',[now,permanent.id]);
    }
  } else {
    const auth=await verifyMagicLink(db,rawToken,clientIp,c.req.header('user-agent')||null);
    if(auth&&auth.user.role==='client'){user=auth.user;session=auth.session;cookieValue=auth.cookieValue;}
  }
  if(!user||!session||user.role!=='client'||!user.client_id)return c.json({error:'Invalid or Expired Link',message:'This client access link is invalid, expired or has been revoked. Ask the agency to issue a new link.'},400);
  setCookie(c,CLIENT_SESSION_COOKIE_NAME,cookieValue,{httpOnly:true,secure:isProd||getPublicOrigin(c).startsWith('https://'),sameSite:'Lax',path:'/',maxAge:SESSION_EXPIRY_DAYS*24*60*60});
  await logAuditEvent(db,user.id,user.client_id,'USER_AUTHENTICATED','SESSION',session.id,{role:'client',access_method:permanent?'permanent_portal_link':'legacy_invitation'},clientIp);
  return c.json({success:true,user});
});

/**
 * Get Current User Session
 */
app.get('/api/auth/session', requireAuth, async (c) => {
  const user = c.get('user');
  const session = c.get('session');
  const db = getDb(c.env?.DB);

  let client: Client | null = null;
  if (user.client_id) {
    client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [user.client_id]);
  }

  return c.json({
    authenticated: true,
    user,
    session: session ? {
      id: session.id,
      expires_at: session.expires_at,
      created_at: session.created_at
    } : null,
    client
  });
});

/**
 * Logout Session
 */
app.post('/api/auth/logout', requireAuth, async (c) => {
  const session = c.get('session'); const user = c.get('user'); const db = getDb(c.env?.DB);
  if (session) await revokeSession(db, session.token);
  const secure = isProductionEnv(c) || getPublicOrigin(c).startsWith('https://');
  deleteCookie(c, user.role === 'admin' ? ADMIN_SESSION_COOKIE_NAME : CLIENT_SESSION_COOKIE_NAME, { path: '/', secure });
  await logAuditEvent(db, user.id, user.client_id, 'USER_LOGGED_OUT', 'SESSION', session?.id || null, null, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, message: 'Logged out successfully', role: user.role });
});

// ----------------------------------------------------
// ----------------------------------------------------
// 3. Admin API Routes (Protected: Admin Role Only)
// ----------------------------------------------------
app.get('/api/admin/clients', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const clients = await db.query<Client>('SELECT * FROM clients ORDER BY created_at DESC');

  // Attach count of websites per client
  const websites = await db.query<{ client_id: string; cnt: number }>(
    'SELECT client_id, COUNT(*) as cnt FROM websites GROUP BY client_id'
  );
  const countsMap = new Map(websites.map((w) => [w.client_id, w.cnt]));

  const clientsWithStats = clients.map((cl) => ({
    ...cl,
    website_count: countsMap.get(cl.id) || 0
  }));

  return c.json({ clients: clientsWithStats });
});

/**
 * Admin: Create New Client Tenant & Provision Client User
 */
app.post('/api/admin/clients', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  const { name, company, contact_email, service_scope, onboarding } = parse.data;
  const email = contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (existingUser && (existingUser.role !== 'client' || existingUser.client_id)) {
    return c.json({ error: 'Conflict', message: 'This email already belongs to an existing account. A client account cannot be reassigned to another tenant.' }, 409);
  }

  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);
  if (existingClient) return c.json({ error: 'Conflict', message: 'A client with this contact email already exists.' }, 409);

  const now = new Date().toISOString();
  const clientId = 'client-' + crypto.randomUUID();
  const userId = existingUser?.id || 'user-client-' + crypto.randomUUID();
  await db.execute(
    'INSERT INTO clients (id, name, company, contact_email, status, onboarding_stage, payment_stage, service_scope, business_profile_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [clientId, name, company, email, 'active', 'onboarding', 'not_started', service_scope, JSON.stringify(onboarding || {}), now, now]
  );
  if (existingUser) {
    await db.execute('UPDATE users SET name = ?, client_id = ?, updated_at = ? WHERE id = ? AND role = ? AND client_id IS NULL',
      [name, clientId, now, existingUser.id, 'client']);
  } else {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, email, name, 'client', clientId, now, now]
    );
  }

  // Create the delivery record at onboarding, so the client has one clear ETA
  // instead of an empty progress tracker. The admin sets working days from scope/budget.
  const requestedDays=Number((onboarding as any)?.estimated_delivery_days);
  const deliveryDays=Number.isInteger(requestedDays)&&requestedDays>=1&&requestedDays<=90?requestedDays:null;
  let dueDate:string|null=null;
  if(deliveryDays){
    const cursor=new Date(now);
    let remaining=deliveryDays;
    while(remaining>0){cursor.setUTCDate(cursor.getUTCDate()+1);const weekday=cursor.getUTCDay();if(weekday!==0&&weekday!==6)remaining--;}
    dueDate=cursor.toISOString().slice(0,10);
  }
  const projectId='project-'+crypto.randomUUID();
  const depositVerified=String((onboarding as any)?.deposit_status||'')==='verified';
  await db.execute(
    'INSERT INTO projects (id,client_id,website_id,name,status,setup_payment_status,due_date,created_at,updated_at) VALUES (?,?,NULL,?,?,?,?,?,?)',
    [projectId,clientId,company+' website', 'onboarding',depositVerified?'paid':'pending',dueDate,now,now]
  );

  const adminUser = c.get('user');
  await logAuditEvent(db, adminUser.id, clientId, 'CLIENT_CREATED', 'CLIENT', clientId, { company, contact_email: email, delivery_days:deliveryDays, due_date:dueDate }, c.req.header('cf-connecting-ip') || null);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client, login_link_available: true }, 201);
});

// Agency assigns service scope during its own onboarding call; clients cannot change this.
app.patch('/api/admin/clients/:id/service-scope', requireAdmin, async c => {
  const db=getDb(c.env?.DB), id=c.req.param('id') || '';
  const body=await c.req.json().catch(()=>({}));
  const scope=String(body.service_scope||'');
  if(!['website_only','website_gbp'].includes(scope))return c.json({error:'Validation Error',message:'Choose Website only or Website + GBP.'},400);
  const client=await db.queryFirst<any>('SELECT id FROM clients WHERE id=?',[id]);
  if(!client)return c.json({error:'Not Found'},404);
  const now=new Date().toISOString();
  await db.execute('UPDATE clients SET service_scope=?,updated_at=? WHERE id=?',[scope,now,id]);
  if(scope==='website_gbp'){
    await db.execute("INSERT INTO client_gbp_profiles(client_id,created_at,updated_at) VALUES(?,?,?) ON CONFLICT(client_id) DO UPDATE SET updated_at=excluded.updated_at",[id,now,now]);
  }
  await logAuditEvent(db,c.get('user').id || null,id,'CLIENT_SERVICE_SCOPE_UPDATED','CLIENT',id,{service_scope:scope},c.req.header('cf-connecting-ip') || null);
  return c.json({success:true,service_scope:scope});
});

app.get('/api/admin/gbp', requireAdmin, async c => {
  const db=getDb(c.env?.DB);
  const rows=await db.query<any>(`SELECT cl.id AS client_id,cl.company,cl.name,cl.contact_email,cl.service_scope,
    p.profile_url,p.review_link,p.location_name,p.access_status,p.optimization_status,p.audit_json,p.last_audit_at,p.notes
    FROM clients cl LEFT JOIN client_gbp_profiles p ON p.client_id=cl.id
    WHERE cl.service_scope='website_gbp' ORDER BY cl.company`);
  const tasks=await db.query<any>('SELECT * FROM client_gbp_tasks ORDER BY due_at IS NULL,due_at');
  const reviews=await db.query<any>('SELECT * FROM client_review_activity ORDER BY review_date DESC,created_at DESC LIMIT 300');
  return c.json({profiles:rows,tasks,reviews});
});

app.put('/api/admin/gbp/:clientId', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('clientId') || '';
  const client=await db.queryFirst<any>('SELECT id,service_scope FROM clients WHERE id=?',[id]);
  if(!client)return c.json({error:'Not Found'},404);
  if(client.service_scope!=='website_gbp')return c.json({error:'Service Not Included',message:'GBP management is not included in this client package.'},409);
  const b=await c.req.json().catch(()=>({}));
  const access=String(b.access_status||'not_requested'),status=String(b.optimization_status||'not_started');
  if(!['not_requested','requested','granted','restricted','not_applicable'].includes(access)||!['not_started','audit','in_progress','completed','paused'].includes(status))return c.json({error:'Validation Error',message:'Invalid GBP status.'},400);
  const url=typeof b.profile_url==='string'?b.profile_url.trim().slice(0,1000):'';
  const reviewLink=typeof b.review_link==='string'?b.review_link.trim().slice(0,1000):'';
  for(const [label,value] of [['Profile URL',url],['Review link',reviewLink]] as const){if(value){try{const u=new URL(value);if(u.protocol!=='https:')throw new Error();}catch{return c.json({error:'Validation Error',message:label+' must be a valid HTTPS URL.'},400);}}}
  const now=new Date().toISOString();
  await db.execute(`INSERT INTO client_gbp_profiles(client_id,profile_url,review_link,location_name,access_status,optimization_status,audit_json,last_audit_at,notes,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(client_id) DO UPDATE SET profile_url=excluded.profile_url,review_link=excluded.review_link,location_name=excluded.location_name,access_status=excluded.access_status,optimization_status=excluded.optimization_status,audit_json=excluded.audit_json,last_audit_at=excluded.last_audit_at,notes=excluded.notes,updated_at=excluded.updated_at`,
    [id,url||null,reviewLink||null,String(b.location_name||'').slice(0,200)||null,access,status,JSON.stringify(b.audit&&typeof b.audit==='object'?b.audit:{}),b.last_audit_at||null,String(b.notes||'').slice(0,4000)||null,now,now]);
  await logAuditEvent(db,c.get('user').id || null,id,'GBP_PROFILE_UPDATED','GBP_PROFILE',id,{access_status:access,optimization_status:status},c.req.header('cf-connecting-ip') || null);
  return c.json({success:true});
});

app.post('/api/admin/gbp/:clientId/tasks', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('clientId');
  const client=await db.queryFirst<any>("SELECT id FROM clients WHERE id=? AND service_scope='website_gbp'",[id]);
  if(!client)return c.json({error:'Not Found'},404);
  const b=await c.req.json().catch(()=>({})),title=String(b.title||'').trim().slice(0,180);
  if(title.length<3)return c.json({error:'Validation Error',message:'Task title is required.'},400);
  const now=new Date().toISOString(),taskId='gbp-task-'+crypto.randomUUID();
  await db.execute('INSERT INTO client_gbp_tasks(id,client_id,task_type,title,description,status,due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[taskId,id,String(b.task_type||'general').slice(0,40),title,String(b.description||'').slice(0,1000)||null,'pending',b.due_at||null,now,now]);
  return c.json({success:true,id:taskId},201);
});

app.patch('/api/admin/gbp/tasks/:id', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('id'),b=await c.req.json().catch(()=>({}));
  const status=String(b.status||'');
  if(!['pending','in_progress','completed','blocked'].includes(status))return c.json({error:'Validation Error'},400);
  const now=new Date().toISOString(),done=status==='completed'?now:null;
  const result=await db.execute('UPDATE client_gbp_tasks SET status=?,completed_at=?,updated_at=? WHERE id=?',[status,done,now,id]);
  if(!result.changes)return c.json({error:'Not Found'},404);
  return c.json({success:true});
});

app.post('/api/admin/clients/:id/reviews', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('id');
  const client=await db.queryFirst<any>("SELECT id FROM clients WHERE id=? AND service_scope='website_gbp'",[id]);
  if(!client)return c.json({error:'Not Found'},404);
  const b=await c.req.json().catch(()=>({})),rating=Number(b.rating);
  if(!Number.isInteger(rating)||rating<1||rating>5)return c.json({error:'Validation Error',message:'Rating must be between 1 and 5.'},400);
  const reviewId='review-'+crypto.randomUUID(),now=new Date().toISOString();
  await db.execute('INSERT INTO client_review_activity(id,client_id,review_date,rating,review_text,response_status,response_text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[reviewId,id,b.review_date||null,rating,String(b.review_text||'').slice(0,3000)||null,'needs_response',null,now,now]);
  return c.json({success:true,id:reviewId},201);
});

app.patch('/api/admin/reviews/:id', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('id'),b=await c.req.json().catch(()=>({}));
  const status=String(b.response_status||'');
  if(!['needs_response','drafted','responded','flagged'].includes(status))return c.json({error:'Validation Error'},400);
  const now=new Date().toISOString();
  const result=await db.execute('UPDATE client_review_activity SET response_status=?,response_text=?,responded_at=?,updated_at=? WHERE id=?',[status,String(b.response_text||'').slice(0,3000)||null,status==='responded'?now:null,now,id]);
  if(!result.changes)return c.json({error:'Not Found'},404);
  return c.json({success:true});
});

// Admin creates a reusable client portal link. It has no expiry and can be revoked by rotating it.
app.post('/api/admin/clients/:id/manual-login-link', requireAdmin, async c => {
  const db=getDb(c.env?.DB),client=await db.queryFirst<Client>('SELECT * FROM clients WHERE id=?',[c.req.param('id')]);
  if(!client)return c.json({error:'Not Found',message:'Client not found.'},404);
  const user=await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email)=?',[client.contact_email.toLowerCase()]);
  if(!user||user.role!=='client'||user.client_id!==client.id)return c.json({error:'Conflict',message:'No correctly linked client login account exists for this tenant.'},409);
  const now=new Date().toISOString();
  await db.execute('UPDATE client_portal_access SET revoked_at=? WHERE client_id=? AND revoked_at IS NULL',[now,client.id]);
  const rawToken=generateToken(),id='cpa-'+crypto.randomUUID();
  await db.execute('INSERT INTO client_portal_access(id,client_id,user_id,token_hash,created_by,created_at) VALUES(?,?,?,?,?,?)',[id,client.id,user.id,hashToken(rawToken),c.get('user').id,now]);
  const loginUrl=getPublicOrigin(c).replace(/\/+$/,'')+'/login#token='+rawToken;
  await logAuditEvent(db,c.get('user').id,client.id,'CLIENT_PORTAL_ACCESS_LINK_CREATED','AUTH',id,{recipient:maskEmail(user.email),expires:false,previous_links_revoked:true},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,login_url:loginUrl,expires_at:null,message:'Reusable client portal link created. It has no expiry; creating a replacement revokes the previous link. Client sessions remain time-limited and can be signed out.'});
});

/**
 * Admin: List All Websites Across Agency
 */
app.get('/api/admin/websites', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const websites = await db.query<
    Website & { client_company?: string; client_name?: string }
  >(
    `SELECT w.*, c.company as client_company, c.name as client_name 
     FROM websites w
     JOIN clients c ON w.client_id = c.id
     ORDER BY w.created_at DESC`
  );

  // Repair preview access before returning website rows to the admin UI.
  // The preview is a direct build URL, not an invitation or magic-link URL.
  const previewOrigin = 'https://novel-web-agency.aziza-naser-et.workers.dev';
  for (const website of websites as any[]) {
    const build = await db.queryFirst<any>(
      'SELECT id, status, preview_token_hash, preview_expires_at FROM website_builds WHERE website_id = ? ORDER BY build_number DESC LIMIT 1',
      [website.id]
    );
    if (!build || ['failed', 'superseded'].includes(build.status)) continue;
    let token = '';
    try {
      const saved = new URL(website.preview_url || '');
      if (saved.pathname === '/preview-site/' + encodeURIComponent(build.id)) token = saved.searchParams.get('key') || '';
    } catch {}
    let valid = false;
    if (token && build.preview_token_hash && new Date(build.preview_expires_at || 0).getTime() > Date.now()) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      valid = hash === build.preview_token_hash;
    }
    if (!valid) {
      token = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      const expiresAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      await db.execute('UPDATE website_builds SET preview_token_hash = ?, preview_expires_at = ?, updated_at = ? WHERE id = ?',
        [hash, expiresAt, new Date().toISOString(), build.id]);
    }
    website.preview_url = previewOrigin + '/preview-site/' + encodeURIComponent(build.id) + '?key=' + encodeURIComponent(token);
    await db.execute('UPDATE websites SET preview_url = ?, updated_at = ? WHERE id = ?',
      [website.preview_url, new Date().toISOString(), website.id]);
  }

  return c.json({ websites });
});

/**
 * Admin: Create Website for Client
 */
app.post('/api/admin/websites', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateWebsiteSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  const { client_id, name, slug, config_json } = parse.data;
  const targetClient = await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?', [client_id]);
  if (!targetClient) return c.json({ error: 'Not Found', message: 'Specified Client ID does not exist.' }, 404);

  // One primary website per client. Reopening this action is idempotent instead
  // of failing on the client/slug unique constraint or duplicating media.
  const existingWebsite = await db.queryFirst<any>('SELECT * FROM websites WHERE client_id=? ORDER BY created_at DESC LIMIT 1',[client_id]);
  if (existingWebsite) {
    const pending=await db.query<any>('SELECT * FROM client_media_assets WHERE client_id=? ORDER BY created_at',[client_id]);
    let transferred=0;
    for(const asset of pending){
      try{
        await db.execute(
          'INSERT INTO website_assets (id,website_id,client_id,file_name,content_type,byte_size,object_key,data_base64,created_at,imagekit_file_id,imagekit_url,imagekit_file_path,approval_status,approved_by,approved_at,media_purpose) VALUES (?,?,?,?,?,?,NULL,NULL,?,?,?,?,?,?,?,?)',
          ['asset-'+crypto.randomUUID(),existingWebsite.id,client_id,asset.file_name,asset.content_type,asset.byte_size,asset.created_at,asset.imagekit_file_id,asset.imagekit_url,asset.imagekit_file_path,asset.approval_status,asset.approved_by,asset.approved_at,asset.media_purpose]
        );
        await db.execute('DELETE FROM client_media_assets WHERE id=?',[asset.id]);
        transferred++;
      }catch(error){console.error('[CLIENT_MEDIA_ATTACH_FAILED]',asset.id,error);}
    }
    await db.execute('UPDATE projects SET website_id=?,updated_at=? WHERE client_id=? AND website_id IS NULL',[existingWebsite.id,new Date().toISOString(),client_id]);
    return c.json({success:true,website:existingWebsite,already_exists:true,transferred_media_count:transferred,message:'This client already has a website. The existing website was opened and any new uploads were attached.'},200);
  }

  const websiteId = 'web-' + crypto.randomUUID();
  const now = new Date().toISOString();
  let onboarding:any={};
  try{onboarding=JSON.parse(targetClient.business_profile_json||'{}');}catch{}
  let websiteConfig:any={};
  try{websiteConfig=JSON.parse(config_json||'{}');}catch{}
  if(!websiteConfig||Object.keys(websiteConfig).length===0){
    const services=Array.isArray(onboarding.services)?onboarding.services.map((item:any)=>typeof item==='string'?{name:item,description:'',price:''}:item):[];
    websiteConfig={
      business_name:targetClient.company,
      tagline:onboarding.tagline||'',
      intro:onboarding.business_description||'',
      about:onboarding.business_description||'',
      phone:onboarding.phone||'',
      email:targetClient.contact_email||'',
      address:onboarding.address||'',
      hero_asset_id:null,
      services,
      primary_color:/^#[0-9a-fA-F]{6}$/.test(onboarding.brand_color||'')?onboarding.brand_color:'#315f4b',
      template:onboarding.template||'professional',
      business_profile:onboarding
    };
  }
  await db.execute(
    'INSERT INTO websites (id, client_id, name, slug, status, config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [websiteId, client_id, name, slug, 'draft', JSON.stringify(websiteConfig), now, now]
  );

  // Media transfer is deliberately isolated from website creation: a failed
  // attachment is reported without leaving the admin believing website creation failed.
  const incomingAssets=await db.query<any>('SELECT * FROM client_media_assets WHERE client_id=? ORDER BY created_at',[client_id]);
  let transferred=0,mediaTransferFailures=0;
  for(const asset of incomingAssets){
    try{
      await db.execute(
        'INSERT INTO website_assets (id,website_id,client_id,file_name,content_type,byte_size,object_key,data_base64,created_at,imagekit_file_id,imagekit_url,imagekit_file_path,approval_status,approved_by,approved_at,media_purpose) VALUES (?,?,?,?,?,?,NULL,NULL,?,?,?,?,?,?,?,?)',
        ['asset-'+crypto.randomUUID(),websiteId,client_id,asset.file_name,asset.content_type,asset.byte_size,asset.created_at,asset.imagekit_file_id,asset.imagekit_url,asset.imagekit_file_path,asset.approval_status,asset.approved_by,asset.approved_at,asset.media_purpose]
      );
      await db.execute('DELETE FROM client_media_assets WHERE id=?',[asset.id]);
      transferred++;
    }catch(error){mediaTransferFailures++;console.error('[CLIENT_MEDIA_ATTACH_FAILED]',asset.id,error);}
  }
  await db.execute('UPDATE projects SET website_id=?,updated_at=? WHERE client_id=? AND website_id IS NULL',[websiteId,now,client_id]);
  const newWebsite = await db.queryFirst<any>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  const adminUser = c.get('user');
  await logAuditEvent(db,adminUser.id,client_id,'WEBSITE_CREATED','WEBSITE',websiteId,{name,slug,transferred_media_count:transferred,media_transfer_failures:mediaTransferFailures},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,website:newWebsite,transferred_media_count:transferred,media_transfer_failures:mediaTransferFailures,message:mediaTransferFailures?'Website created. Some media still needs to be attached from the client media library.':'Website created and client media attached.'},201);
});

/**
 * Admin: View System Security Audit Events
 */
app.get('/api/admin/audit-logs', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const events = await db.query<AuditEvent>('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 50');
  return c.json({ audit_events: events });
});

// ----------------------------------------------------
// 4. Client Portal API Routes (Protected: Tenant Isolated!)
// ----------------------------------------------------

/**
 * Client Portal: Get Current Client's Profile & Organization
 */
app.get('/api/portal/my-client', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  if (user.role !== 'admin' && !user.client_id) {
    return c.json({ error: 'Forbidden', message: 'No client tenant linked to this user account.' }, 403);
  }

  const requestedClientId = c.req.query('client_id');

  // Multi-tenant check: Non-admin users can ONLY query their own client_id!
  if (user.role === 'client' && requestedClientId && requestedClientId !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'CLIENT_DATA',
      requestedClientId,
      { attempt: 'GET /api/portal/my-client' },
      c.req.header('cf-connecting-ip') || null
    );
    return c.json({ error: 'Forbidden', message: 'Tenant boundary violation: Access denied.' }, 403);
  }

  const clientId = user.role === 'client' ? user.client_id : (requestedClientId || user.client_id);
  if (!clientId) {
    return c.json({ error: 'Bad Request', message: 'Client ID parameter required.' }, 400);
  }

  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) {
    return c.json({ error: 'Not Found', message: 'Client record not found.' }, 404);
  }

  return c.json({ client });
});

app.get('/api/portal/gbp', requireAuth, async c => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT service_scope FROM clients WHERE id=?',[user.client_id]);
  if(client?.service_scope!=='website_gbp')return c.json({included:false,profile:null,tasks:[],reviews:[]});
  const profile=await db.queryFirst<any>('SELECT profile_url,review_link,location_name,access_status,optimization_status,audit_json,last_audit_at,notes FROM client_gbp_profiles WHERE client_id=?',[user.client_id]);
  const tasks=await db.query<any>('SELECT id,title,description,status,due_at,completed_at FROM client_gbp_tasks WHERE client_id=? ORDER BY due_at IS NULL,due_at',[user.client_id]);
  const reviews=await db.query<any>('SELECT id,review_date,rating,review_text,response_status,response_text,responded_at FROM client_review_activity WHERE client_id=? ORDER BY review_date DESC,created_at DESC LIMIT 100',[user.client_id]);
  return c.json({included:true,profile,tasks,reviews});
});

/**
 * Client Portal: List Websites Belonging Strictly to Current Client Tenant
 */
app.get('/api/portal/websites', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  // Multi-tenant enforcement: Must resolve client_id from user context!
  let clientId: string | null = null;
  if (user.role === 'client') {
    clientId = user.client_id;
  } else if (user.role === 'admin') {
    clientId = c.req.query('client_id') || null;
  }

  if (!clientId) {
    return c.json({ websites: [] });
  }

  const websites = await db.query<Website>('SELECT * FROM websites WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  // Return a real, public build-preview URL, never an invitation/login URL or
  // a stale preview host. The preview itself is token-protected by /__preview.
  const configuredOrigin = String(c.env?.APP_URL || 'https://novel-web-agency.aziza-naser-et.workers.dev');
  let previewOrigin = 'https://novel-web-agency.aziza-naser-et.workers.dev';
  try {
    const parsedOrigin = new URL(configuredOrigin);
    const host = parsedOrigin.hostname.toLowerCase();
    if (parsedOrigin.protocol === 'https:' && !host.endsWith('.weekend.dev') && !host.endsWith('.googleusercontent.com') && !host.endsWith('.webcontainer-api.io')) {
      previewOrigin = parsedOrigin.origin;
    }
  } catch {}
  for (const website of websites as any[]) {
    // Repair a preview even when the saved URL is missing or stale.
    const build = await db.queryFirst<any>(
      'SELECT id, status, preview_token_hash, preview_expires_at FROM website_builds WHERE website_id = ? ORDER BY build_number DESC LIMIT 1',
      [website.id]
    );
    if (!build || ['failed','superseded'].includes(build.status)) continue;
    let token = '';
    try {
      const saved = new URL(website.preview_url);
      if (saved.pathname === '/preview-site/' + encodeURIComponent(build.id)) token = saved.searchParams.get('key') || '';
    } catch {}
    let valid = false;
    if (token && build.preview_token_hash && new Date(build.preview_expires_at || 0).getTime() > Date.now()) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      valid = hash === build.preview_token_hash;
    }
    if (!valid) {
      token = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      const expiresAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      await db.execute('UPDATE website_builds SET preview_token_hash = ?, preview_expires_at = ?, updated_at = ? WHERE id = ?',
        [hash, expiresAt, new Date().toISOString(), build.id]);
    }
    website.preview_url = previewOrigin + '/preview-site/' + encodeURIComponent(build.id) + '?key=' + encodeURIComponent(token);
    await db.execute('UPDATE websites SET preview_url = ?, updated_at = ? WHERE id = ?', [website.preview_url, new Date().toISOString(), website.id]);
  }
  return c.json({ websites });
});

/**
 * Client Portal: Get Specific Website Details (Strict Multi-Tenant Verification)
 */
app.get('/api/portal/websites/:id', requireAuth, async (c) => {
  const websiteId = c.req.param('id');
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  if (!website) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  // CRITICAL MULTI-TENANT ISOLATION CHECK:
  // If request comes from a client user, website.client_id MUST match user.client_id!
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'WEBSITE',
      websiteId,
      { target_website_client_id: website.client_id },
      c.req.header('cf-connecting-ip') || null
    );
    return c.json({ error: 'Forbidden', message: 'Access denied: You do not own this website.' }, 403);
  }

  const domains = await db.query<Domain>('SELECT * FROM domains WHERE website_id = ?', [websiteId]);

  return c.json({ website, domains });
});

/**
 * Client Portal: List Custom Domains for Current Client Tenant
 */
app.get('/api/portal/domains', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  const websiteId = c.req.query('website_id');
  let clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
    clientId = website.client_id;
  }
  if (!clientId) return c.json({ domains: [] });
  const params: any[] = [clientId];
  let sql = 'SELECT * FROM domains WHERE client_id = ?';
  if (websiteId) { sql += ' AND website_id = ?'; params.push(websiteId); }
  sql += ' ORDER BY created_at DESC';
  return c.json({ domains: await db.query<Domain>(sql, params) });
});

/**
 * Client Portal: Create Domain Request for Client Website (Strict Multi-Tenant Verification)
 */
app.post('/api/portal/domains', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateDomainSchema.safeParse(body);

  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const user = c.get('user');
  const db = getDb(c.env?.DB);
  const { website_id, domain_name, is_primary } = parse.data;
  const client_id = user.role === 'client' ? user.client_id : parse.data.client_id;
  if (!client_id) return c.json({ error: 'Validation Error', message: 'Client tenant is required.' }, 400);

  // Client identity is derived from the authenticated session, never trusted from the browser.
  if (user.role === 'client' && parse.data.client_id !== user.client_id) {
    await logAuditEvent(
      db,
      user.id,
      user.client_id,
      'TENANT_ISOLATION_VIOLATION_BLOCKED',
      'DOMAIN_CREATION',
      null,
      { supplied_client_id: client_id, actual_client_id: user.client_id },
      c.req.header('cf-connecting-ip') || null
    );
    return c.json({ error: 'Forbidden', message: 'Tenant boundary violation: Cannot create domain for another client.' }, 403);
  }

  // Also verify website belongs to target client
  const targetWebsite = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website_id]);
  if (!targetWebsite) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  if (targetWebsite.client_id !== client_id) {
    return c.json({ error: 'Forbidden', message: 'Website does not belong to specified client.' }, 403);
  }

  const domainId = 'dom-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();

  try {
    await db.execute(
      'INSERT INTO domains (id, website_id, client_id, domain_name, is_primary, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [domainId, website_id, client_id, domain_name.toLowerCase(), is_primary ? 1 : 0, 'pending', now, now]
    );
  } catch (err: any) {
    if (err?.message?.includes('UNIQUE')) {
      return c.json({ error: 'Conflict', message: 'Domain name is already registered.' }, 409);
    }
    throw err;
  }

  await logAuditEvent(
    db,
    user.id,
    client_id,
    'DOMAIN_REGISTERED',
    'DOMAIN',
    domainId,
    { domain_name },
    c.req.header('cf-connecting-ip') || null
  );

  const newDomain = await db.queryFirst<Domain>('SELECT * FROM domains WHERE id = ?', [domainId]);
  return c.json({ success: true, domain: newDomain }, 201);
});

// ----------------------------------------------------
// 5. Stage 2 Agency Operations & Portal API Routes
// ----------------------------------------------------

/**
 * Admin: Overview Metrics & Dashboard Analytics
 */
app.get('/api/admin/overview', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const clients = await db.query<Client>('SELECT * FROM clients');
  const prospects = await db.query<Prospect>('SELECT * FROM prospects');
  const projects = await db.query<Project>('SELECT * FROM projects');
  const websites = await db.query<Website>('SELECT * FROM websites');
  const payments = await db.query<Payment>('SELECT * FROM payments WHERE status = \'succeeded\'');

  const totalProspects = prospects.length;
  const qualifiedProspects = prospects.filter(p => p.qualification_status === 'qualified').length;
  const activeClients = clients.filter(c => c.status === 'active').length;
  const activeProjects = projects.filter(pr => pr.status !== 'completed').length;
  const publishedWebsites = websites.filter(w => w.status === 'active').length;

  // Estimated MRR: use the latest successful maintenance payment per client.
  // This is an estimate until a payment provider supplies authoritative active/canceled subscription state.
  const latestMaintenanceByClient = new Map<string, Payment>();
  for (const payment of payments
    .filter(p => p.payment_type === 'maintenance_subscription')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    latestMaintenanceByClient.set(payment.client_id, payment);
  }
  const mrrCents = Array.from(latestMaintenanceByClient.values())
    .reduce((sum, payment) => sum + payment.amount_cents, 0);

  const pendingBuildReview=await db.queryFirst<any>("SELECT COUNT(*) AS count FROM website_builds WHERE status='ready'");
  const previewsAwaitingClient=await db.queryFirst<any>("SELECT COUNT(*) AS count FROM website_builds WHERE status='client_review'");
  const openClientRequests=await db.queryFirst<any>("SELECT COUNT(*) AS count FROM client_requests WHERE status IN ('submitted','in_progress')");
  const pendingOrderPayments=await db.queryFirst<any>("SELECT COUNT(*) AS count FROM client_orders WHERE payment_status IN ('pending','partially_paid')");
  const recentActivity = await db.query<AuditEvent>('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 10');

  return c.json({
    metrics: {
      total_prospects: totalProspects,
      qualified_prospects: qualifiedProspects,
      active_clients: activeClients,
      active_projects: activeProjects,
      published_websites: publishedWebsites,
      mrr_usd: mrrCents / 100,
      workflow_queue: {
        builds_awaiting_agency_review:Number(pendingBuildReview?.count||0),
        previews_awaiting_client_review:Number(previewsAwaitingClient?.count||0),
        open_client_requests:Number(openClientRequests?.count||0),
        orders_awaiting_payment:Number(pendingOrderPayments?.count||0)
      }
    },
    recent_activity: recentActivity
  });
});

/**
 * Admin: Prospects CRUD & Conversion Pipeline
 */
app.get('/api/admin/prospects', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const statusFilter = c.req.query('status');
  let query = 'SELECT * FROM prospects';
  const params: any[] = [];
  if (statusFilter) {
    query += ' WHERE qualification_status = ?';
    params.push(statusFilter);
  }
  query += ' ORDER BY created_at DESC';
  const prospects = await db.query<Prospect>(query, params);
  return c.json({ prospects });
});

app.post('/api/admin/prospects', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateProspectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const id = 'pros-' + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  const d = parse.data;

  await db.execute(
    `INSERT INTO prospects (id, business_name, contact_name, contact_email, phone, location, website_status, source, qualification_status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, d.business_name, d.contact_name, d.contact_email.toLowerCase(), d.phone || null, d.location || null, d.website_status, d.source, d.qualification_status, d.notes ?? null, now, now]
  );

  const prospect = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, prospect }, 201);
});

app.put('/api/admin/prospects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parse = UpdateProspectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  if (!existing) {
    return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  }

  const d = parse.data;
  const now = new Date().toISOString();

  await db.execute(
    `UPDATE prospects SET business_name = COALESCE(?, business_name), contact_name = COALESCE(?, contact_name), contact_email = COALESCE(?, contact_email),
     phone = COALESCE(?, phone), location = COALESCE(?, location), website_status = COALESCE(?, website_status), source = COALESCE(?, source),
     qualification_status = COALESCE(?, qualification_status), notes = COALESCE(?, notes), updated_at = ? WHERE id = ?`,
    [d.business_name, d.contact_name, d.contact_email?.toLowerCase(), d.phone, d.location, d.website_status, d.source, d.qualification_status, d.notes, now, id]
  );

  const updated = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, prospect: updated });
});

app.delete('/api/admin/prospects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const db = getDb(c.env?.DB);
  await db.execute('DELETE FROM prospects WHERE id = ?', [id]);
  return c.json({ success: true, message: 'Prospect deleted successfully.' });
});

/**
 * Admin: Convert Prospect to Active Client Tenant (No duplicates)
 */
app.post('/api/admin/prospects/:id/convert', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const db = getDb(c.env?.DB);
  const prospect = await db.queryFirst<Prospect>('SELECT * FROM prospects WHERE id = ?', [id]);
  if (!prospect) return c.json({ error: 'Not Found', message: 'Prospect not found.' }, 404);
  if (prospect.converted_client_id) return c.json({ error: 'Conflict', message: 'Prospect has already been converted to a client.' }, 409);
  if (prospect.qualification_status !== 'qualified') return c.json({ error: 'Qualification Required', message: 'Validate the prospect and mark it qualified before converting it into a client.' }, 409);

  const email = prospect.contact_email.trim().toLowerCase();
  const existingUser = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  const existingClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE LOWER(contact_email) = ?', [email]);

  // Resolve all identity conflicts before creating or changing any records.
  if (existingUser && existingUser.role !== 'client') {
    return c.json({ error: 'Conflict', message: 'This email belongs to an agency admin account and cannot be converted into a client.' }, 409);
  }
  if (existingUser?.client_id && (!existingClient || existingUser.client_id !== existingClient.id)) {
    return c.json({ error: 'Conflict', message: 'This email is already assigned to another client tenant.' }, 409);
  }

  const now = new Date().toISOString();
  const clientId = existingClient?.id || 'client-' + crypto.randomUUID();
  if (!existingClient) {
    await db.execute(
      'INSERT INTO clients (id, name, company, contact_email, status, onboarding_stage, payment_stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [clientId, prospect.contact_name, prospect.business_name, email, 'active', 'invited', 'not_started', now, now]
    );
  }

  if (!existingUser) {
    await db.execute(
      'INSERT INTO users (id, email, name, role, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['user-client-' + crypto.randomUUID(), email, prospect.contact_name, 'client', clientId, now, now]
    );
  } else if (!existingUser.client_id) {
    await db.execute('UPDATE users SET client_id = ?, updated_at = ? WHERE id = ? AND role = ?', [clientId, now, existingUser.id, 'client']);
  }

  await db.execute(
    'UPDATE prospects SET qualification_status = ?, converted_client_id = ?, updated_at = ? WHERE id = ?',
    ['converted', clientId, now, id]
  );
  // Initialize the existing client-order record at conversion time so the
  // invitation, preview-first onboarding, agreement and Whop payment stages
  // all continue against the same client tenant and order.
  const existingOrder = await db.queryFirst<{ id: string }>(
    'SELECT id FROM client_orders WHERE client_id = ? LIMIT 1', [clientId]
  );
  if (!existingOrder) {
    await db.execute(
      'INSERT INTO client_orders (id, client_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
      ['ord-' + crypto.randomUUID(), clientId, now, now]
    );
  }
  await logAuditEvent(db, c.get('user').id, clientId, 'PROSPECT_CONVERTED', 'PROSPECT', id, { email }, c.req.header('cf-connecting-ip') || null);
  const updatedClient = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  return c.json({ success: true, client: updatedClient, message: 'Prospect successfully converted to client tenant.' });
});

/**
 * Projects API (Admin & Client Portal)
 */
app.get('/api/admin/projects', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const projects = await db.query<Project & { client_company?: string; client_name?: string }>(
    `SELECT p.*, c.company as client_company, c.name as client_name
     FROM projects p JOIN clients c ON p.client_id = c.id ORDER BY p.created_at DESC`
  );
  return c.json({ projects });
});

app.post('/api/admin/projects', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateProjectSchema.safeParse(body);
  if (!parse.success) {
    return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  }

  const db = getDb(c.env?.DB);
  const d = parse.data;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [d.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  if (d.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [d.website_id, d.client_id]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const id = 'proj-' + crypto.randomUUID();
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO projects (id, client_id, website_id, name, status, setup_payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.client_id, d.website_id || null, d.name, d.status, d.setup_payment_status, now, now]
  );

  const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project }, 201);
});

app.put('/api/admin/projects/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const patchSchema = CreateProjectSchema.partial();
  const parse = patchSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const clientId = d.client_id || existing.client_id;
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [websiteId, clientId]);
    if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE projects SET client_id = ?, website_id = ?, name = ?, status = ?, setup_payment_status = ?, updated_at = ? WHERE id = ?',
    [clientId, websiteId || null, d.name ?? existing.name, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status, now, id]
  );
  const updated = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  return c.json({ success: true, project: updated });
});


/** Stage 4: secure project scheduling, private notes and visibility-controlled updates. */
app.put('/api/admin/projects/:id/operations', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const parse = UpdateProjectOperationsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const d = parse.data;
  const websiteId = d.website_id === undefined ? existing.website_id : d.website_id;
  if (websiteId && !await db.queryFirst<Website>('SELECT id FROM websites WHERE id = ? AND client_id = ?', [websiteId, existing.client_id])) {
    return c.json({ error: 'Validation Error', message: 'Website does not belong to this project client.' }, 400);
  }
  const now = new Date().toISOString();
  await db.execute(`UPDATE projects SET name=?, website_id=?, status=?, setup_payment_status=?, due_date=?, priority=?, assigned_to=?, internal_notes=?, updated_at=? WHERE id=?`,
    [d.name ?? existing.name, websiteId, d.status ?? existing.status, d.setup_payment_status ?? existing.setup_payment_status,
     d.due_date === undefined ? (existing as any).due_date ?? null : d.due_date,
     d.priority ?? (existing as any).priority ?? 'normal',
     d.assigned_to === undefined ? (existing as any).assigned_to ?? null : d.assigned_to,
     d.internal_notes === undefined ? (existing as any).internal_notes ?? null : d.internal_notes, now, id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'PROJECT_OPERATIONS_UPDATED', 'PROJECT', id, { changed_fields: Object.keys(d) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, project: await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [id]) });
});

app.get('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT id FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const updates = await db.query<ProjectUpdate>('SELECT * FROM project_updates WHERE project_id = ? ORDER BY created_at DESC LIMIT 100', [project.id]);
  return c.json({ updates });
});

app.post('/api/admin/projects/:id/updates', requireAdmin, async (c) => {
  const parse = CreateProjectUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const project = await db.queryFirst<Project>('SELECT * FROM projects WHERE id = ?', [c.req.param('id')]);
  if (!project) return c.json({ error: 'Not Found', message: 'Project not found.' }, 404);
  const id = 'pupd-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute('INSERT INTO project_updates (id, project_id, client_id, author_user_id, message, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, project.id, project.client_id, c.get('user').id, parse.data.message, parse.data.visibility, now]);
  await logAuditEvent(db, c.get('user').id, project.client_id, 'PROJECT_UPDATE_POSTED', 'PROJECT', project.id, { update_id: id, visibility: parse.data.visibility }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, update: await db.queryFirst<ProjectUpdate>('SELECT * FROM project_updates WHERE id = ?', [id]) }, 201);
});

app.get('/api/portal/project-updates', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ updates: [] });
  const db = getDb(c.env?.DB);
  const updates = await db.query<ProjectUpdate & { project_name: string }>(
    `SELECT u.id,u.project_id,u.client_id,u.author_user_id,u.message,u.visibility,u.created_at,p.name AS project_name
     FROM project_updates u JOIN projects p ON p.id=u.project_id
     WHERE u.client_id=? AND u.visibility='client' ORDER BY u.created_at DESC LIMIT 100`, [user.client_id]);
  return c.json({ updates });
});

app.get('/api/portal/projects', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ projects: [] });
  }

  const projects = await db.query<Project>('SELECT id, client_id, website_id, name, status, setup_payment_status, due_date, priority, created_at, updated_at FROM projects WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ projects });
});

/**
 * Payments API & Whop Webhook
 */
app.get('/api/admin/whop-checkout-links', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const links = await db.query<any>(
    'SELECT plan_key, plan_id, checkout_url FROM whop_plan_config WHERE company_id=(SELECT company_id FROM whop_company_config WHERE id=?) ORDER BY plan_key',
    ['primary']
  );
  return c.json({ links });
});

app.put('/api/admin/whop-checkout-links', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const submitted = body?.links || {};
  const keys = ['setup', 'growth', 'essential'] as const;
  const db = getDb(c.env?.DB);
  const validated: Array<{ plan_key: string; checkout_url: string }> = [];
  for (const key of keys) {
    const raw = typeof submitted[key] === 'string' ? submitted[key].trim() : '';
    let parsed: URL;
    try { parsed = new URL(raw); } catch { return c.json({ error: 'Validation Error', message: 'Enter a valid Whop checkout URL for every plan.' }, 400); }
    const match = parsed.pathname.match(/^\/checkout\/(plan_[A-Za-z0-9]+)\/?$/);
    if (parsed.protocol !== 'https:' || !['whop.com', 'www.whop.com'].includes(parsed.hostname.toLowerCase()) || !match || parsed.search || parsed.hash) {
      return c.json({ error: 'Validation Error', message: 'Each URL must be a direct https://whop.com/checkout/plan_… link.' }, 400);
    }
    const configured = await db.queryFirst<any>('SELECT plan_id,checkout_url FROM whop_plan_config WHERE plan_key=? AND company_id=(SELECT company_id FROM whop_company_config WHERE id=?)', [key, 'primary']);
    if (!configured?.plan_id || configured.plan_id !== match[1]) {
      return c.json({ error: 'Plan Mismatch', message: 'The checkout URL does not match the Whop plan configured for ' + key + '.' }, 409);
    }
    validated.push({ plan_key: key, checkout_url: 'https://whop.com/checkout/' + match[1] });
  }
  for (const item of validated) {
    await db.execute('UPDATE whop_plan_config SET checkout_url=? WHERE plan_key=?', [item.checkout_url, item.plan_key]);
  }
  await logAuditEvent(db, c.get('user').id, null, 'WHOP_CHECKOUT_LINKS_UPDATED', 'PAYMENT_CONFIGURATION', 'whop-primary', { plans: validated.map(x => x.plan_key) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, links: validated });
});

app.get('/api/admin/payments', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const payments = await db.query<Payment & { client_company?: string }>(
    `SELECT p.*, c.company as client_company FROM payments p JOIN clients c ON p.client_id = c.id ORDER BY p.created_at DESC`
  );
  return c.json({ payments });
});

app.post('/api/admin/payments', requireAdmin, async (c) => {
  const body=await c.req.json().catch(()=>({}));
  const clientId=String(body.client_id||''),amount=Number(body.amount_cents);
  const invoiceStage=String(body.invoice_stage||'other'),type=invoiceStage==='monthly_maintenance'?'maintenance_subscription':'setup',method=String(body.payment_method||'cbe');
  if(!Number.isSafeInteger(amount)||amount<=0)return c.json({error:'Validation Error',message:'Enter a positive payment amount in cents.'},400);
  if(!['deposit','final_balance','monthly_maintenance','other'].includes(invoiceStage)||!['cbe','telebirr'].includes(method))return c.json({error:'Validation Error',message:'Invalid invoice stage or payment method.'},400);
  const db=getDb(c.env?.DB),client=await db.queryFirst<any>('SELECT id FROM clients WHERE id=?',[clientId]);
  if(!client)return c.json({error:'Not Found',message:'Client not found.'},404);
  const now=new Date().toISOString(),id='payment-'+crypto.randomUUID();
  const reference=boundedText(body.invoice_reference,100)||null,transaction=boundedText(body.transaction_reference,160)||null;
  await db.execute('INSERT INTO payments(id,client_id,project_id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at,updated_at,payment_method,transaction_reference,invoice_reference,invoice_stage) VALUES(?,?,NULL,?,?,?,?,NULL,?,?,?,?,?,?)',
    [id,clientId,amount,String(body.currency||'ETB').toUpperCase(),type,'pending',now,now,method,transaction,reference,invoiceStage]);
  await logAuditEvent(db,c.get('user').id,clientId,'EXTERNAL_PAYMENT_RECORDED','PAYMENT',id,{amount_cents:amount,currency:String(body.currency||'ETB').toUpperCase(),payment_method:method,payment_type:type,invoice_stage:invoiceStage},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,payment:await db.queryFirst<any>('SELECT * FROM payments WHERE id=?',[id])},201);
});

app.patch('/api/admin/payments/:id/verify', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('id');
  const payment=await db.queryFirst<any>('SELECT * FROM payments WHERE id=?',[id]);
  if(!payment)return c.json({error:'Not Found',message:'Payment record not found.'},404);
  if(payment.status==='succeeded')return c.json({success:true,message:'Payment was already confirmed.'});
  if(payment.status!=='pending')return c.json({error:'Conflict',message:'Only pending payments can be confirmed.'},409);
  const now=new Date().toISOString(),reference=boundedText((await c.req.json().catch(()=>({}))).transaction_reference,160)||payment.transaction_reference||null;
  if(reference){const duplicate=await db.queryFirst<any>("SELECT id FROM payments WHERE transaction_reference=? AND id<>? AND status='succeeded'",[reference,id]);if(duplicate)return c.json({error:'Conflict',message:'This transaction reference is already attached to another confirmed payment.'},409);}
  await db.execute("UPDATE payments SET status='succeeded',transaction_reference=?,verified_by=?,verified_at=?,updated_at=? WHERE id=? AND status='pending'",[reference,c.get('user').id,now,now,id]);
  await logAuditEvent(db,c.get('user').id,payment.client_id,'EXTERNAL_PAYMENT_CONFIRMED','PAYMENT',id,{amount_cents:payment.amount_cents,currency:payment.currency,payment_method:payment.payment_method},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,message:'Payment manually confirmed after checking the bank or TeleBirr transaction.'});
});

app.patch('/api/admin/payments/:id/reject', requireAdmin, async c => {
  const db=getDb(c.env?.DB),id=c.req.param('id');
  const payment=await db.queryFirst<any>('SELECT * FROM payments WHERE id=?',[id]);
  if(!payment)return c.json({error:'Not Found'},404);
  if(payment.status!=='pending')return c.json({error:'Conflict',message:'Only pending payments can be rejected.'},409);
  await db.execute("UPDATE payments SET status='failed',verified_by=?,verified_at=?,updated_at=? WHERE id=?",[c.get('user').id,new Date().toISOString(),new Date().toISOString(),id]);
  return c.json({success:true});
});

app.get('/api/portal/payments', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ payments: [] });
  }

  const payments = await db.query<Payment>('SELECT * FROM payments WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ payments });
});

/**
 * Verify Whop Standard Webhooks signatures. Whop signs "{webhook-id}.{timestamp}.{raw body}"
 * with HMAC-SHA256 and the webhook secret; signatures are base64 encoded.
 */
async function verifyWhopWebhook(rawBody: string, c: any): Promise<{id:string;timestamp:string}|null> {
  const secret = c.env?.WHOP_WEBHOOK_SECRET || (typeof process !== 'undefined' ? process.env?.WHOP_WEBHOOK_SECRET : undefined);
  const id = c.req.header('webhook-id') || '';
  const timestamp = c.req.header('webhook-timestamp') || '';
  const signatureHeader = c.req.header('webhook-signature') || '';
  if (!secret || !id || !timestamp || !signatureHeader) return null;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now()/1000-seconds)>300) return null;
  // Whop uses Standard Webhooks secrets (whsec_<base64>). Decode the
  // secret before importing it as an HMAC key; using the visible text directly
  // would reject every correctly signed webhook.
  let secretBytes: Uint8Array;
  try {
    const encodedSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    const binarySecret = atob(encodedSecret);
    secretBytes = Uint8Array.from(binarySecret, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
  if (secretBytes.length < 16) return null;
  const key = await crypto.subtle.importKey('raw', secretBytes, {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id+'.'+timestamp+'.'+rawBody));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  const candidates = signatureHeader.trim().split(/\s+/).flatMap((part:string)=>{const [version,...signature]=part.split(',');return version==='v1'&&signature.length?[signature.join(',')]:[];});
  return candidates.some((candidate:string)=>candidate.length===expected.length && secureHashEquals(candidate,expected)) ? {id,timestamp} : null;
}

const WHOP_PLAN_PRICES: Record<string,number> = { setup:49999, hosting:2500, essential:4900, growth:8900, pro:13900 };

/**
 * Keep Whop's first charge aligned with the public plan price.
 * On renewal plans, Whop adds initial_price to the first renewal_price.
 * Our care plans are monthly with no separate setup fee, so initial_price
 * must be zero and renewal_price must equal the advertised monthly amount.
 */
async function ensureWhopPlanPricing(apiKey:string, planId:string, planKey:string):Promise<{ok:boolean;reason?:string}> {
  const expectedCents=WHOP_PLAN_PRICES[planKey];
  const recurring=planKey!=='setup';
  const desired={
    plan_type:recurring?'renewal':'one_time',
    currency:'usd',
    initial_price:recurring?0:expectedCents/100,
    renewal_price:recurring?expectedCents/100:0,
    billing_period:recurring?30:null
  };
  const headers={Authorization:'Bearer '+apiKey,'Api-Version-Date':'2026-10-27-2','Content-Type':'application/json'};
  const endpoint='https://api.whop.com/api/v1/plans/'+encodeURIComponent(planId);
  const read=await fetch(endpoint,{method:'GET',headers});
  const current:any=await read.json().catch(()=>({}));
  if(!read.ok || current.id!==planId) return {ok:false,reason:'plan_read_failed'};
  if(current.company?.id && current.company.id!=='biz_dNJUcgXngi3Nuv') return {ok:false,reason:'plan_company_mismatch'};
  const matches=String(current.currency||'').toLowerCase()==='usd'
    && current.plan_type===desired.plan_type
    && Number(current.initial_price)===desired.initial_price
    && Number(current.renewal_price)===desired.renewal_price
    && (recurring ? Number(current.billing_period)===30 : current.billing_period==null);
  if(matches) return {ok:true};
  const update=await fetch(endpoint,{method:'PATCH',headers,body:JSON.stringify(desired)});
  const updated:any=await update.json().catch(()=>({}));
  if(!update.ok || updated.id!==planId
    || String(updated.currency||'').toLowerCase()!=='usd'
    || updated.plan_type!==desired.plan_type
    || Number(updated.initial_price)!==desired.initial_price
    || Number(updated.renewal_price)!==desired.renewal_price
    || (recurring ? Number(updated.billing_period)!==30 : updated.billing_period!=null)) {
    return {ok:false,reason:'plan_update_failed'};
  }
  return {ok:true};
}
function whopMoney(value:any):number {
  if(typeof value==='number')return value;
  if(typeof value==='string')return Number(value);
  if(value && typeof value==='object')return Number(value.amount ?? value.value ?? value.decimal_value ?? 0);
  return 0;
}

app.post('/api/webhooks/whop', async (c) => {
  const rawBody = await c.req.text();
  const verified = await verifyWhopWebhook(rawBody,c);
  if (!verified) return c.json({error:'Unauthorized',message:'Invalid Whop webhook signature.'},401);
  let event:any;
  try { event=JSON.parse(rawBody); } catch { return c.json({error:'Bad Request'},400); }
  const eventType=String(event.type||'');
  if (!['payment.succeeded','payment.failed'].includes(eventType)) return c.json({received:true,ignored:true});
  const paymentId=String(event.data?.id||event.data?.object?.id||event.data?.payment?.id||'');
  if (!paymentId.startsWith('pay_')) return c.json({error:'Invalid payment event'},400);
  if(eventType==='payment.failed'){
    const failedEventData=event.data?.object||event.data?.payment||event.data||{};
    const failedEventMetadata={...(failedEventData.metadata||{}),...(failedEventData.checkout_configuration?.metadata||{}),...(failedEventData.checkout?.metadata||{})};
    const eventIntentId=String(failedEventMetadata.nexus_hosting_intent_id||'');
    const eventMembershipId=String(failedEventData.membership?.id||failedEventData.membership_id||'');
    if(!eventIntentId&&!eventMembershipId)return c.json({received:true,ignored:true});
    const failedApiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!failedApiKey)return c.json({error:'Configuration Required'},503);
    const failedResponse=await fetch('https://api.whop.com/api/v1/payments/'+encodeURIComponent(paymentId),{headers:{Authorization:'Bearer '+failedApiKey,'Api-Version-Date':'2026-10-27-2'}});
    const failedPayment:any=await failedResponse.json().catch(()=>({}));
    if(!failedResponse.ok||failedPayment.id!==paymentId)return c.json({error:'Whop Verification Failed'},502);
    const failedData=failedPayment;
    const failedMetadata={...(failedData.variant?.metadata||{}),...(failedData.plan?.metadata||{}),...(failedData.checkout_configuration?.metadata||{}),...(failedData.checkout?.metadata||{}),...(failedData.metadata||{})};
    const failedIntentId=String(failedMetadata.nexus_hosting_intent_id||eventIntentId);
    const failedMembershipId=String(failedData.membership?.id||failedData.membership_id||eventMembershipId);
    const db=getDb(c.env?.DB);
    const failedIntent=await db.queryFirst<any>("SELECT * FROM client_order_hosting_intents WHERE (id=? AND ?<>'') OR (membership_id=? AND ?<>'') ORDER BY created_at DESC LIMIT 1",[failedIntentId,failedIntentId,failedMembershipId,failedMembershipId]);
    if(failedIntent){
      const now=new Date().toISOString();
      const nextStatus=failedIntent.status==='active'?'past_due':'failed';
      if(nextStatus==='failed')await db.execute('UPDATE client_order_hosting_intents SET status=?,updated_at=? WHERE id=?',[nextStatus,now,failedIntent.id]);
      await db.execute("UPDATE client_orders SET hosting_status=?,updated_at=? WHERE id=?",[nextStatus==='past_due'?'past_due':'not_started',now,failedIntent.order_id]);
      await db.execute('INSERT INTO client_order_hosting_events (id,hosting_intent_id,event_type,payment_id,membership_id,amount_cents,occurred_at,details_json) VALUES (?,?,?,?,?,?,?,?)',['hostevt-'+crypto.randomUUID(),failedIntent.id,'payment_failed',paymentId,failedMembershipId||null,null,now,JSON.stringify({plan_key:failedIntent.plan_key,webhook_id:verified.id})]);
      await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,now]);
      await logAuditEvent(db,null,failedIntent.client_id,'WHOP_HOSTING_PAYMENT_FAILED','CLIENT_ORDER',failedIntent.order_id,{plan_key:failedIntent.plan_key,payment_id:paymentId,membership_id:failedMembershipId||null},null);
      return c.json({received:true,processed:true,hosting_subscription:true,status:nextStatus});
    }
    return c.json({received:true,ignored:true,reason:'No matching hosting subscription intent for failed payment.'});
  }
  const db=getDb(c.env?.DB);
  const already=await db.queryFirst<any>('SELECT id FROM whop_webhook_events WHERE id=?',[verified.id]);
  if(already) return c.json({received:true,duplicate:true});
  const apiKey=c.env?.WHOP_API_KEY || (typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
  if(!apiKey) return c.json({error:'Configuration Required'},503);
  const paymentResponse=await fetch('https://api.whop.com/api/v1/payments/'+encodeURIComponent(paymentId),{headers:{Authorization:'Bearer '+apiKey,'Api-Version-Date':'2026-10-27-2'}});
  const payment:any=await paymentResponse.json().catch(()=>({}));
  if(!paymentResponse.ok) return c.json({error:'Whop Verification Failed'},502);
  if(payment.id!==paymentId || payment.status!=='paid' || payment.substatus!=='succeeded' || payment.refunded_at || whopMoney(payment.refunded_amount||0)>0) {
    return c.json({received:true,ignored:true,reason:'Payment is not currently paid and successful.'});
  }
  const companyId=String(payment.account?.id||payment.company?.id||payment.account_id||payment.company_id||'');
  const configuredCompany=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
  if(!configuredCompany || companyId!==configuredCompany.company_id) return c.json({error:'Payment company mismatch'},403);
  const paidAmount=Math.round(whopMoney(payment.subtotal ?? payment.total ?? 0)*100);
  const paymentCurrency=String(payment.currency||payment.subtotal?.currency||payment.total?.currency||'').toLowerCase();
  const email=String(payment.customer_email||payment.customer?.email||payment.user?.email||payment.user_email||payment.membership?.user?.email||'').trim().toLowerCase();
  if(!email) return c.json({error:'Payment customer email missing'},409);
  const planId=String(payment.variant?.id||payment.variant_id||payment.plan?.id||payment.plan_id||'');

  const careMetadata={...(payment.variant?.metadata||{}),...(payment.plan?.metadata||{}),...(payment.checkout_configuration?.metadata||{}),...(payment.checkout?.metadata||{}),...(payment.metadata||{})};
  const hostingIntentId=String(careMetadata.nexus_hosting_intent_id||'');
  if(hostingIntentId){
    if(!Number.isSafeInteger(paidAmount)||paidAmount<100||paymentCurrency!=='usd')return c.json({error:'Hosting subscription amount or currency is invalid'},409);
    const hostingIntent=await db.queryFirst<any>("SELECT i.*,o.total_cents,o.paid_cents,o.project_status,o.delivery_url,cl.contact_email FROM client_order_hosting_intents i JOIN client_orders o ON o.id=i.order_id JOIN clients cl ON cl.id=i.client_id WHERE i.id=? AND i.status IN ('pending','active')",[hostingIntentId]);
    if(!hostingIntent)return c.json({received:true,ignored:true,reason:'No matching active hosting subscription intent.'});
    if(String(hostingIntent.plan_id)!==planId||Number(hostingIntent.amount_cents)!==paidAmount||String(hostingIntent.client_id)!==String(careMetadata.nexus_client_id||'')||String(hostingIntent.contact_email||'').trim().toLowerCase()!==email)return c.json({error:'Hosting subscription identity, plan or amount mismatch'},403);
    if(hostingIntent.status==='pending'&&(hostingIntent.project_status!=='delivered'||!hostingIntent.delivery_url||Number(hostingIntent.paid_cents)<Number(hostingIntent.total_cents)))return c.json({error:'Hosting cannot activate before project delivery and full project payment'},409);
    const duplicate=await db.queryFirst<any>('SELECT id FROM payments WHERE whop_transaction_id=?',[paymentId]);
    if(!duplicate){
      const now=new Date().toISOString();
      const membershipId=String(payment.membership?.id||payment.membership_id||'');
      await db.execute('INSERT INTO payments (id,client_id,project_id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['pay-'+paymentId,hostingIntent.client_id,null,paidAmount,'USD','maintenance_subscription','succeeded',paymentId,now,now]);
      await db.execute("UPDATE client_order_hosting_intents SET status='active',membership_id=COALESCE(?,membership_id),first_payment_id=COALESCE(first_payment_id,?),activated_at=COALESCE(activated_at,?),updated_at=? WHERE id=?",[membershipId||null,paymentId,now,now,hostingIntent.id]);
      const nextBilling=new Date(Date.now()+30*24*60*60*1000).toISOString();
      await db.execute("UPDATE client_orders SET hosting_status='active',hosting_plan_key=?,hosting_membership_id=COALESCE(?,hosting_membership_id),hosting_activated_at=COALESCE(hosting_activated_at,?),hosting_next_billing_at=?,care_status='active',care_plan_key=CASE WHEN ?='hosting' THEN NULL ELSE ? END,care_activated_at=COALESCE(care_activated_at,?),updated_at=? WHERE id=?",[hostingIntent.plan_key,membershipId||null,now,nextBilling,hostingIntent.plan_key,hostingIntent.plan_key==='hosting'?'':hostingIntent.plan_key,now,now,hostingIntent.order_id]);
      await db.execute('INSERT INTO client_order_hosting_events (id,hosting_intent_id,event_type,payment_id,membership_id,amount_cents,occurred_at,details_json) VALUES (?,?,?,?,?,?,?,?)',['hostevt-'+crypto.randomUUID(),hostingIntent.id,hostingIntent.status==='pending'?'subscription_activated':'subscription_renewed',paymentId,membershipId||null,paidAmount,now,JSON.stringify({plan_key:hostingIntent.plan_key,billing_period_days:30})]);
      await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,now]);
      await logAuditEvent(db,null,hostingIntent.client_id,hostingIntent.status==='pending'?'WHOP_HOSTING_SUBSCRIPTION_ACTIVATED':'WHOP_HOSTING_SUBSCRIPTION_RENEWED','CLIENT_ORDER',hostingIntent.order_id,{plan_key:hostingIntent.plan_key,payment_id:paymentId,amount_cents:paidAmount,membership_id:membershipId||null,billing_period_days:30},null);
    }
    return c.json({received:true,processed:true,hosting_subscription:true,renewal:hostingIntent.status==='active'});
  }
  const careIntentId=String(careMetadata.nexus_care_intent_id||'');
  if(careIntentId||planId){
    if(!Number.isSafeInteger(paidAmount)||paidAmount<100||paymentCurrency!=='usd')return c.json({error:'Maintenance payment amount or currency is invalid'},409);
    const careIntent=await db.queryFirst<any>("SELECT i.*,o.total_cents,o.paid_cents,o.project_status,o.delivery_url,cl.contact_email FROM client_order_care_intents i JOIN client_orders o ON o.id=i.order_id JOIN clients cl ON cl.id=i.client_id WHERE i.id=? OR i.variant_id=? ORDER BY i.created_at DESC LIMIT 1",[careIntentId,planId]);
    if(!careIntent){if(careIntentId)return c.json({received:true,ignored:true,reason:'No matching maintenance plan intent.'});}
    else {
    if(Number(careIntent.amount_cents)!==paidAmount||String(careMetadata.nexus_client_id||careIntent.client_id)!==String(careIntent.client_id)||String(careIntent.contact_email||'').trim().toLowerCase()!==email)return c.json({error:'Maintenance checkout identity or amount mismatch'},403);
    if(careIntent.project_status!=='delivered'||!careIntent.delivery_url||Number(careIntent.paid_cents)<Number(careIntent.total_cents))return c.json({error:'Maintenance cannot activate before live delivery and full project payment'},409);
    const duplicate=await db.queryFirst<any>('SELECT id FROM payments WHERE whop_transaction_id=?',[paymentId]);
    if(!duplicate){
      const now=new Date().toISOString();
      await db.execute('INSERT INTO payments (id,client_id,project_id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['pay-'+paymentId,careIntent.client_id,null,paidAmount,'USD','maintenance_subscription','succeeded',paymentId,now,now]);
      const membershipId=String(payment.membership?.id||payment.membership_id||careIntent.membership_id||'');
      await db.execute("UPDATE client_order_care_intents SET status='paid',membership_id=COALESCE(?,membership_id),updated_at=? WHERE id=?",[membershipId||null,now,careIntent.id]);
      await db.execute("UPDATE client_orders SET care_status='active',care_activated_at=COALESCE(care_activated_at,?),care_membership_id=COALESCE(?,care_membership_id),updated_at=? WHERE id=? AND care_status IN ('checkout_pending','pending_activation','active')",[now,membershipId||null,now,careIntent.order_id]);
      await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,now]);
      await logAuditEvent(db,null,careIntent.client_id,careIntent.status==='paid'?'WHOP_MAINTENANCE_RENEWED':'WHOP_MAINTENANCE_ACTIVATED','CLIENT_ORDER',careIntent.order_id,{plan_key:careIntent.plan_key,payment_id:paymentId,amount_cents:paidAmount,membership_id:membershipId||null},null);
    }
    return c.json({received:true,processed:true,maintenance:true,renewal:careIntent.status==='paid'});
    }
  }

  // New seven-stage orders are matched to a persisted one-time checkout intent.
  let metadata={...(payment.variant?.metadata||{}),...(payment.plan?.metadata||{}),...(payment.checkout_configuration?.metadata||{}),...(payment.checkout?.metadata||{}),...(payment.metadata||{})};
  if(!metadata.nexus_order_id&&planId){
    const pendingOrderIntent=await db.queryFirst<any>(
      "SELECT id,order_id,client_id,choice,amount_cents FROM client_order_payment_intents WHERE plan_id=? AND status='pending'",
      [planId]
    );
    if(pendingOrderIntent){
      metadata={
        ...metadata,
        nexus_order_id:String(pendingOrderIntent.order_id),
        nexus_payment_intent_id:String(pendingOrderIntent.id),
        nexus_client_id:String(pendingOrderIntent.client_id),
        nexus_payment_choice:String(pendingOrderIntent.choice),
        nexus_expected_amount_cents:String(pendingOrderIntent.amount_cents)
      };
    }
  }
  const orderId=String(metadata.nexus_order_id||'');
  const paymentIntentId=String(metadata.nexus_payment_intent_id||'');
  if(orderId||paymentIntentId){
    if(!orderId||!paymentIntentId||!Number.isSafeInteger(paidAmount)||paidAmount<100||paymentCurrency!=='usd')return c.json({error:'Order payment metadata or currency is invalid'},409);
    const intent=await db.queryFirst<any>(
      "SELECT i.*,o.total_cents,o.paid_cents,o.payment_status,cl.contact_email FROM client_order_payment_intents i JOIN client_orders o ON o.id=i.order_id JOIN clients cl ON cl.id=i.client_id WHERE i.id=? AND i.order_id=? AND i.status='pending'",
      [paymentIntentId,orderId]
    );
    if(!intent)return c.json({received:true,ignored:true,reason:'No matching pending order payment intent.'});
    if(planId&&String(intent.plan_id)!==planId)return c.json({error:'Order variant mismatch'},409);
    if(intent.client_id!==String(metadata.nexus_client_id||intent.client_id)||String(intent.contact_email||'').trim().toLowerCase()!==email)return c.json({error:'Order customer mismatch'},403);
    if(Number(intent.amount_cents)!==paidAmount||Number(metadata.nexus_expected_amount_cents)!==paidAmount||String(intent.choice)!==String(metadata.nexus_payment_choice||''))return c.json({error:'Order payment amount mismatch'},409);
    const alreadyPaid=await db.queryFirst<any>('SELECT id FROM payments WHERE whop_transaction_id=?',[paymentId]);
    if(alreadyPaid){
      await db.execute("UPDATE client_order_payment_intents SET status='paid',updated_at=? WHERE id=?",[new Date().toISOString(),intent.id]);
      await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,new Date().toISOString()]);
      return c.json({received:true,duplicate:true});
    }
    const remaining=Number(intent.total_cents)-Number(intent.paid_cents||0);
    if(remaining<paidAmount)return c.json({error:'Payment exceeds remaining order balance'},409);
    const now=new Date().toISOString();
    await db.execute(
      'INSERT INTO payments (id,client_id,project_id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      ['pay-'+paymentId,intent.client_id,null,paidAmount,'USD','setup','succeeded',paymentId,now,now]
    );
    const cumulative=Number(intent.paid_cents||0)+paidAmount;
    const status=cumulative>=Number(intent.total_cents)?'paid':'partially_paid';
    await db.execute("UPDATE client_order_payment_intents SET status='paid',updated_at=? WHERE id=? AND status='pending'",[now,intent.id]);
    await db.execute('UPDATE client_orders SET paid_cents=?,payment_status=?,updated_at=? WHERE id=?',[cumulative,status,now,orderId]);
    await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,now]);
    await logAuditEvent(db,null,intent.client_id,'WHOP_ORDER_PAYMENT_VERIFIED','CLIENT_ORDER',orderId,{payment_id:paymentId,choice:intent.choice,amount_cents:paidAmount,total_paid_cents:cumulative,webhook_id:verified.id},null);
    return c.json({received:true,processed:true,order_payment:true,payment_status:status});
  }

  // Preserve the existing legacy onboarding and fixed-price Whop payment flow.
  const configuredPlan=await db.queryFirst<any>('SELECT plan_key,plan_id FROM whop_plan_config WHERE plan_id=? AND company_id=?',[planId,companyId]);
  if(!configuredPlan) return c.json({error:'Unrecognized plan'},403);
  const expectedAmount=WHOP_PLAN_PRICES[configuredPlan.plan_key];
  if(!expectedAmount || paidAmount!==expectedAmount || paymentCurrency!=='usd') {
    console.error('[WHOP_PAYMENT_AMOUNT_MISMATCH]',{paymentId,planKey:configuredPlan.plan_key,paidAmount});
    return c.json({error:'Payment amount mismatch'},409);
  }
  const intent=await db.queryFirst<any>(
    `SELECT i.*,cl.contact_email FROM whop_checkout_intents i JOIN clients cl ON cl.id=i.client_id
     WHERE i.plan_id=? AND LOWER(cl.contact_email)=? AND i.status='pending' AND i.expires_at>?
     ORDER BY i.created_at DESC LIMIT 1`,
    [planId,email,new Date().toISOString()]
  );
  if(!intent) return c.json({received:true,ignored:true,reason:'No active client checkout intent matched this payment.'});
  if(intent.plan_key!==configuredPlan.plan_key || Number(intent.amount_cents)!==paidAmount) return c.json({error:'Checkout intent mismatch'},409);
  const now=new Date().toISOString();
  const paymentType=configuredPlan.plan_key==='setup'?'setup':'maintenance_subscription';
  await db.execute(
    'INSERT OR IGNORE INTO payments (id,client_id,project_id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ['pay-'+paymentId,intent.client_id,null,paidAmount,'USD',paymentType,'succeeded',paymentId,now,now]
  );
  await db.execute("UPDATE whop_checkout_intents SET status='paid',updated_at=? WHERE id=? AND status='pending'",[now,intent.id]);
  const contractHold=await db.queryFirst<any>("SELECT contract_hold FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[intent.client_id]);
  await db.execute("UPDATE clients SET onboarding_stage=?,payment_stage='paid',updated_at=? WHERE id=? AND onboarding_stage='payment'",[contractHold?.contract_hold?'contract_hold':'onboarding',now,intent.client_id]);
  await db.execute('INSERT OR IGNORE INTO whop_webhook_events (id,event_type,payment_id,processed_at) VALUES (?,?,?,?)',[verified.id,eventType,paymentId,now]);
  await logAuditEvent(db,null,intent.client_id,'WHOP_PAYMENT_VERIFIED','PAYMENT',paymentId,{plan_key:configuredPlan.plan_key,amount_cents:paidAmount,webhook_id:verified.id},null);
  return c.json({received:true,processed:true});
});

/**
 * Client Change Requests API
 */
app.get('/api/admin/client-requests', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const requests = await db.query<ClientRequest & { client_company?: string }>(
    `SELECT r.*, c.company as client_company FROM client_requests r JOIN clients c ON r.client_id = c.id ORDER BY r.created_at DESC`
  );
  return c.json({ requests });
});

app.put('/api/admin/client-requests/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parse = UpdateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client request not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_requests SET status = COALESCE(?, status), agency_response = COALESCE(?, agency_response), updated_at = ? WHERE id = ?',
    [parse.data.status ?? null, parse.data.agency_response ?? null, now, id]
  );
  const updated = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_REQUEST_UPDATED', 'CLIENT_REQUEST', id, parse.data, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, request: updated });
});

app.get('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ requests: [] });
  }

  const requests = await db.query<ClientRequest>('SELECT * FROM client_requests WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ requests });
});

app.post('/api/portal/client-requests', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) {
    return c.json({ error: 'Forbidden', message: 'Only a linked client account can submit a client request.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const parse = CreateClientRequestSchema.safeParse(body);
  if (!parse.success) return c.json({ error: 'Validation Error', details: parse.error.format() }, 400);

  const db = getDb(c.env?.DB);
  if (parse.data.website_id) {
    const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [parse.data.website_id, user.client_id]);
    if (!website) return c.json({ error: 'Not Found', message: 'The selected website was not found in your account.' }, 404);
  }
  const id = 'req-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_requests (id, client_id, website_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, user.client_id, parse.data.website_id || null, parse.data.title, parse.data.description, 'submitted', now, now]
  );
  const request = await db.queryFirst<ClientRequest>('SELECT * FROM client_requests WHERE id = ?', [id]);
  await logAuditEvent(db, user.id, user.client_id, 'CLIENT_REQUEST_SUBMITTED', 'CLIENT_REQUEST', id, null, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, request }, 201);
});

// Shared client/agency conversation thread for a specific client request.
app.get('/api/portal/client-requests/:id/messages', requireAuth, async c => {
  const user=c.get('user'),db=getDb(c.env?.DB),request=await db.queryFirst<any>('SELECT id,client_id FROM client_requests WHERE id=?',[c.req.param('id')]);
  if(!request)return c.json({error:'Not Found',message:'Request not found.'},404);
  if(user.role==='client'&&request.client_id!==user.client_id)return c.json({error:'Forbidden'},403);
  if(user.role!=='client'&&user.role!=='admin')return c.json({error:'Forbidden'},403);
  return c.json({messages:await db.query<any>('SELECT id,request_id,author_user_id,author_role,message,created_at FROM client_request_messages WHERE request_id=? AND client_id=? ORDER BY created_at ASC',[request.id,request.client_id])});
});
app.post('/api/portal/client-requests/:id/messages', requireAuth, async c => {
  const user=c.get('user'),db=getDb(c.env?.DB),request=await db.queryFirst<any>('SELECT id,client_id,title FROM client_requests WHERE id=?',[c.req.param('id')]);
  if(!request)return c.json({error:'Not Found',message:'Request not found.'},404);
  if(user.role==='client'&&request.client_id!==user.client_id)return c.json({error:'Forbidden'},403);
  if(user.role!=='client'&&user.role!=='admin')return c.json({error:'Forbidden'},403);
  const body=await c.req.json().catch(()=>({})),message=typeof body.message==='string'?body.message.trim():'';
  if(message.length<2||message.length>4000)return c.json({error:'Validation Error',message:'Enter a message between 2 and 4,000 characters.'},400);
  const id='crm-'+crypto.randomUUID(),now=new Date().toISOString(),role=user.role;
  await db.execute('INSERT INTO client_request_messages(id,request_id,client_id,author_user_id,author_role,message,created_at) VALUES(?,?,?,?,?,?,?)',[id,request.id,request.client_id,user.id,role,message,now]);
  await db.execute("UPDATE client_requests SET status=CASE WHEN ?='admin' AND status='submitted' THEN 'in_progress' ELSE status END,updated_at=? WHERE id=?",[role,now,request.id]);
  await logAuditEvent(db,user.id,request.client_id,role==='admin'?'AGENCY_REPLIED_TO_CLIENT_REQUEST':'CLIENT_QUESTION_ADDED','CLIENT_REQUEST',request.id,{message_id:id},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,message:{id,request_id:request.id,author_user_id:user.id,author_role:role,message,created_at:now}},201);
});

/**
 * Website Handovers & Code Exports API
 */
app.get('/api/admin/website-handovers', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const handovers = await db.query<WebsiteHandover & { client_company?: string; website_name?: string }>(
    `SELECT h.*, c.company as client_company, w.name as website_name 
     FROM website_handovers h 
     JOIN clients c ON h.client_id = c.id 
     JOIN websites w ON h.website_id = w.id 
     ORDER BY h.created_at DESC`
  );
  return c.json({ handovers });
});

app.post('/api/admin/website-handovers', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const db = getDb(c.env?.DB);
  if (typeof body.client_id !== 'string' || typeof body.website_id !== 'string') {
    return c.json({ error: 'Validation Error', message: 'Client ID and website ID are required.' }, 400);
  }
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [body.client_id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ? AND client_id = ?', [body.website_id, body.client_id]);
  if (!website) return c.json({ error: 'Validation Error', message: 'Website does not belong to the selected client.' }, 400);
  const existing = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE website_id = ?', [body.website_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'A handover record already exists for this website.' }, 409);
  const id = 'hand-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, export_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, body.client_id, body.website_id, typeof body.domain_ownership_info === 'string' ? body.domain_ownership_info.slice(0, 500) : 'Website ownership and DNS handover', 'active', null, now, now]
  );
  const handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE id = ?', [id]);
  return c.json({ success: true, handover }, 201);
});

app.get('/api/portal/website-handovers', requireAuth, async (c) => {
  const user = c.get('user');
  const db = getDb(c.env?.DB);
  if (user.role !== 'client' && user.role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  const clientId = user.role === 'client' ? user.client_id : c.req.query('client_id');
  if (!clientId) {
    return c.json({ handovers: [] });
  }

  const handovers = await db.query<WebsiteHandover>('SELECT * FROM website_handovers WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  return c.json({ handovers });
});

app.post('/api/portal/websites/:id/export-request', requireAuth, async (c) => {
  const websiteId = c.req.param('id');
  const user = c.get('user');
  const db = getDb(c.env?.DB);

  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [websiteId]);
  if (!website) {
    return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  }

  if (user.role === 'client' && website.client_id !== user.client_id) {
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }

  const now = new Date().toISOString();
  let handover = await db.queryFirst<WebsiteHandover>('SELECT * FROM website_handovers WHERE website_id = ?', [websiteId]);
  
  if (handover) {
    await db.execute('UPDATE website_handovers SET handover_status = ?, updated_at = ? WHERE id = ?', ['transfer_requested', now, handover.id]);
  } else {
    const handId = 'hand-' + crypto.randomUUID().slice(0, 8);
    await db.execute(
      'INSERT INTO website_handovers (id, client_id, website_id, domain_ownership_info, handover_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [handId, website.client_id, websiteId, 'Transfer requested by client. Awaiting agency release.', 'transfer_requested', now, now]
    );
  }

  await logAuditEvent(
    db,
    user.id,
    website.client_id,
    'WEBSITE_TRANSFER_REQUESTED',
    'WEBSITE',
    websiteId,
    { website_name: website.name },
    c.req.header('cf-connecting-ip') || null
  );

  return c.json({ success: true, message: 'Website ownership transfer / code export requested successfully. Agency admin will review within 24 hours.' });
});



// ----------------------------------------------------
// Stage 3: Service catalogue, client assignments and lifecycle
// ----------------------------------------------------

app.get('/api/admin/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const services = await db.query<Service>('SELECT * FROM services ORDER BY is_active DESC, name ASC');
  return c.json({ services });
});

app.post('/api/admin/services', requireAdmin, async (c) => {
  const parsed = CreateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const d = parsed.data;
  const id = 'svc-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO services (id, name, description, category, pricing_model, base_price_cents, currency, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, d.name, d.description || null, d.category, d.pricing_model, d.base_price_cents, d.currency, d.is_active ? 1 : 0, now, now]
  );
  await logAuditEvent(db, c.get('user').id, null, 'SERVICE_CREATED', 'SERVICE', id, { name: d.name }, c.req.header('cf-connecting-ip') || null);
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [id]);
  return c.json({ success: true, service }, 201);
});

app.put('/api/admin/services/:id', requireAdmin, async (c) => {
  const parsed = UpdateServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Service not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE services SET name = ?, description = ?, category = ?, pricing_model = ?, base_price_cents = ?, currency = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [d.name ?? existing.name, d.description === undefined ? existing.description : d.description, d.category ?? existing.category, d.pricing_model ?? existing.pricing_model, d.base_price_cents ?? existing.base_price_cents, d.currency ?? existing.currency, d.is_active === undefined ? existing.is_active : (d.is_active ? 1 : 0), now, existing.id]
  );
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ?', [existing.id]);
  return c.json({ success: true, service });
});

app.get('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [c.req.param('id')]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [client.id]
  );
  return c.json({ client_services: services });
});

app.post('/api/admin/clients/:id/services', requireAdmin, async (c) => {
  const parsed = AssignClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const clientId = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const d = parsed.data;
  const service = await db.queryFirst<Service>('SELECT * FROM services WHERE id = ? AND is_active = 1', [d.service_id]);
  if (!service) return c.json({ error: 'Not Found', message: 'Active service not found.' }, 404);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE client_id = ? AND service_id = ?', [clientId, d.service_id]);
  if (existing) return c.json({ error: 'Conflict', message: 'This service is already assigned to this client. Update the existing assignment instead.' }, 409);
  const id = 'cservice-' + crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute(
    'INSERT INTO client_services (id, client_id, service_id, status, agreed_price_cents, billing_frequency, start_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, clientId, d.service_id, 'active', d.agreed_price_cents, d.billing_frequency, d.start_date || now.slice(0, 10), d.notes || null, now, now]
  );
  await logAuditEvent(db, c.get('user').id, clientId, 'CLIENT_SERVICE_ASSIGNED', 'CLIENT_SERVICE', id, { service_id: d.service_id, agreed_price_cents: d.agreed_price_cents }, c.req.header('cf-connecting-ip') || null);
  const assignment = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [id]
  );
  return c.json({ success: true, client_service: assignment }, 201);
});

app.put('/api/admin/client-services/:id', requireAdmin, async (c) => {
  const parsed = UpdateClientServiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const existing = await db.queryFirst<ClientService>('SELECT * FROM client_services WHERE id = ?', [c.req.param('id')]);
  if (!existing) return c.json({ error: 'Not Found', message: 'Client service assignment not found.' }, 404);
  const d = parsed.data;
  const now = new Date().toISOString();
  await db.execute(
    'UPDATE client_services SET status = ?, agreed_price_cents = ?, billing_frequency = ?, notes = ?, updated_at = ? WHERE id = ?',
    [d.status ?? existing.status, d.agreed_price_cents ?? existing.agreed_price_cents, d.billing_frequency ?? existing.billing_frequency, d.notes ?? existing.notes ?? null, now, existing.id]
  );
  const updated = await db.queryFirst<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.category AS service_category FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.id = ?', [existing.id]
  );
  await logAuditEvent(db, c.get('user').id, existing.client_id, 'CLIENT_SERVICE_UPDATED', 'CLIENT_SERVICE', existing.id, d, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, client_service: updated });
});

app.patch('/api/admin/clients/:id/status', requireAdmin, async (c) => {
  const parsed = UpdateClientStatusSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Validation Error', details: parsed.error.format() }, 400);
  const db = getDb(c.env?.DB);
  const id = c.req.param('id') || '';
  const client = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
  const now = new Date().toISOString();
  await db.execute('UPDATE clients SET status = ?, updated_at = ? WHERE id = ?', [parsed.data.status, now, id]);
  await logAuditEvent(db, c.get('user').id, id, 'CLIENT_STATUS_UPDATED', 'CLIENT', id, { from: client.status, to: parsed.data.status }, c.req.header('cf-connecting-ip') || null);
  const updated = await db.queryFirst<Client>('SELECT * FROM clients WHERE id = ?', [id]);
  return c.json({ success: true, client: updated });
});

app.get('/api/portal/my-services', requireAuth, async (c) => {
  const user = c.get('user');
  if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden', message: 'Client account required.' }, 403);
  const db = getDb(c.env?.DB);
  const services = await db.query<ClientService>(
    'SELECT cs.*, s.name AS service_name, s.description AS service_description, s.category AS service_category, s.pricing_model FROM client_services cs JOIN services s ON s.id = cs.service_id WHERE cs.client_id = ? ORDER BY cs.created_at DESC',
    [user.client_id]
  );
  return c.json({ client_services: services });
});


// Legacy manual preview and website-level approval are disabled. All approvals reference immutable builds.
app.put('/api/admin/websites/:id/preview', requireAdmin, async (c) => {
  return c.json({ error: 'Gone', message: 'Manual preview URLs are disabled. Create a versioned production build instead.' }, 410);
});
app.post('/api/portal/websites/:id/approve', requireAuth, async (c) => {
  return c.json({ error: 'Gone', message: 'Approval must reference the exact immutable build shown in client review.' }, 410);
});

// Stage 7: Tenant website editor, media and domain provisioning
// ----------------------------------------------------
function parseWebsiteContent(raw: string): any {
  try { const value = JSON.parse(raw || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
function boundedText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
app.get('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  return c.json({ content: parseWebsiteContent(website.config_json) });
});
app.put('/api/portal/websites/:id/content', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) {
    await logAuditEvent(db, user.id, user.client_id, 'TENANT_ISOLATION_VIOLATION_BLOCKED', 'WEBSITE_CONTENT', website.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const current = parseWebsiteContent(website.config_json);
  const content = body && typeof body === 'object' && body.content && typeof body.content === 'object' ? body.content : body;
  const next = { ...current };
  const fields = ['business_name','tagline','intro','about','phone','email','address'];
  for (const field of fields) next[field] = boundedText(content[field], field === 'about' || field === 'intro' ? 3000 : 240);
  if (Array.isArray(content.services)) {
    if (content.services.length > 20) return c.json({ error: 'Validation Error', message: 'A website can have up to 20 services.' }, 400);
    next.services = content.services.map((item: any) => ({ name: boundedText(item?.name,100), description: boundedText(item?.description,600), price: boundedText(item?.price,100) })).filter((item: any) => item.name);
  }
  if (user.role === 'admin') {
    if (typeof content.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(content.primary_color)) next.primary_color = content.primary_color;
    if (content.hero_asset_id === null || typeof content.hero_asset_id === 'string') {
      if (content.hero_asset_id) {
        const asset = await db.queryFirst('SELECT id FROM website_assets WHERE id = ? AND website_id = ? AND client_id = ?', [content.hero_asset_id, website.id, website.client_id]);
        if (!asset) return c.json({ error: 'Validation Error', message: 'Image does not belong to this website.' }, 400);
      }
      next.hero_asset_id = content.hero_asset_id;
    }
  }
  const now = new Date().toISOString();
  await db.execute('UPDATE websites SET config_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), now, website.id]);
  await logAuditEvent(db, user.id, website.client_id, 'WEBSITE_CONTENT_UPDATED', 'WEBSITE', website.id, { fields: fields.filter(f => content[f] !== undefined) }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, content: next, updated_at: now });
});
app.post('/api/admin/websites/:id/assets', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const dataUrl = typeof body.data_url === 'string' ? body.data_url : '';
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|avif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return c.json({ error: 'Validation Error', message: 'Upload a JPG, PNG, WebP or AVIF image.' }, 400);
  const binary = atob(match[2]); const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) return c.json({ error: 'Validation Error', message: 'Images must be smaller than 5 MB.' }, 400);
  const id = 'asset-' + crypto.randomUUID(); const fileName = boundedText(body.file_name,160) || 'website-image';
  const storage = c.env?.STORAGE; let objectKey: string | null = null; let dataBase64: string | null = null;
  if (storage && typeof storage.put === 'function') {
    objectKey = `${website.client_id}/${website.id}/${id}`;
    await storage.put(objectKey, bytes, { httpMetadata: { contentType: match[1] } });
  } else {
    if (bytes.byteLength > 600 * 1024) return c.json({ error: 'Storage Not Configured', message: 'Connect the R2 STORAGE binding to upload images larger than 600 KB.' }, 413);
    dataBase64 = match[2];
  }
  const now = new Date().toISOString();
  await db.execute('INSERT INTO website_assets (id, website_id, client_id, file_name, content_type, byte_size, object_key, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id,website.id,website.client_id,fileName,match[1],bytes.byteLength,objectKey,dataBase64,now]);
  await logAuditEvent(db,c.get('user').id,website.client_id,'WEBSITE_ASSET_UPLOADED','WEBSITE_ASSET',id,{content_type:match[1],byte_size:bytes.byteLength},c.req.header('cf-connecting-ip')||null);
  return c.json({ success:true, asset:{ id,file_name:fileName,content_type:match[1],byte_size:bytes.byteLength,url:`/media/${id}` } },201);
});

app.post('/api/admin/domains/:id/provision', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);
  const websiteApproval=await db.queryFirst<any>('SELECT approval_status FROM websites WHERE id=? AND client_id=?',[domain.website_id,domain.client_id]);
  if(websiteApproval?.approval_status!=='approved')return c.json({error:'Preview Approval Required',message:'The client must approve the exact website preview before domain provisioning.'},409);

  const token = c.env?.CF_API_TOKEN;
  const zoneId = c.env?.CF_SAAS_ZONE_ID;
  const origin = (c.env?.CF_SAAS_ORIGIN || '').trim().toLowerCase();
  const workerName = 'novel-web-agency';
  if (!token || !zoneId || !origin) {
    const instructions = {
      state: 'configuration_required',
      message: 'Configure a dedicated Cloudflare for SaaS zone and its fallback hostname before provisioning customer domains.',
      required: ['CF_API_TOKEN', 'CF_SAAS_ZONE_ID', 'CF_SAAS_ORIGIN']
    };
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Configuration Required', instructions }, 409);
  }

  const cf = async (path: string, method = 'GET', body?: any) => {
    const response = await fetch('https://api.cloudflare.com/client/v4' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const result: any = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      const detail = Array.isArray(result.errors) ? result.errors.map((item: any) => item.message).join('; ') : 'Cloudflare API request failed.';
      throw new Error(detail);
    }
    return result.result;
  };

  try {
    // The SaaS fallback hostname must be a proxied originless AAAA record.
    const dnsRows = await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records?type=AAAA&name=' + encodeURIComponent(origin));
    if (!Array.isArray(dnsRows) || dnsRows.length === 0) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/dns_records', 'POST', {
        type: 'AAAA', name: origin, content: '100::', proxied: true, ttl: 1
      });
    } else if (dnsRows[0].content !== '100::' || dnsRows[0].proxied !== true) {
      return c.json({ error: 'Fallback DNS Conflict', message: 'The configured SaaS fallback hostname already has a different DNS record. Use a dedicated hostname with a proxied AAAA record pointing to 100::; existing records were not changed.' }, 409);
    }

    await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin', 'PUT', { origin });
    const fallbackState = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/fallback_origin');
    if (fallbackState?.status !== 'active') {
      const instructions = { state: fallbackState?.status || 'pending', fallback_origin: origin, errors: fallbackState?.errors || [], message: 'Cloudflare is still activating the SaaS fallback origin. Retry domain provisioning after its status becomes active.' };
      await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]);
      return c.json({ error: 'Fallback Origin Not Ready', instructions }, 409);
    }

    // Route all hostnames in the dedicated SaaS zone through this Worker.
    const routes = await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes');
    const wildcard = Array.isArray(routes) ? routes.find((route: any) => route.pattern === '*/*') : null;
    if (wildcard && wildcard.script !== workerName) {
      return c.json({ error: 'Worker Route Conflict', message: 'The dedicated SaaS zone already has a wildcard Worker route assigned to another script. No existing route was replaced.' }, 409);
    }
    if (!wildcard) {
      await cf('/zones/' + encodeURIComponent(zoneId) + '/workers/routes', 'POST', { pattern: '*/*', script: workerName });
    }

    const hostname = await cf('/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames', 'POST', {
      hostname: domain.domain_name,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
      custom_metadata: { website_id: domain.website_id, client_id: domain.client_id }
    });
    if (!hostname?.id) throw new Error('Cloudflare did not return a custom hostname ID.');

    const cnameTarget = (c.env?.CF_SAAS_TARGET || origin).trim().toLowerCase().replace(/\\.$/, '');
    const records = [
      { type: 'CNAME', name: domain.domain_name, content: cnameTarget, proxied: false },
      ...(hostname.ownership_verification ? [{ type: 'TXT', name: hostname.ownership_verification.name, content: hostname.ownership_verification.value, proxied: false }] : [])
    ];
    const instructions = {
      state: hostname.status,
      fallback_origin: origin,
      cname_target: cnameTarget,
      records,
      ssl_validation: hostname.ssl?.validation_records || [],
      message: 'Add the listed DNS records at the customer domain provider. Cloudflare will activate the hostname and TLS certificate after validation. The SaaS zone wildcard route sends customer traffic to this Worker.'
    };
    await db.execute(
      'UPDATE domains SET cf_custom_hostname_id = ?, cf_ssl_status = ?, status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?',
      [hostname.id, hostname.ssl?.status || 'pending_validation', 'dns_verification', JSON.stringify(instructions), new Date().toISOString(), domain.id]
    );
    await logAuditEvent(db, c.get('user').id, domain.client_id, 'DOMAIN_CLOUDFLARE_PROVISION_REQUESTED', 'DOMAIN', domain.id, { hostname: domain.domain_name, cloudflare_hostname_id: hostname.id }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, domain: await db.queryFirst('SELECT * FROM domains WHERE id = ?', [domain.id]), instructions });
  } catch (error: any) {
    const message = String(error?.message || 'Cloudflare domain provisioning failed.');
    await db.execute('UPDATE domains SET status = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?', ['failed', JSON.stringify({ state: 'failed', message }), new Date().toISOString(), domain.id]);
    return c.json({ error: 'Cloudflare Provisioning Failed', message }, 502);
  }
});


// Publish an approved website to its stable public URL.
app.post('/api/admin/websites/:id/publish', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const hosting=await db.queryFirst<any>("SELECT hosting_status,hosting_plan_key,paid_cents,total_cents FROM client_orders WHERE client_id=? ORDER BY updated_at DESC LIMIT 1",[website.client_id]);
  if(hosting?.hosting_status!=='active')return c.json({error:'Hosting Subscription Required',message:"Production publishing is blocked until the client's managed hosting or care subscription is active."},409);
  if(Number(hosting.paid_cents)<Number(hosting.total_cents))return c.json({error:'Project Balance Due',message:'The full agency project balance must be verified by Whop before production publishing.'},409);
  const latestBuild = await db.queryFirst<any>("SELECT * FROM website_builds WHERE website_id = ? ORDER BY build_number DESC LIMIT 1", [website.id]);
  if (!latestBuild || latestBuild.status !== 'approved' || !latestBuild.client_approved_at || !latestBuild.internal_approved_at) {
    return c.json({ error: 'Build Approval Required', message: 'The latest immutable build must pass internal and client approval before publishing.' }, 409);
  }
  const activeDomain=await db.queryFirst<any>("SELECT id,domain_name FROM domains WHERE website_id=? AND status='active' ORDER BY is_primary DESC,updated_at DESC LIMIT 1",[website.id]);
  if(!activeDomain)return c.json({error:'Active Domain Required',message:'Connect and verify the client\'s real domain in Domains & Credentials before production publication.'},409);
  const now = new Date().toISOString();
  await db.execute("UPDATE website_builds SET status = 'published', published_at = ?, updated_at = ? WHERE id = ? AND status = 'approved'", [now, now, latestBuild.id]);
  await db.execute("UPDATE websites SET config_json = ?, status = 'active', updated_at = ? WHERE id = ?", [latestBuild.snapshot_json, now, website.id]);
  const publicUrl='https://'+String(activeDomain.domain_name).toLowerCase();
  await db.execute("UPDATE client_orders SET delivery_url=?,project_status='delivered',project_progress=100,delivery_approved_at=COALESCE(delivery_approved_at,?),updated_at=? WHERE client_id=?",[publicUrl,now,now,website.client_id]);
  await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_PUBLISHED', 'WEBSITE', website.id, { slug: website.slug, public_url: publicUrl }, c.req.header('cf-connecting-ip') || null);
  return c.json({ success: true, website: await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [website.id]), public_url: publicUrl });
});

app.post('/api/public/websites/:id/enquiries', async (c) => {
  const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>("SELECT * FROM websites WHERE id = ? AND status = 'active'", [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (website.status !== 'active' && !(await validPreviewSubmission(db,website.id,body))) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (boundedText(body.website_url, 200)) return c.json({ success: true });
  const name = boundedText(body.name, 100);
  const phone = boundedText(body.phone, 50);
  const email = boundedText(body.email, 180).toLowerCase();
  const service = boundedText(body.service, 120);
  const message = boundedText(body.message, 2000);
  if (!name || !phone || message.length < 8 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return c.json({ error: 'Validation Error', message: 'Enter your name, email, phone and a message of at least 8 characters.' }, 400);
  }
  const ip = c.req.header('cf-connecting-ip') || 'unknown';
  const limitKey = 'public_enquiry:' + hashToken(ip + ':' + website.id).slice(0, 48);
  const now = Date.now();
  const limit = await checkRateLimit(db, 'public_enquiry', limitKey, 6, 60 * 60 * 1000, { secret: c.env?.RATE_LIMIT_SECRET, isProduction: isProductionEnv(c) });
  if (!limit.allowed) return c.json({ error: 'Too Many Requests', message: 'Please wait before sending another enquiry.' }, 429);
  const id = 'enq-' + crypto.randomUUID();
  const submittedAt=new Date(now).toISOString();
  const existingCustomer=await db.queryFirst<any>('SELECT id FROM website_customers WHERE website_id=? AND phone=?',[website.id,phone]);
  if(existingCustomer)await db.execute('UPDATE website_customers SET name=?,email=?,last_seen_at=? WHERE id=?',[name,email||null,submittedAt,existingCustomer.id]);
  else await db.execute('INSERT INTO website_customers(id,client_id,website_id,name,email,phone,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)',['cust-'+crypto.randomUUID(),website.client_id,website.id,name,email||null,phone,submittedAt,submittedAt]);
  await db.execute('INSERT INTO website_enquiries (id, client_id, website_id, name, email, phone, service, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, website.client_id, website.id, name, email || null, phone, service || null, message, submittedAt]);
  let externalSync='not_configured';
  const external=await db.queryFirst<any>("SELECT * FROM website_integrations WHERE website_id=? AND feature='enquiries' AND mode='external' LIMIT 1",[website.id]);
  if(external?.status==='connected'){
    let settings:any={};try{settings=JSON.parse(external.settings_json||'{}')}catch{}
    const result=await executeConfiguredIntegrationAction(db,c.env,website.id,'enquiries',boundedText(settings.action_name,80)||'create_enquiry',{customer:{name,email:email||null,phone},service:service||null,message,enquiry_id:id});
    externalSync=result.ok?'synced':'failed';
  }
  await notifyWebsiteOwner(db,c.env,website.client_id,website.id,'New website enquiry / estimate request',name+' submitted a request. Service: '+(service||'not specified')+'. Phone: '+phone+'. Email: '+(email||'not provided')+'. Message: '+message);
  if(email)await notifyEnquiryCustomer(db,c.env,website.id,email,website.name||'the business');
  await notifyWebsiteOwnerSms(db,c.env,website.client_id,website.id,'New website enquiry from '+name+'. Call '+phone+'. '+message);
  return c.json({ success: true, message: externalSync==='failed'?'Your enquiry was saved. External provider synchronization needs attention.':'Your enquiry has been sent.', external_sync:externalSync }, 201);
});

app.get('/api/admin/websites/:id/enquiries', requireAdmin, async c => {
  const db=getDb(c.env?.DB);
  const website=await db.queryFirst<Website>('SELECT * FROM websites WHERE id=?',[c.req.param('id')]);
  if(!website)return c.json({error:'Not Found',message:'Website not found.'},404);
  return c.json({enquiries:await db.query('SELECT id,name,email,phone,service,message,status,created_at FROM website_enquiries WHERE website_id=? AND client_id=? ORDER BY created_at DESC LIMIT 200',[website.id,website.client_id])});
});

app.get('/api/portal/websites/:id/enquiries', requireAuth, async (c) => {
  const user = c.get('user'); const db = getDb(c.env?.DB);
  const website = await db.queryFirst<Website>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
  if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
  if (user.role === 'client' && website.client_id !== user.client_id) return c.json({ error: 'Forbidden', message: 'Access denied.' }, 403);
  return c.json({ enquiries: await db.query('SELECT id,name,email,phone,service,message,status,created_at FROM website_enquiries WHERE website_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 100', [website.id, website.client_id]) });
});


app.post('/api/admin/domains/:id/refresh', requireAdmin, async (c) => {
  const db = getDb(c.env?.DB);
  const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
  if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);
  if (!domain.cf_custom_hostname_id || !c.env?.CF_API_TOKEN || !c.env?.CF_SAAS_ZONE_ID) {
    return c.json({ error: 'Not Ready', message: 'Cloudflare hostname provisioning has not been configured for this domain.' }, 409);
  }
  const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(c.env.CF_SAAS_ZONE_ID)}/custom_hostnames/${encodeURIComponent(domain.cf_custom_hostname_id)}`, {
    headers: { Authorization: `Bearer ${c.env.CF_API_TOKEN}` }
  });
  const result: any = await response.json().catch(() => ({}));
  if (!response.ok || !result.success || !result.result) return c.json({ error: 'Cloudflare Lookup Failed', message: 'Could not refresh the domain status.' }, 502);
  const item = result.result;
  const active = item.status === 'active' && item.ssl?.status === 'active';
  const now = new Date().toISOString();
  await db.execute('UPDATE domains SET status = ?, cf_ssl_status = ?, dns_instructions_json = ?, last_checked_at = ?, updated_at = ? WHERE id = ?', [
    active ? 'active' : 'dns_verification', item.ssl?.status || item.status || 'pending',
    JSON.stringify({ state: item.status, ssl_status: item.ssl?.status, validation_records: item.ssl?.validation_records || [], ownership_verification: item.ownership_verification || null, verification_errors: item.verification_errors || [] }),
    now, now, domain.id
  ]);
  return c.json({ success: true, status: active ? 'active' : 'dns_verification', ssl_status: item.ssl?.status || item.status });
});


// Client onboarding coordinator: invitation -> profile -> payment -> dashboard

app.get('/api/portal/onboarding', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client) return c.json({error:'Not Found'},404);
  let profile:Record<string,any>={};
  try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  const contract=await db.queryFirst<any>("SELECT id,title,status,manual_signing_url,opened_at,returned_at,contract_hold,admin_note FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[client.id]);
  return c.json({client:{id:client.id,name:client.name,company:client.company,contact_email:client.contact_email,onboarding_stage:client.onboarding_stage||'existing',payment_stage:client.payment_stage||'not_started',profile,contract:contract||null}});
});


app.post('/api/portal/onboarding/portfolio-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT onboarding_stage FROM clients WHERE id=?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  if(!['invited','portfolio'].includes(client.onboarding_stage||'invited'))return c.json({error:'Conflict',message:'Portfolio introduction has already been completed.'},409);
  await db.execute("UPDATE clients SET onboarding_stage='business_info',updated_at=? WHERE id=?",[new Date().toISOString(),user.client_id]);
  return c.json({success:true,next_stage:'business_info'});
});

app.put('/api/portal/onboarding/business-profile', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id) return c.json({error:'Forbidden'},403);
  const body=await c.req.json().catch(()=>({}));
  const company=boundedText(body.company,160);
  const category=boundedText(body.category,120);
  const phone=boundedText(body.phone,50);
  const email=boundedText(body.email,180).toLowerCase();
  const address=boundedText(body.address,300);
  const about=boundedText(body.about,3000);
  const services=boundedText(body.services,2000);
  const website=boundedText(body.website,300);
  const contactName=boundedText(body.contact_name,120);
  if(company.length<2||category.length<2||phone.length<5||!/^\S+@\S+\.\S+$/.test(email)||address.length<4||about.length<20){
    return c.json({error:'Validation Error',message:'Complete the required business name, category, phone, email, address and business description.'},400);
  }
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id = ?',[user.client_id]);
  if(!client)return c.json({error:'Not Found'},404);
  const profile={company,category,phone,email,address,about,services,website,contact_name:contactName};
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET name=?,company=?,business_profile_json=?,onboarding_stage='contract',updated_at=? WHERE id=?",[contactName||client.name,company,JSON.stringify(profile),now,client.id]);
  await logAuditEvent(db,user.id,client.id,'CLIENT_BUSINESS_PROFILE_SAVED','CLIENT_ONBOARDING',client.id,{fields:['company','category','phone','email','address','about']},c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next_stage:'payment'});
});

// Client-only fixed-price checkout intent. The browser never chooses an amount or plan ID.
app.post('/api/portal/onboarding/checkout-intent', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const body=await c.req.json().catch(()=>({}));
  const planKey=String(body.plan_key||'');
  if(!Object.prototype.hasOwnProperty.call(WHOP_PLAN_PRICES,planKey))return c.json({error:'Validation Error',message:'Choose one of the three available plans.'},400);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
  if(!client || client.onboarding_stage!=='payment')return c.json({error:'Conflict',message:'Complete your business information before opening checkout.'},409);
  const latestContract=await db.queryFirst<any>("SELECT returned_at,contract_hold FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[client.id]);
  if(latestContract && (!latestContract.returned_at || latestContract.contract_hold))return c.json({error:'Contract Required',message:'Return from your assigned signing page before continuing to payment. If your contract is on hold, contact the agency.'},409);
  const configured=await db.queryFirst<any>('SELECT plan_id,checkout_url FROM whop_plan_config WHERE plan_key=? AND company_id=(SELECT company_id FROM whop_company_config WHERE id=?)',[planKey,'primary']);
  if(!configured?.plan_id || !configured?.checkout_url)return c.json({error:'Configuration Required',message:'The Whop checkout plan has not been configured.'},503);
  const apiKey=c.env?.WHOP_API_KEY || (typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
  if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is temporarily unavailable.'},503);
  const pricingSync=await ensureWhopPlanPricing(apiKey,configured.plan_id,planKey);
  if(!pricingSync.ok){
    console.error('[WHOP_PLAN_PRICING_SYNC_FAILED]',{planKey,reason:pricingSync.reason});
    return c.json({error:'Plan Pricing Verification Failed',message:'This plan is temporarily unavailable because its Whop price could not be verified. No checkout was opened and no payment was taken.'},503);
  }
  const now=new Date();
  const expiresAt=new Date(now.getTime()+24*60*60*1000).toISOString();
  await db.execute("UPDATE whop_checkout_intents SET status='expired',updated_at=? WHERE client_id=? AND status='pending'",[now.toISOString(),client.id]);
  const id='whop-intent-'+crypto.randomUUID();
  await db.execute('INSERT INTO whop_checkout_intents (id,client_id,plan_key,plan_id,amount_cents,status,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    [id,client.id,planKey,configured.plan_id,WHOP_PLAN_PRICES[planKey],'pending',expiresAt,now.toISOString(),now.toISOString()]);
  const redirectUrl=new URL('/welcome?payment_return=1',c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev').toString();
  const checkoutResponse=await fetch('https://api.whop.com/api/v1/checkout_configurations',{
    method:'POST',
    headers:{Authorization:'Bearer '+apiKey,'Api-Version-Date':'2026-10-27-2','Content-Type':'application/json','Idempotency-Key':id},
    body:JSON.stringify({account_id:'biz_dNJUcgXngi3Nuv',plan_id:configured.plan_id,mode:'payment',redirect_url:redirectUrl,metadata:{nexus_intent_id:id,nexus_client_id:client.id}})
  });
  const checkout:any=await checkoutResponse.json().catch(()=>({}));
  const purchaseUrl=String(checkout.purchase_url||'');
  let parsedPurchaseUrl:URL|null=null;
  try{parsedPurchaseUrl=new URL(purchaseUrl);}catch{}
  if(!checkoutResponse.ok || !parsedPurchaseUrl || parsedPurchaseUrl.protocol!=='https:' || !['whop.com','www.whop.com'].includes(parsedPurchaseUrl.hostname.toLowerCase()) || !parsedPurchaseUrl.pathname.startsWith('/checkout/')){
    await db.execute("UPDATE whop_checkout_intents SET status='failed',updated_at=? WHERE id=? AND status='pending'",[new Date().toISOString(),id]);
    console.error('[WHOP_CHECKOUT_CONFIGURATION_FAILED]',{status:checkoutResponse.status,planKey});
    return c.json({error:'Checkout Unavailable',message:'Whop could not prepare the secure checkout page. Please try again.'},502);
  }
  return c.json({success:true,intent_id:id,plan_id:configured.plan_id,checkout_url:purchaseUrl,redirect_url:redirectUrl,expires_at:expiresAt,customer:{name:client.name,email:client.contact_email}});
});

app.get('/api/portal/onboarding/payment-status', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT onboarding_stage,payment_stage FROM clients WHERE id=?',[user.client_id]);
  const latest=await db.queryFirst<any>('SELECT plan_key,status,expires_at FROM whop_checkout_intents WHERE client_id=? ORDER BY created_at DESC LIMIT 1',[user.client_id]);
  return c.json({paid:client?.payment_stage==='paid',stage:client?.onboarding_stage,payment_stage:client?.payment_stage,intent:latest||null});
});

app.post('/api/portal/onboarding/payment-continue', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT payment_stage,onboarding_stage FROM clients WHERE id=?',[user.client_id]);
  if(client?.payment_stage!=='paid')return c.json({error:'Conflict',message:'A verified successful Whop payment is required before continuing.'},409);
  const latestContract=await db.queryFirst<any>("SELECT contract_hold FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(latestContract?.contract_hold)return c.json({error:'Contract On Hold',message:'Your contract requires agency review before onboarding can continue.'},409);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET onboarding_stage='onboarding',updated_at=? WHERE id=? AND onboarding_stage='payment'",[now,user.client_id]);
  return c.json({success:true,next_stage:'onboarding',payment_status:'paid'});
});

app.post('/api/portal/onboarding/complete', requireAuth, async (c) => {
  const user=c.get('user');
  if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
  const db=getDb(c.env?.DB);
  const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
  if(!client || client.payment_stage!=='paid' || client.onboarding_stage!=='onboarding') return c.json({error:'Conflict',message:'A verified payment or the designated test-only skip is required before finishing onboarding.'},409);
  const latestContract=await db.queryFirst<any>("SELECT contract_hold FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1",[user.client_id]);
  if(latestContract?.contract_hold)return c.json({error:'Contract On Hold',message:'Your contract requires agency review before onboarding can continue.'},409);
  const body=await c.req.json().catch(()=>({}));
  let profile:Record<string,any>={};try{profile=JSON.parse(client.business_profile_json||'{}');}catch{}
  profile.logo_url=boundedText(body.logo_url,1000);
  profile.brand_assets=boundedText(body.brand_assets,2000);
  profile.website_goals=boundedText(body.website_goals,2000);
  profile.additional_notes=boundedText(body.additional_notes,3000);
  const now=new Date().toISOString();
  await db.execute("UPDATE clients SET business_profile_json=?,onboarding_stage='complete',onboarding_completed_at=?,updated_at=? WHERE id=?",[JSON.stringify(profile),now,now,user.client_id]);
  await logAuditEvent(db,user.id,user.client_id,'CLIENT_ONBOARDING_COMPLETED','CLIENT_ONBOARDING',user.client_id,null,c.req.header('cf-connecting-ip')||null);
  return c.json({success:true,next:'/portal'});
});
