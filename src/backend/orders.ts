import { Hono } from 'hono';
import crypto from 'node:crypto';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import { sendAgreementCopy } from './orderEmail';

const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
export const WHOP_ORDER_CHECKOUT_API_VERSION = '2026-10-27-2';
export const WHOP_ORDER_CHECKOUT_VERSION = 4;

export function buildWhopOrderCheckoutPayload(input: {
  accountId: string;
  amountCents: number;
  title: string;
  description: string;
  redirectUrl: string;
  metadata: Record<string, string>;
}) {
  return {
    account_id: input.accountId,
    variant: {
      billing_type: 'one_time',
      initial_price: input.amountCents / 100,
      currency: 'usd',
      title: input.title,
      description: input.description,
      visibility: 'hidden',
      unlimited_stock: true
    },
    mode: 'payment',
    redirect_url: input.redirectUrl,
    metadata: input.metadata,
    force_create_new_plan: true
  };
}

export function extractWhopOrderVariantId(checkout: any): string {
  const value = checkout?.variant?.id ?? checkout?.variant_id ?? checkout?.plan?.id ?? checkout?.plan_id;
  return typeof value === 'string' ? value : '';
}

export function isValidWhopOrderCheckoutUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && ['whop.com', 'www.whop.com'].includes(url.hostname.toLowerCase())
      && url.pathname.startsWith('/checkout/')
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

const agreement = {
  version: 3,
  title: 'Website Design, Ownership & Managed Hosting Agreement',
  sections: [
    { title: 'Project scope', body: 'We will build the website features included in the package you selected. Anything outside that package needs your written approval and may cost extra.' },
    { title: 'Client responsibilities', body: 'You will send accurate business details, text, photos, logos and any access we need. You will review drafts and reply to our questions.' },
    { title: 'Timeline and revisions', body: 'We start after the 50% deposit and the materials we need. We will share an estimated timeline. Delays in receiving your content or feedback can move the launch date. Your package includes only the listed revisions.' },
    { title: 'Project payment', body: 'Pay the 50% deposit before production starts. Pay the remaining 50% after the completed website is ready and before production launch. Domain registration and third-party services are separate unless your package says otherwise.' },
    { title: 'Client ownership and agency authorization', body: 'After all project payments clear, you own the website created specifically for your business, including its original source code, design, content, business data and project assets, subject to third-party licences. You authorize Novel Web Agency to build, host, deploy, operate, secure, back up and maintain the website for as long as you use our managed hosting service. This authorization does not transfer ownership of your website to the Agency.' },
    { title: 'Mandatory managed hosting', body: 'Novel Web Agency builds and operates websites exclusively within its managed hosting infrastructure. Every production website must have an active Novel Web Agency hosting subscription. The available subscriptions are Hosting Only ($25 every 30 days), Essential ($49 every 30 days), Growth ($89 every 30 days) and Pro ($139 every 30 days). Essential, Growth and Pro include hosting; their prices are not added to the $25 Hosting Only price. A production launch is not available until the first hosting subscription payment is confirmed.' },
    { title: 'Billing and renewal', body: 'The first hosting or care subscription payment is due when the website is approved for production launch. The subscription renews automatically every 30 days from the first successful payment, not on a fixed calendar date. Whop processes recurring payments. You may cancel future renewals through the available account or by contacting the Agency; cancellation does not refund a service period already paid.' },
    { title: 'Hosting scope and care limits', body: 'Hosting Only includes managed hosting, SSL, basic availability monitoring and infrastructure operation. It does not include routine content edits, ongoing SEO, feature development or unlimited technical support. Essential, Growth and Pro include the care services and monthly editing time stated in the selected plan. Work outside the selected plan requires your approval and may be billed separately. Failures caused by Agency-managed hosting, Agency code or Agency platform operations are investigated and corrected without an additional repair fee. Changes made by you, another developer or an unrelated provider may require separately quoted work.' },
    { title: 'Infrastructure and domain', body: 'You own your registered domain and business content. Novel Web Agency owns or controls its hosting accounts, servers, deployment systems and internal operating tools. You receive the website access and controls described in your client portal. The Agency may configure your domain for the hosted website with your authorization.' },
    { title: 'Backups, availability and response', body: 'Backup frequency, monitoring, support channels and response targets depend on the selected subscription. Response targets are targets for an initial response or recovery effort, not a guarantee of uninterrupted availability or a guaranteed resolution time. Backups are subject to the retention and restoration scope of the selected plan.' },
    { title: 'Cancellation, export and exit', body: 'Either party may end the managed hosting service with 30 days written notice, except where immediate suspension is reasonably necessary for non-payment, security, legal compliance or abuse. If hosting is cancelled or payment remains unpaid, the Agency may suspend production hosting after notice and any applicable grace period. You retain ownership of your website and may request an export of your source code, content and eligible project data. Exports do not include Agency-owned hosting infrastructure, internal systems, credentials, proprietary tools or third-party assets that cannot legally be transferred. The Agency will provide the export within 30 days after the effective end date, subject to applicable law and the agreement.' },
    { title: 'Third-party services and liability', body: 'Third-party software, fonts, plugins, APIs and integrations remain subject to their own licences and provider terms. The Agency is not responsible for outages or changes caused by third-party providers. To the extent permitted by applicable law, liability is limited as stated in the signed service terms; nothing in this agreement excludes liability that cannot legally be excluded.' },
    { title: 'Cancellation and communication', body: 'Tell us in writing if you want to stop or change the project. You must pay for work already completed and third-party costs you approved. Project updates, approvals, subscription selection and service requests stay in your client portal.' }
  ]
};


export function registerOrderRoutes(app: Hono<Env>) {
  app.get('/api/admin/order-packages', requireAdmin, async c => {
    const db=getDb(c.env?.DB);
    return c.json({packages:await db.query<any>('SELECT * FROM order_packages ORDER BY sort_order')});
  });
  app.put('/api/admin/order-packages', requireAdmin, async c => {
    const body=await c.req.json().catch(()=>({}));
    if(!Array.isArray(body.packages)||body.packages.length!==3) return c.json({error:'Validation Error',message:'Exactly three package options are required.'},400);
    const db=getDb(c.env?.DB); const now=new Date().toISOString();
    const keys=['basic','standard','premium'];
    for(let i=0;i<3;i++){
      const p=body.packages[i]; const key=keys[i]; const name=text(p?.name,80); const description=text(p?.description,500);
      const price=Number(p?.price_cents); const features=Array.isArray(p?.features)?p.features.slice(0,12).map((x:unknown)=>text(x,180)).filter(Boolean):[];
      if(!name||!Number.isSafeInteger(price)||price<100||price>100000000) return c.json({error:'Validation Error',message:'Each package needs a name and a valid USD price.'},400);
      await db.execute('UPDATE order_packages SET name=?,price_cents=?,description=?,features_json=?,is_active=?,sort_order=?,updated_at=? WHERE package_key=?',[name,price,description,JSON.stringify(features),p?.is_active===false?0:1,i+1,now,key]);
    }
    await logAuditEvent(db,c.get('user').id,null,'ORDER_PACKAGES_UPDATED','ORDER_PACKAGE','catalogue',null,c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,packages:await db.query<any>('SELECT * FROM order_packages ORDER BY sort_order')});
  });
  app.get('/api/admin/orders', requireAdmin, async c => {
    const db=getDb(c.env?.DB);
    return c.json({orders:await db.query<any>('SELECT o.*,c.name AS client_name,c.company AS client_company,c.contact_email FROM client_orders o JOIN clients c ON c.id=o.client_id ORDER BY o.updated_at DESC')});
  });
  app.patch('/api/admin/orders/:id', requireAdmin, async c => {
    const db=getDb(c.env?.DB); const id=c.req.param('id'); const old=await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id]);
    if(!old)return c.json({error:'Not Found'},404);
    const b=await c.req.json().catch(()=>({})); const status=text(b.project_status,40); const progress=Number(b.project_progress);
    // Payment totals are authoritative only when a signed Whop webhook is
    // verified. Admin project-progress edits must never mark an order paid.
    if(Object.prototype.hasOwnProperty.call(b,'paid_cents'))return c.json({error:'Forbidden',message:'Payment totals are updated only by verified Whop payment events.'},403);
    if(status&&!['not_started','discovery','design','development','client_review','launch','delivered'].includes(status))return c.json({error:'Validation Error',message:'Invalid project status.'},400);
    if(!Number.isInteger(progress)||progress<0||progress>100)return c.json({error:'Validation Error',message:'Invalid project progress.'},400);
    const delivery=text(b.delivery_url,1000); const review=text(b.review_url,1000); const care=text(b.care_subscription_url,1000);
    for(const u of [delivery,review,care])if(u){try{const x=new URL(u);if(x.protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Links must be valid HTTPS URLs.'},400);}}
    const now=new Date().toISOString();
    await db.execute('UPDATE client_orders SET project_status=?,project_progress=?,delivery_url=?,review_url=?,care_subscription_url=?,delivery_approved_at=CASE WHEN ? IS NOT NULL AND ?=100 THEN COALESCE(delivery_approved_at,?) ELSE delivery_approved_at END,updated_at=? WHERE id=?',
      [status||old.project_status,progress,delivery||old.delivery_url,review||old.review_url,care||old.care_subscription_url,delivery||null,progress,now,now,id]);
    await logAuditEvent(db,c.get('user').id,old.client_id,'CLIENT_ORDER_UPDATED','CLIENT_ORDER',id,{project_status:status||old.project_status,project_progress:progress},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id])});
  });
  app.get('/api/admin/orders/:id/agreement', requireAdmin, async c => {
    const db=getDb(c.env?.DB),id=c.req.param('id');
    const order=await db.queryFirst<any>('SELECT o.id,o.client_id,o.package_name_snapshot,o.total_cents,o.agreement_signer,o.agreement_accepted_at,o.agreement_snapshot_json,(SELECT a.agreement_sha256 FROM client_order_agreement_acceptances a WHERE a.order_id=o.id ORDER BY a.accepted_at DESC LIMIT 1) AS agreement_sha256,cl.name AS client_name,cl.company AS client_company,cl.contact_email FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.id=?',[id]);
    if(!order||!order.agreement_accepted_at||!order.agreement_snapshot_json)return c.text('Signed agreement not found.',404);
    let snapshot:any;try{snapshot=JSON.parse(order.agreement_snapshot_json);}catch{return c.text('Signed agreement record is invalid.',500);}
    const esc=(v:any)=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]||ch));
    const sections=Array.isArray(snapshot.sections)?snapshot.sections.map((x:any)=>'<section><h2>'+esc(x.title)+'</h2><p>'+esc(x.body)+'</p></section>').join(''):'';
    const signature=typeof snapshot.signature_data_url==='string'&&snapshot.signature_data_url.startsWith('data:image/png;base64,')?'<img alt="Client drawn signature" src="'+snapshot.signature_data_url+'" style="max-width:320px;max-height:100px;border-bottom:1px solid #64748b">':'<p>Legacy acceptance record — no drawn signature stored.</p>';
    const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Signed project agreement</title><style>body{font:15px/1.6 Arial,sans-serif;color:#17231c;max-width:820px;margin:32px auto;padding:24px}header{border-bottom:2px solid #17231c;padding-bottom:18px}h1{font-size:28px}h2{font-size:17px;margin:24px 0 4px}p{white-space:pre-wrap}.meta{background:#f4f6f3;padding:16px;border-radius:10px}.signature{margin-top:28px}button{padding:10px 16px;background:#17231c;color:#fff;border:0;border-radius:7px}@media print{button{display:none}body{margin:0;max-width:none}}</style></head><body><button onclick="window.print()">Print / Save as PDF</button><header><h1>'+esc(snapshot.title||'Website Services Agreement')+'</h1><p>Version '+esc(snapshot.version||'')+'</p></header><div class="meta"><p><b>Client:</b> '+esc(order.client_company||order.client_name)+'</p><p><b>Email:</b> '+esc(order.contact_email)+'</p><p><b>Package:</b> '+esc(snapshot.package_name||order.package_name_snapshot)+'</p><p><b>Project total:</b> 
    const user=c.get('user'); if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB); const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
    let order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order){const id='ord-'+crypto.randomUUID();const now=new Date().toISOString();await db.execute('INSERT INTO client_orders (id,client_id,created_at,updated_at) VALUES (?,?,?,?)',[id,user.client_id,now,now]);order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id]);}
    let details:any={};try{details=JSON.parse(order.business_details_json||'{}');}catch{}
    const website=await db.queryFirst<any>(
      `SELECT w.id, w.name, w.preview_url, w.approval_status,
              b.id AS latest_build_id, b.build_number, b.status AS build_status,
              b.internal_approved_at, b.client_approved_at, b.preview_expires_at
       FROM websites w
       LEFT JOIN website_builds b ON b.id = (
         SELECT b2.id FROM website_builds b2 WHERE b2.website_id = w.id ORDER BY b2.build_number DESC LIMIT 1
       )
       WHERE w.client_id = ? AND w.preview_url IS NOT NULL AND w.preview_url != ''
       ORDER BY w.updated_at DESC LIMIT 1`, [user.client_id]
    );
    details.preview_url=details.preview_url||website?.preview_url||'';
    const onboardingPreview=website?{...website}:null;
    const hostingCancellation=await db.queryFirst<any>('SELECT id,status,requested_at,processed_at,agency_note FROM client_order_hosting_cancellation_requests WHERE order_id=? ORDER BY requested_at DESC LIMIT 1',[order.id]);
    return c.json({order,onboardingPreview,hostingCancellation,client:{id:client.id,name:client.name,company:client.company,email:client.contact_email},details,packages:await db.query<any>('SELECT package_key,name,price_cents,description,features_json FROM order_packages WHERE is_active=1 ORDER BY sort_order'),agreement,careConsent:await db.queryFirst<any>('SELECT id,plan_key,amount_cents,first_charge_date,billing_timezone,renewal_rule,cancellation_terms,consent_version,signer_name,accepted_at FROM client_order_care_consents WHERE order_id=? ORDER BY accepted_at DESC LIMIT 1',[order.id])});
  });
  app.put('/api/portal/order', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);if(!order)return c.json({error:'Not Found'},404);
    if(order.agreement_accepted_at||order.payment_status!=='not_requested')return c.json({error:'Locked',message:'This order has been submitted and can no longer be edited.'},409);
    const b=await c.req.json().catch(()=>({}));const p=await db.queryFirst<any>('SELECT * FROM order_packages WHERE package_key=? AND is_active=1',[text(b.package_key,20)]);
    if(!p)return c.json({error:'Validation Error',message:'Choose an available package.'},400);
    const details={business_name:text(b.business_name,160),description:text(b.description,2000),phone:text(b.phone,50),email:text(b.email,180).toLowerCase(),hours:text(b.hours,1000),services:text(b.services,3000),address:text(b.address,500),service_areas:text(b.service_areas,1500),google_business_url:text(b.google_business_url,1000),assets_url:text(b.assets_url,1000),preview_url:text(b.preview_url,1000)};
    if(details.business_name.length<2||details.phone.length<5||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))return c.json({error:'Validation Error',message:'Enter a business name, valid email and phone number.'},400);
    if(details.assets_url){try{if(new URL(details.assets_url).protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Asset folder link must use HTTPS.'},400);}}
    const now=new Date().toISOString();await db.execute('UPDATE client_orders SET package_key=?,package_name_snapshot=?,total_cents=?,upfront_cents=?,business_details_json=?,updated_at=? WHERE id=?',[p.package_key,p.name,p.price_cents,Math.ceil(p.price_cents/2),JSON.stringify(details),now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_DETAILS_SAVED','CLIENT_ORDER',order.id,{package_key:p.package_key},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id])});
  });
  app.post('/api/portal/order/accept-agreement', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order||!order.package_key||!order.total_cents)return c.json({error:'Conflict',message:'Save your package and business details first.'},409);
    if(order.agreement_accepted_at){
      const saved=await db.queryFirst<any>('SELECT email_status,email_sent_at FROM client_order_agreement_acceptances WHERE order_id=?',[order.id]);
      return c.json({success:true,order,email_status:saved?.email_status||'legacy_record',message:'This agreement was already accepted.'});
    }
    const b=await c.req.json().catch(()=>({}));const signer=text(b.signer,120);const signature=typeof b.signature_data_url==='string'?b.signature_data_url:'';
    if(b.accepted!==true||signer.length<2)return c.json({error:'Validation Error',message:'Confirm the agreement and enter your full name.'},400);
    if(signature.length>180000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature))return c.json({error:'Validation Error',message:'Draw your signature in the signature area before accepting.'},400);
    const now=new Date().toISOString();
    const selectedFunctionality=await db.query<any>('SELECT feature,provider,credential_owner,mode,status FROM website_integrations WHERE client_id=? AND website_id IN (SELECT id FROM websites WHERE client_id=?) ORDER BY feature',[user.client_id,user.client_id]);
    const snapshot={...agreement,version:String(agreement.version),package_name:order.package_name_snapshot,total_cents:Number(order.total_cents),upfront_cents:Number(order.upfront_cents),selected_functionality:selectedFunctionality.map((x:any)=>({feature:x.feature,provider:x.provider,credential_owner:x.credential_owner,mode:x.mode,status:x.status})),accepted_by:signer,accepted_at:now,signature_data_url:signature};
    const snapshotJson=JSON.stringify(snapshot);
    const snapshotHash=crypto.createHash('sha256').update(snapshotJson).digest('hex');
    const acceptanceId='agr-'+crypto.randomUUID();
    const ip=(c.req.header('cf-connecting-ip')||c.req.header('x-forwarded-for')?.split(',')[0]?.trim()||'').slice(0,100)||null;
    const userAgent=(c.req.header('user-agent')||'').slice(0,500)||null;
    await db.execute('INSERT INTO client_order_agreement_acceptances (id,order_id,client_id,agreement_version,agreement_snapshot_json,agreement_sha256,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,email_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?,\'pending\',?,?)',[acceptanceId,order.id,user.client_id,snapshot.version,snapshotJson,snapshotHash,signer,now,ip,userAgent,now,now]);
    await db.execute('UPDATE client_orders SET agreement_accepted_at=?,agreement_signer=?,agreement_snapshot_json=?,updated_at=? WHERE id=?',[now,signer,snapshotJson,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_AGREEMENT_ACCEPTED','CLIENT_ORDER',order.id,{agreement_version:snapshot.version,acceptance_id:acceptanceId,agreement_sha256:snapshotHash,signer,accepted_checkbox:true,accepted_at:now,user_agent:userAgent},ip);
    const email=await sendAgreementCopy(c.env,{email:String(order.contact_email||''),signer,snapshot,acceptanceId});
    await db.execute('UPDATE client_order_agreement_acceptances SET email_status=?,email_sent_at=?,email_error=?,updated_at=? WHERE id=?',[email.status,email.status==='sent'?now:null,email.error||null,new Date().toISOString(),acceptanceId]);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id]),acceptance:{id:acceptanceId,version:snapshot.version,sha256:snapshotHash,accepted_at:now,ip_address:ip,user_agent:userAgent},email_status:email.status,email_error:email.error||null,message:email.status==='sent'?'Agreement accepted. A copy has been emailed to you.':email.status==='pending_configuration'?'Agreement accepted and saved. Email delivery is waiting for the email service to be configured.':'Agreement accepted and saved. The email could not be sent; you can retry from the agreement section.'});
  });
  // Create a server-priced, one-time Whop checkout for the selected order amount.
  app.post('/api/portal/order/checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email,cl.name AS client_name FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order?.agreement_accepted_at)return c.json({error:'Conflict',message:'Accept the in-app agreement before paying.'},409);
    if(!order.package_key||!Number.isSafeInteger(Number(order.total_cents))||Number(order.total_cents)<100)return c.json({error:'Conflict',message:'Select and save a package before paying.'},409);
    if(order.payment_status==='paid')return c.json({error:'Conflict',message:'This order is already settled.'},409);
    const b=await c.req.json().catch(()=>({}));
    const choice=b.choice==='full'?'full':b.choice==='deposit'?'deposit':'';
    if(!choice)return c.json({error:'Validation Error',message:'A valid payment stage is required.'},400);
    const remainingCents=Number(order.total_cents)-Number(order.paid_cents||0);
    const depositDue=Number(order.paid_cents||0)===0;
    if(depositDue&&choice!=='deposit')return c.json({error:'Payment Stage',message:'The required 50% deposit must be paid before production. Full prepayment is not offered.'},409);
    if(!depositDue&&(choice!=='full'||order.project_status!=='delivered'||Number(order.paid_cents)!==Number(order.upfront_cents)))return c.json({error:'Payment Stage',message:'The remaining 50% checkout is available only after delivery is marked complete.'},409);
    const amountCents=depositDue?Number(order.upfront_cents):remainingCents;
    if(!Number.isSafeInteger(amountCents)||amountCents<100)return c.json({error:'Conflict',message:'The selected payment amount is invalid.'},409);
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured on this deployment.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id||!String(company.company_id).startsWith('biz_'))return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    // Retire links created by the earlier checkout implementation. Only v4 links created through Whop's version-pinned inline variant checkout are reusable.
    const now=new Date().toISOString();
    await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE order_id=? AND status='pending' AND checkout_version<>4",[now,order.id]);
    await db.execute("UPDATE client_orders SET payment_status=CASE WHEN paid_cents>0 THEN 'partially_paid' ELSE 'not_requested' END,updated_at=? WHERE id=? AND payment_status='pending' AND NOT EXISTS (SELECT 1 FROM client_order_payment_intents WHERE order_id=? AND status='pending' AND checkout_version=4)",[now,order.id,order.id]);
    const existingIntent=await db.queryFirst<any>("SELECT * FROM client_order_payment_intents WHERE order_id=? AND status='pending' AND checkout_version=4",[order.id]);
    if(existingIntent){
      if(existingIntent.choice!==choice)return c.json({error:'Checkout Already Open',message:'A checkout is already open for this order. Complete that checkout first, or reopen the same payment option.'},409);
      let reusableUrl:URL|null=null;try{reusableUrl=new URL(String(existingIntent.checkout_url||''));}catch{}
      if(reusableUrl&&reusableUrl.protocol==='https:'&&['whop.com','www.whop.com'].includes(reusableUrl.hostname.toLowerCase())&&String(existingIntent.plan_id||'').startsWith('plan_')&&String(existingIntent.checkout_configuration_id||'').startsWith('ch_')){
        return c.json({success:true,checkout_url:reusableUrl.toString(),redirect_url:new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),'https://novel-web-agency.aziza-naser-et.workers.dev').toString(),amount_cents:existingIntent.amount_cents,plan_id:existingIntent.plan_id,variant_id:existingIntent.plan_id,checkout_configuration_id:existingIntent.checkout_configuration_id,reused:true});
      }
      await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE id=? AND status='pending'",[now,existingIntent.id]);
      await db.execute("UPDATE client_orders SET payment_status=CASE WHEN paid_cents>0 THEN 'partially_paid' ELSE 'not_requested' END,updated_at=? WHERE id=? AND payment_status='pending'",[now,order.id]);
    }

    const paymentIntentId='co-pay-'+crypto.randomUUID();
    const appUrl=String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev').replace(/\/+$/,'');
    const redirectUrl=new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),appUrl).toString();
    const planTitle=(order.package_name_snapshot+' '+(choice==='full'?'Full':'Deposit')).slice(0,80);
    const planMetadata={
      nexus_order_id:order.id,
      nexus_payment_intent_id:paymentIntentId,
      nexus_client_id:user.client_id,
      nexus_payment_choice:choice,
      nexus_expected_amount_cents:String(amountCents)
    };
    const headers={
      Authorization:'Bearer '+apiKey,
      Accept:'application/json',
      'Content-Type':'application/json',
      'Api-Version-Date':WHOP_ORDER_CHECKOUT_API_VERSION
    };
    const checkoutPayload=buildWhopOrderCheckoutPayload({
      accountId:company.company_id,
      amountCents,
      title:planTitle,
      description:'One-time Novel Web Agency website project payment.',
      redirectUrl,
      metadata:planMetadata
    });
    const checkoutResponse=await fetch('https://api.whop.com/api/v1/checkout_configurations',{
      method:'POST',
      headers:{...headers,'Idempotency-Key':paymentIntentId},
      body:JSON.stringify(checkoutPayload)
    });
    const checkout:any=await checkoutResponse.json().catch(()=>({}));
    const checkoutConfigurationId=String(checkout.id||'');
    const createdPlanId=extractWhopOrderVariantId(checkout);
    const purchaseUrl=String(checkout.purchase_url||'');
    const returnedBillingType=String(
      checkout.variant?.billing_type
      ?? checkout.variant?.plan_type
      ?? checkout.plan?.billing_type
      ?? checkout.plan?.plan_type
      ?? ''
    );
    const returnedMode=String(checkout.mode||'');
    const checkoutError=checkout.error&&typeof checkout.error==='object'?checkout.error:{};
    if(
      !checkoutResponse.ok
      || !checkoutConfigurationId.startsWith('ch_')
      || !createdPlanId.startsWith('plan_')
      || !isValidWhopOrderCheckoutUrl(purchaseUrl)
      || (returnedBillingType && returnedBillingType!=='one_time')
      || (returnedMode && returnedMode!=='payment')
    ){
      const detail=String(checkoutError.message||checkout.message||'Whop did not return a valid one-time payment checkout configuration.');
      console.error('[WHOP_ORDER_CHECKOUT_CONFIGURATION_FAILED]',{
        status:checkoutResponse.status,
        orderId:order.id,
        checkoutConfigurationIdPresent:Boolean(checkoutConfigurationId),
        variantIdPresent:Boolean(createdPlanId),
        purchaseUrlPresent:Boolean(purchaseUrl),
        returnedBillingType:returnedBillingType||null,
        returnedMode:returnedMode||null,
        whopError:{type:checkoutError.type||null,code:checkoutError.code||null,message:detail}
      });
      return c.json({error:'Checkout Unavailable',message:'Whop could not create a valid one-time hosted checkout ('+checkoutResponse.status+'): '+detail+'. No payment was taken.'},502);
    }
    await db.execute('INSERT INTO client_order_payment_intents (id,order_id,client_id,plan_id,choice,amount_cents,checkout_url,status,created_at,updated_at,checkout_version,checkout_configuration_id) VALUES (?,?,?,?,?,?,?,\'pending\',?,?,4,?)',
      [paymentIntentId,order.id,user.client_id,createdPlanId,choice,amountCents,purchaseUrl,now,now,checkoutConfigurationId]);
    await db.execute("UPDATE client_orders SET payment_choice=?,payment_status='pending',updated_at=? WHERE id=? AND payment_status <> 'paid'",[choice,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{choice,amount_cents:amountCents,redirect_url:redirectUrl,checkout_configuration_id:checkoutConfigurationId,variant_id:createdPlanId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:purchaseUrl,redirect_url:redirectUrl,amount_cents:amountCents,plan_id:createdPlanId,variant_id:createdPlanId,checkout_configuration_id:checkoutConfigurationId});
  });

  app.get('/api/portal/order/payments', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({order:null,payments:[],agreement:null});
    const payments=await db.query<any>('SELECT id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at FROM payments WHERE client_id=? ORDER BY created_at DESC',[user.client_id]);
    let agreementSnapshot=null;try{agreementSnapshot=order.agreement_snapshot_json?JSON.parse(order.agreement_snapshot_json):null;}catch{}
    const acceptance=await db.queryFirst<any>('SELECT id,agreement_version,agreement_sha256,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,email_status,email_sent_at,email_error FROM client_order_agreement_acceptances WHERE order_id=?',[order.id]);
    const careConsent=await db.queryFirst<any>('SELECT id,plan_key,amount_cents,first_charge_date,billing_timezone,renewal_rule,cancellation_terms,consent_version,signer_name,accepted_at FROM client_order_care_consents WHERE order_id=? ORDER BY accepted_at DESC LIMIT 1',[order.id]);
    return c.json({order,payments,agreement:agreementSnapshot,acceptance,careConsent});
  });
  app.post('/api/portal/order/handover-choice', requireAuth, async c => {
    return c.json({error:'Removed',message:'Full handover is not offered. All production websites remain on Novel Web Agency managed hosting. Choose a hosting or care subscription instead.'},410);
  });
  app.post('/api/portal/order/care-consent', requireAuth, async c => {
    return c.json({error:'Removed',message:'Care-plan consent is now recorded in the mandatory managed-hosting subscription checkout.'},410);
  });
  app.post('/api/portal/order/maintenance-checkout', requireAuth, async c => {
    return c.json({error:'Use Hosting Checkout',message:'Use the managed hosting subscription checkout to select Hosting Only, Essential, Growth or Pro.'},410);
  });
  app.post('/api/portal/order/hosting-checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email,cl.name AS client_name FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order)return c.json({error:'Not Found'},404);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Hosting checkout becomes available after the website is ready and the full project balance is paid. The website will not be launched before hosting is active.'},409);
    const b=await c.req.json().catch(()=>({}));
    const planKey=String(b.plan_key||'');
    const plans:Record<string,{amount:number;label:string}>={hosting:{amount:2500,label:'Hosting Only'},essential:{amount:4900,label:'Essential Care'},growth:{amount:8900,label:'Growth Care'},pro:{amount:13900,label:'Pro Care'}};
    const selected=plans[planKey];
    if(!selected)return c.json({error:'Validation Error',message:'Choose Hosting Only, Essential, Growth or Pro.'},400);
    if(order.hosting_status==='active'&&order.hosting_plan_key===planKey)return c.json({error:'Already Active',message:'This hosting subscription is already active.'},409);
    if(order.hosting_status==='past_due')return c.json({error:'Payment Recovery Required',message:'A renewal payment failed. Contact Novel Web Agency to recover the existing Whop subscription; do not start a second subscription.'},409);
    if(order.hosting_status==='active')return c.json({error:'Plan Change Required',message:'Contact Novel Web Agency to change an active hosting or care subscription. This checkout will not create a second subscription.'},409);
    const configured=await db.queryFirst<any>('SELECT plan_id FROM whop_plan_config WHERE plan_key=? AND company_id=(SELECT company_id FROM whop_company_config WHERE id=?)',[planKey,'primary']);
    if(!configured?.plan_id||!String(configured.plan_id).startsWith('plan_'))return c.json({error:'Configuration Required',message:'The selected Whop subscription plan has not been provisioned.'},503);
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id)return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    const now=new Date().toISOString();
    const existing=await db.queryFirst<any>("SELECT * FROM client_order_hosting_intents WHERE order_id=? AND status='pending'",[order.id]);
    if(existing){
      if(existing.plan_key!==planKey)return c.json({error:'Checkout Already Open',message:'A subscription checkout is already pending. Complete it first or contact the Agency to reset it.'},409);
      try{const u=new URL(existing.checkout_url);if(u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname))return c.json({success:true,checkout_url:u.toString(),plan_key:planKey,amount_cents:existing.amount_cents,reused:true});}catch{}
      await db.execute("UPDATE client_order_hosting_intents SET status='failed',updated_at=? WHERE id=?",[now,existing.id]);
    }
    const intentId='hosting-'+crypto.randomUUID();
    const appUrl=String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev').replace(/\/+$/,'');
    const redirectUrl=new URL('/welcome?hosting_return=1&order_id='+encodeURIComponent(order.id),appUrl).toString();
    const checkoutResponse=await fetch('https://api.whop.com/api/v1/checkout_configurations',{
      method:'POST',
      headers:{Authorization:'Bearer '+apiKey,Accept:'application/json','Content-Type':'application/json','Api-Version-Date':'2026-10-27-2','Idempotency-Key':intentId},
      body:JSON.stringify({account_id:company.company_id,variant_id:configured.plan_id,mode:'payment',redirect_url:redirectUrl,metadata:{nexus_hosting_intent_id:intentId,nexus_order_id:order.id,nexus_client_id:user.client_id,nexus_hosting_plan_key:planKey,nexus_expected_amount_cents:String(selected.amount)}})
    });
    const checkout:any=await checkoutResponse.json().catch(()=>({}));
    const checkoutUrl=String(checkout.purchase_url||'');
    const checkoutId=String(checkout.id||'');
    let validUrl=false;try{const u=new URL(checkoutUrl);validUrl=u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname.toLowerCase())&&u.pathname.startsWith('/checkout/');}catch{}
    if(!checkoutResponse.ok||!checkoutId.startsWith('ch_')||!validUrl){
      const message=String(checkout.error?.message||checkout.message||'Whop did not return a valid recurring checkout.');
      console.error('[WHOP_HOSTING_CHECKOUT_FAILED]',{status:checkoutResponse.status,orderId:order.id,planKey,checkoutIdPresent:Boolean(checkoutId),purchaseUrlPresent:Boolean(checkoutUrl),message});
      return c.json({error:'Checkout Unavailable',message:'Whop could not create the managed hosting checkout ('+checkoutResponse.status+'): '+message+'. No payment was taken.'},502);
    }
    await db.execute('INSERT INTO client_order_hosting_intents (id,order_id,client_id,plan_key,plan_id,checkout_configuration_id,amount_cents,checkout_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,\'pending\',?,?)',[intentId,order.id,user.client_id,planKey,configured.plan_id,checkoutId,selected.amount,checkoutUrl,now,now]);
    await db.execute("UPDATE client_orders SET hosting_plan_key=?,hosting_status='checkout_pending',updated_at=? WHERE id=?",[planKey,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_HOSTING_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{intent_id:intentId,plan_key:planKey,amount_cents:selected.amount,whop_plan_id:configured.plan_id,checkout_configuration_id:checkoutId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:checkoutUrl,plan_key:planKey,amount_cents:selected.amount,billing_period_days:30});
  });
  app.get('/api/portal/order/website-export', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'The website project export is available after the full project balance is paid.'},409);
    const websites=await db.query<any>('SELECT id,client_id,name,slug,status,config_json,preview_url,approval_status,approved_at,created_at,updated_at FROM websites WHERE client_id=? ORDER BY created_at DESC',[user.client_id]);
    const result=[];
    for(const website of websites){
      const domains=await db.query<any>('SELECT domain_name,is_primary,status,cf_ssl_status,created_at,updated_at FROM domains WHERE website_id=? AND client_id=?',[website.id,user.client_id]);
      const assets=await db.query<any>('SELECT id,file_name,content_type,byte_size,data_base64,created_at FROM website_assets WHERE website_id=? AND client_id=? ORDER BY created_at',[website.id,user.client_id]);
      result.push({...website,domains,assets:assets.map((asset:any)=>({...asset,content_base64:asset.data_base64||null}))});
    }
    const payload={export_type:'novel-web-agency-website-data',export_version:1,exported_at:new Date().toISOString(),client_id:user.client_id,ownership_notice:'This export contains your website configuration/content and available embedded media data. It does not include Novel Web Agency hosting infrastructure or internal tools. A source-code package is provided when source files are generated and stored by the Website Production Engine.',websites:result};
    c.header('Content-Type','application/json; charset=utf-8');
    c.header('Content-Disposition','attachment; filename="novel-website-data-export.json"');
    c.header('Cache-Control','no-store');
    return c.body(JSON.stringify(payload,null,2));
  });
  app.post('/api/portal/order/hosting-cancel-request', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||!['active','past_due'].includes(order.hosting_status))return c.json({error:'Not Active',message:'There is no active hosting subscription to cancel.'},409);
    const intent=await db.queryFirst<any>("SELECT * FROM client_order_hosting_intents WHERE order_id=? AND status='active' ORDER BY activated_at DESC LIMIT 1",[order.id]);
    if(!intent?.membership_id)return c.json({error:'Subscription Reference Missing',message:'The Whop membership reference is missing. Contact support to request cancellation.'},409);
    const pending=await db.queryFirst<any>("SELECT id FROM client_order_hosting_cancellation_requests WHERE order_id=? AND status='pending'",[order.id]);
    if(pending)return c.json({success:true,request_id:pending.id,status:'pending',message:'Your cancellation request is already being processed.'});
    const b=await c.req.json().catch(()=>({}));
    const id='host-cancel-'+crypto.randomUUID();const now=new Date().toISOString();
    await db.execute('INSERT INTO client_order_hosting_cancellation_requests (id,order_id,client_id,hosting_intent_id,status,requested_at,client_note) VALUES (?,?,?,? ,\'pending\',?,?)',[id,order.id,user.client_id,intent.id,now,text(b.note,1000)||null]);
    await logAuditEvent(db,user.id,user.client_id,'HOSTING_CANCELLATION_REQUESTED','CLIENT_ORDER',order.id,{request_id:id,hosting_intent_id:intent.id},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,request_id:id,status:'pending',message:'Your cancellation request has been received. Hosting remains active until the recurring Whop membership is cancelled and the current paid period ends.'});
  });
  app.get('/api/admin/hosting-cancellations', requireAdmin, async c => {
    const db=getDb(c.env?.DB);
    return c.json({requests:await db.query<any>("SELECT r.*,cl.name AS client_name,cl.company AS client_company,cl.contact_email,o.hosting_plan_key,o.hosting_membership_id FROM client_order_hosting_cancellation_requests r JOIN clients cl ON cl.id=r.client_id JOIN client_orders o ON o.id=r.order_id ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END,r.requested_at DESC")});
  });
  app.patch('/api/admin/hosting-cancellations/:id', requireAdmin, async c => {
    const db=getDb(c.env?.DB);const id=c.req.param('id');const request=await db.queryFirst<any>('SELECT * FROM client_order_hosting_cancellation_requests WHERE id=?',[id]);
    if(!request)return c.json({error:'Not Found'},404);
    if(request.status!=='pending')return c.json({error:'Already Processed'},409);
    const b=await c.req.json().catch(()=>({}));const status=b.status==='confirmed'?'confirmed':b.status==='rejected'?'rejected':'';
    if(!status)return c.json({error:'Validation Error',message:'Set status to confirmed or rejected.'},400);
    if(status==='confirmed'&&b.whop_cancelled!==true)return c.json({error:'Whop Cancellation Required',message:'First cancel the matching membership in Whop. Then confirm that action here.'},409);
    const now=new Date().toISOString();const note=text(b.agency_note,1000)||null;
    await db.execute('UPDATE client_order_hosting_cancellation_requests SET status=?,processed_at=?,processed_by=?,agency_note=? WHERE id=?',[status,now,c.get('user').id,note,id]);
    if(status==='confirmed'){
      await db.execute("UPDATE client_order_hosting_intents SET status='cancelled',updated_at=? WHERE id=?",[now,request.hosting_intent_id]);
      await db.execute("UPDATE client_orders SET hosting_status='cancelled',hosting_next_billing_at=NULL,updated_at=? WHERE id=?",[now,request.order_id]);
      await db.execute("UPDATE websites SET status='suspended',updated_at=? WHERE client_id=? AND status='active'",[now,request.client_id]);
    }
    await logAuditEvent(db,c.get('user').id,request.client_id,'HOSTING_CANCELLATION_'+status.toUpperCase(),'CLIENT_ORDER',request.order_id,{request_id:id,agency_note:note},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,status,message:status==='confirmed'?'Cancellation recorded after Whop membership cancellation.':'Cancellation request rejected; subscription remains unchanged.'});
  });
  app.post('/api/portal/order/agreement-email', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const record=await db.queryFirst<any>("SELECT a.*,cl.contact_email FROM client_order_agreement_acceptances a JOIN clients cl ON cl.id=a.client_id WHERE a.client_id=? ORDER BY a.accepted_at DESC LIMIT 1",[user.client_id]);
    if(!record)return c.json({error:'Not Found',message:'No recorded agreement acceptance was found.'},404);
    if(record.email_status==='sent')return c.json({success:true,email_status:'sent',message:'The agreement copy was already emailed.'});
    let snapshot:any={};try{snapshot=JSON.parse(record.agreement_snapshot_json);}catch{return c.json({error:'Conflict',message:'The saved agreement copy cannot be read.'},409);}
    const result=await sendAgreementCopy(c.env,{email:String(record.contact_email||''),signer:record.signer_name,snapshot,acceptanceId:record.id});
    const now=new Date().toISOString();
    await db.execute('UPDATE client_order_agreement_acceptances SET email_status=?,email_sent_at=?,email_error=?,updated_at=? WHERE id=?',[result.status,result.status==='sent'?now:null,result.error||null,now,record.id]);
    return c.json({success:result.status==='sent',email_status:result.status,email_error:result.error||null,message:result.status==='sent'?'Agreement copy emailed successfully.':result.status==='pending_configuration'?'Email is not configured yet.':'Email delivery failed. Please retry later.'});
  });
  // No test bypass: order settlement is exclusively driven by verified Whop webhooks.
}
+(Number(snapshot.total_cents||order.total_cents||0)/100).toFixed(2)+'</p><p><b>Signed by:</b> '+esc(snapshot.accepted_by||order.agreement_signer)+'</p><p><b>Signed at:</b> '+esc(snapshot.accepted_at||order.agreement_accepted_at)+'</p><p><b>Agreement hash:</b> '+esc(order.agreement_sha256||'Not available')+'</p></div>'+sections+'<div class="signature"><h2>Client signature</h2>'+signature+'</div></body></html>';
    return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
  });

  app.get('/api/portal/order', requireAuth, async c => {
    const user=c.get('user'); if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB); const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
    let order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order){const id='ord-'+crypto.randomUUID();const now=new Date().toISOString();await db.execute('INSERT INTO client_orders (id,client_id,created_at,updated_at) VALUES (?,?,?,?)',[id,user.client_id,now,now]);order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id]);}
    let details:any={};try{details=JSON.parse(order.business_details_json||'{}');}catch{}
    const website=await db.queryFirst<any>(
      `SELECT w.id, w.name, w.preview_url, w.approval_status,
              b.id AS latest_build_id, b.build_number, b.status AS build_status,
              b.internal_approved_at, b.client_approved_at, b.preview_expires_at
       FROM websites w
       LEFT JOIN website_builds b ON b.id = (
         SELECT b2.id FROM website_builds b2 WHERE b2.website_id = w.id ORDER BY b2.build_number DESC LIMIT 1
       )
       WHERE w.client_id = ? AND w.preview_url IS NOT NULL AND w.preview_url != ''
       ORDER BY w.updated_at DESC LIMIT 1`, [user.client_id]
    );
    details.preview_url=details.preview_url||website?.preview_url||'';
    const onboardingPreview=website?{...website}:null;
    const hostingCancellation=await db.queryFirst<any>('SELECT id,status,requested_at,processed_at,agency_note FROM client_order_hosting_cancellation_requests WHERE order_id=? ORDER BY requested_at DESC LIMIT 1',[order.id]);
    return c.json({order,onboardingPreview,hostingCancellation,client:{id:client.id,name:client.name,company:client.company,email:client.contact_email},details,packages:await db.query<any>('SELECT package_key,name,price_cents,description,features_json FROM order_packages WHERE is_active=1 ORDER BY sort_order'),agreement,careConsent:await db.queryFirst<any>('SELECT id,plan_key,amount_cents,first_charge_date,billing_timezone,renewal_rule,cancellation_terms,consent_version,signer_name,accepted_at FROM client_order_care_consents WHERE order_id=? ORDER BY accepted_at DESC LIMIT 1',[order.id])});
  });
  app.put('/api/portal/order', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);if(!order)return c.json({error:'Not Found'},404);
    if(order.agreement_accepted_at||order.payment_status!=='not_requested')return c.json({error:'Locked',message:'This order has been submitted and can no longer be edited.'},409);
    const b=await c.req.json().catch(()=>({}));const p=await db.queryFirst<any>('SELECT * FROM order_packages WHERE package_key=? AND is_active=1',[text(b.package_key,20)]);
    if(!p)return c.json({error:'Validation Error',message:'Choose an available package.'},400);
    const details={business_name:text(b.business_name,160),description:text(b.description,2000),phone:text(b.phone,50),email:text(b.email,180).toLowerCase(),hours:text(b.hours,1000),services:text(b.services,3000),address:text(b.address,500),service_areas:text(b.service_areas,1500),google_business_url:text(b.google_business_url,1000),assets_url:text(b.assets_url,1000),preview_url:text(b.preview_url,1000)};
    if(details.business_name.length<2||details.phone.length<5||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))return c.json({error:'Validation Error',message:'Enter a business name, valid email and phone number.'},400);
    if(details.assets_url){try{if(new URL(details.assets_url).protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Asset folder link must use HTTPS.'},400);}}
    const now=new Date().toISOString();await db.execute('UPDATE client_orders SET package_key=?,package_name_snapshot=?,total_cents=?,upfront_cents=?,business_details_json=?,updated_at=? WHERE id=?',[p.package_key,p.name,p.price_cents,Math.ceil(p.price_cents/2),JSON.stringify(details),now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_DETAILS_SAVED','CLIENT_ORDER',order.id,{package_key:p.package_key},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id])});
  });
  app.post('/api/portal/order/accept-agreement', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order||!order.package_key||!order.total_cents)return c.json({error:'Conflict',message:'Save your package and business details first.'},409);
    if(order.agreement_accepted_at){
      const saved=await db.queryFirst<any>('SELECT email_status,email_sent_at FROM client_order_agreement_acceptances WHERE order_id=?',[order.id]);
      return c.json({success:true,order,email_status:saved?.email_status||'legacy_record',message:'This agreement was already accepted.'});
    }
    const b=await c.req.json().catch(()=>({}));const signer=text(b.signer,120);const signature=typeof b.signature_data_url==='string'?b.signature_data_url:'';
    if(b.accepted!==true||signer.length<2)return c.json({error:'Validation Error',message:'Confirm the agreement and enter your full name.'},400);
    if(signature.length>180000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature))return c.json({error:'Validation Error',message:'Draw your signature in the signature area before accepting.'},400);
    const now=new Date().toISOString();
    const selectedFunctionality=await db.query<any>('SELECT feature,provider,credential_owner,mode,status FROM website_integrations WHERE client_id=? AND website_id IN (SELECT id FROM websites WHERE client_id=?) ORDER BY feature',[user.client_id,user.client_id]);
    const snapshot={...agreement,version:String(agreement.version),package_name:order.package_name_snapshot,total_cents:Number(order.total_cents),upfront_cents:Number(order.upfront_cents),selected_functionality:selectedFunctionality.map((x:any)=>({feature:x.feature,provider:x.provider,credential_owner:x.credential_owner,mode:x.mode,status:x.status})),accepted_by:signer,accepted_at:now,signature_data_url:signature};
    const snapshotJson=JSON.stringify(snapshot);
    const snapshotHash=crypto.createHash('sha256').update(snapshotJson).digest('hex');
    const acceptanceId='agr-'+crypto.randomUUID();
    const ip=(c.req.header('cf-connecting-ip')||c.req.header('x-forwarded-for')?.split(',')[0]?.trim()||'').slice(0,100)||null;
    const userAgent=(c.req.header('user-agent')||'').slice(0,500)||null;
    await db.execute('INSERT INTO client_order_agreement_acceptances (id,order_id,client_id,agreement_version,agreement_snapshot_json,agreement_sha256,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,email_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?,\'pending\',?,?)',[acceptanceId,order.id,user.client_id,snapshot.version,snapshotJson,snapshotHash,signer,now,ip,userAgent,now,now]);
    await db.execute('UPDATE client_orders SET agreement_accepted_at=?,agreement_signer=?,agreement_snapshot_json=?,updated_at=? WHERE id=?',[now,signer,snapshotJson,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_AGREEMENT_ACCEPTED','CLIENT_ORDER',order.id,{agreement_version:snapshot.version,acceptance_id:acceptanceId,agreement_sha256:snapshotHash,signer,accepted_checkbox:true,accepted_at:now,user_agent:userAgent},ip);
    const email=await sendAgreementCopy(c.env,{email:String(order.contact_email||''),signer,snapshot,acceptanceId});
    await db.execute('UPDATE client_order_agreement_acceptances SET email_status=?,email_sent_at=?,email_error=?,updated_at=? WHERE id=?',[email.status,email.status==='sent'?now:null,email.error||null,new Date().toISOString(),acceptanceId]);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id]),acceptance:{id:acceptanceId,version:snapshot.version,sha256:snapshotHash,accepted_at:now,ip_address:ip,user_agent:userAgent},email_status:email.status,email_error:email.error||null,message:email.status==='sent'?'Agreement accepted. A copy has been emailed to you.':email.status==='pending_configuration'?'Agreement accepted and saved. Email delivery is waiting for the email service to be configured.':'Agreement accepted and saved. The email could not be sent; you can retry from the agreement section.'});
  });
  // Create a server-priced, one-time Whop checkout for the selected order amount.
  app.post('/api/portal/order/checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email,cl.name AS client_name FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order?.agreement_accepted_at)return c.json({error:'Conflict',message:'Accept the in-app agreement before paying.'},409);
    if(!order.package_key||!Number.isSafeInteger(Number(order.total_cents))||Number(order.total_cents)<100)return c.json({error:'Conflict',message:'Select and save a package before paying.'},409);
    if(order.payment_status==='paid')return c.json({error:'Conflict',message:'This order is already settled.'},409);
    const b=await c.req.json().catch(()=>({}));
    const choice=b.choice==='full'?'full':b.choice==='deposit'?'deposit':'';
    if(!choice)return c.json({error:'Validation Error',message:'A valid payment stage is required.'},400);
    const remainingCents=Number(order.total_cents)-Number(order.paid_cents||0);
    const depositDue=Number(order.paid_cents||0)===0;
    if(depositDue&&choice!=='deposit')return c.json({error:'Payment Stage',message:'The required 50% deposit must be paid before production. Full prepayment is not offered.'},409);
    if(!depositDue&&(choice!=='full'||order.project_status!=='delivered'||Number(order.paid_cents)!==Number(order.upfront_cents)))return c.json({error:'Payment Stage',message:'The remaining 50% checkout is available only after delivery is marked complete.'},409);
    const amountCents=depositDue?Number(order.upfront_cents):remainingCents;
    if(!Number.isSafeInteger(amountCents)||amountCents<100)return c.json({error:'Conflict',message:'The selected payment amount is invalid.'},409);
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured on this deployment.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id||!String(company.company_id).startsWith('biz_'))return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    // Retire links created by the earlier checkout implementation. Only v4 links created through Whop's version-pinned inline variant checkout are reusable.
    const now=new Date().toISOString();
    await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE order_id=? AND status='pending' AND checkout_version<>4",[now,order.id]);
    await db.execute("UPDATE client_orders SET payment_status=CASE WHEN paid_cents>0 THEN 'partially_paid' ELSE 'not_requested' END,updated_at=? WHERE id=? AND payment_status='pending' AND NOT EXISTS (SELECT 1 FROM client_order_payment_intents WHERE order_id=? AND status='pending' AND checkout_version=4)",[now,order.id,order.id]);
    const existingIntent=await db.queryFirst<any>("SELECT * FROM client_order_payment_intents WHERE order_id=? AND status='pending' AND checkout_version=4",[order.id]);
    if(existingIntent){
      if(existingIntent.choice!==choice)return c.json({error:'Checkout Already Open',message:'A checkout is already open for this order. Complete that checkout first, or reopen the same payment option.'},409);
      let reusableUrl:URL|null=null;try{reusableUrl=new URL(String(existingIntent.checkout_url||''));}catch{}
      if(reusableUrl&&reusableUrl.protocol==='https:'&&['whop.com','www.whop.com'].includes(reusableUrl.hostname.toLowerCase())&&String(existingIntent.plan_id||'').startsWith('plan_')&&String(existingIntent.checkout_configuration_id||'').startsWith('ch_')){
        return c.json({success:true,checkout_url:reusableUrl.toString(),redirect_url:new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),'https://novel-web-agency.aziza-naser-et.workers.dev').toString(),amount_cents:existingIntent.amount_cents,plan_id:existingIntent.plan_id,variant_id:existingIntent.plan_id,checkout_configuration_id:existingIntent.checkout_configuration_id,reused:true});
      }
      await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE id=? AND status='pending'",[now,existingIntent.id]);
      await db.execute("UPDATE client_orders SET payment_status=CASE WHEN paid_cents>0 THEN 'partially_paid' ELSE 'not_requested' END,updated_at=? WHERE id=? AND payment_status='pending'",[now,order.id]);
    }

    const paymentIntentId='co-pay-'+crypto.randomUUID();
    const appUrl=String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev').replace(/\/+$/,'');
    const redirectUrl=new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),appUrl).toString();
    const planTitle=(order.package_name_snapshot+' '+(choice==='full'?'Full':'Deposit')).slice(0,80);
    const planMetadata={
      nexus_order_id:order.id,
      nexus_payment_intent_id:paymentIntentId,
      nexus_client_id:user.client_id,
      nexus_payment_choice:choice,
      nexus_expected_amount_cents:String(amountCents)
    };
    const headers={
      Authorization:'Bearer '+apiKey,
      Accept:'application/json',
      'Content-Type':'application/json',
      'Api-Version-Date':WHOP_ORDER_CHECKOUT_API_VERSION
    };
    const checkoutPayload=buildWhopOrderCheckoutPayload({
      accountId:company.company_id,
      amountCents,
      title:planTitle,
      description:'One-time Novel Web Agency website project payment.',
      redirectUrl,
      metadata:planMetadata
    });
    const checkoutResponse=await fetch('https://api.whop.com/api/v1/checkout_configurations',{
      method:'POST',
      headers:{...headers,'Idempotency-Key':paymentIntentId},
      body:JSON.stringify(checkoutPayload)
    });
    const checkout:any=await checkoutResponse.json().catch(()=>({}));
    const checkoutConfigurationId=String(checkout.id||'');
    const createdPlanId=extractWhopOrderVariantId(checkout);
    const purchaseUrl=String(checkout.purchase_url||'');
    const returnedBillingType=String(
      checkout.variant?.billing_type
      ?? checkout.variant?.plan_type
      ?? checkout.plan?.billing_type
      ?? checkout.plan?.plan_type
      ?? ''
    );
    const returnedMode=String(checkout.mode||'');
    const checkoutError=checkout.error&&typeof checkout.error==='object'?checkout.error:{};
    if(
      !checkoutResponse.ok
      || !checkoutConfigurationId.startsWith('ch_')
      || !createdPlanId.startsWith('plan_')
      || !isValidWhopOrderCheckoutUrl(purchaseUrl)
      || (returnedBillingType && returnedBillingType!=='one_time')
      || (returnedMode && returnedMode!=='payment')
    ){
      const detail=String(checkoutError.message||checkout.message||'Whop did not return a valid one-time payment checkout configuration.');
      console.error('[WHOP_ORDER_CHECKOUT_CONFIGURATION_FAILED]',{
        status:checkoutResponse.status,
        orderId:order.id,
        checkoutConfigurationIdPresent:Boolean(checkoutConfigurationId),
        variantIdPresent:Boolean(createdPlanId),
        purchaseUrlPresent:Boolean(purchaseUrl),
        returnedBillingType:returnedBillingType||null,
        returnedMode:returnedMode||null,
        whopError:{type:checkoutError.type||null,code:checkoutError.code||null,message:detail}
      });
      return c.json({error:'Checkout Unavailable',message:'Whop could not create a valid one-time hosted checkout ('+checkoutResponse.status+'): '+detail+'. No payment was taken.'},502);
    }
    await db.execute('INSERT INTO client_order_payment_intents (id,order_id,client_id,plan_id,choice,amount_cents,checkout_url,status,created_at,updated_at,checkout_version,checkout_configuration_id) VALUES (?,?,?,?,?,?,?,\'pending\',?,?,4,?)',
      [paymentIntentId,order.id,user.client_id,createdPlanId,choice,amountCents,purchaseUrl,now,now,checkoutConfigurationId]);
    await db.execute("UPDATE client_orders SET payment_choice=?,payment_status='pending',updated_at=? WHERE id=? AND payment_status <> 'paid'",[choice,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{choice,amount_cents:amountCents,redirect_url:redirectUrl,checkout_configuration_id:checkoutConfigurationId,variant_id:createdPlanId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:purchaseUrl,redirect_url:redirectUrl,amount_cents:amountCents,plan_id:createdPlanId,variant_id:createdPlanId,checkout_configuration_id:checkoutConfigurationId});
  });

  app.get('/api/portal/order/payments', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({order:null,payments:[],agreement:null});
    const payments=await db.query<any>('SELECT id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at FROM payments WHERE client_id=? ORDER BY created_at DESC',[user.client_id]);
    let agreementSnapshot=null;try{agreementSnapshot=order.agreement_snapshot_json?JSON.parse(order.agreement_snapshot_json):null;}catch{}
    const acceptance=await db.queryFirst<any>('SELECT id,agreement_version,agreement_sha256,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,email_status,email_sent_at,email_error FROM client_order_agreement_acceptances WHERE order_id=?',[order.id]);
    const careConsent=await db.queryFirst<any>('SELECT id,plan_key,amount_cents,first_charge_date,billing_timezone,renewal_rule,cancellation_terms,consent_version,signer_name,accepted_at FROM client_order_care_consents WHERE order_id=? ORDER BY accepted_at DESC LIMIT 1',[order.id]);
    return c.json({order,payments,agreement:agreementSnapshot,acceptance,careConsent});
  });
  app.post('/api/portal/order/handover-choice', requireAuth, async c => {
    return c.json({error:'Removed',message:'Full handover is not offered. All production websites remain on Novel Web Agency managed hosting. Choose a hosting or care subscription instead.'},410);
  });
  app.post('/api/portal/order/care-consent', requireAuth, async c => {
    return c.json({error:'Removed',message:'Care-plan consent is now recorded in the mandatory managed-hosting subscription checkout.'},410);
  });
  app.post('/api/portal/order/maintenance-checkout', requireAuth, async c => {
    return c.json({error:'Use Hosting Checkout',message:'Use the managed hosting subscription checkout to select Hosting Only, Essential, Growth or Pro.'},410);
  });
  app.post('/api/portal/order/hosting-checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email,cl.name AS client_name FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order)return c.json({error:'Not Found'},404);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Hosting checkout becomes available after the website is ready and the full project balance is paid. The website will not be launched before hosting is active.'},409);
    const b=await c.req.json().catch(()=>({}));
    const planKey=String(b.plan_key||'');
    const plans:Record<string,{amount:number;label:string}>={hosting:{amount:2500,label:'Hosting Only'},essential:{amount:4900,label:'Essential Care'},growth:{amount:8900,label:'Growth Care'},pro:{amount:13900,label:'Pro Care'}};
    const selected=plans[planKey];
    if(!selected)return c.json({error:'Validation Error',message:'Choose Hosting Only, Essential, Growth or Pro.'},400);
    if(order.hosting_status==='active'&&order.hosting_plan_key===planKey)return c.json({error:'Already Active',message:'This hosting subscription is already active.'},409);
    if(order.hosting_status==='past_due')return c.json({error:'Payment Recovery Required',message:'A renewal payment failed. Contact Novel Web Agency to recover the existing Whop subscription; do not start a second subscription.'},409);
    if(order.hosting_status==='active')return c.json({error:'Plan Change Required',message:'Contact Novel Web Agency to change an active hosting or care subscription. This checkout will not create a second subscription.'},409);
    const configured=await db.queryFirst<any>('SELECT plan_id FROM whop_plan_config WHERE plan_key=? AND company_id=(SELECT company_id FROM whop_company_config WHERE id=?)',[planKey,'primary']);
    if(!configured?.plan_id||!String(configured.plan_id).startsWith('plan_'))return c.json({error:'Configuration Required',message:'The selected Whop subscription plan has not been provisioned.'},503);
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id)return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    const now=new Date().toISOString();
    const existing=await db.queryFirst<any>("SELECT * FROM client_order_hosting_intents WHERE order_id=? AND status='pending'",[order.id]);
    if(existing){
      if(existing.plan_key!==planKey)return c.json({error:'Checkout Already Open',message:'A subscription checkout is already pending. Complete it first or contact the Agency to reset it.'},409);
      try{const u=new URL(existing.checkout_url);if(u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname))return c.json({success:true,checkout_url:u.toString(),plan_key:planKey,amount_cents:existing.amount_cents,reused:true});}catch{}
      await db.execute("UPDATE client_order_hosting_intents SET status='failed',updated_at=? WHERE id=?",[now,existing.id]);
    }
    const intentId='hosting-'+crypto.randomUUID();
    const appUrl=String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev').replace(/\/+$/,'');
    const redirectUrl=new URL('/welcome?hosting_return=1&order_id='+encodeURIComponent(order.id),appUrl).toString();
    const checkoutResponse=await fetch('https://api.whop.com/api/v1/checkout_configurations',{
      method:'POST',
      headers:{Authorization:'Bearer '+apiKey,Accept:'application/json','Content-Type':'application/json','Api-Version-Date':'2026-10-27-2','Idempotency-Key':intentId},
      body:JSON.stringify({account_id:company.company_id,variant_id:configured.plan_id,mode:'payment',redirect_url:redirectUrl,metadata:{nexus_hosting_intent_id:intentId,nexus_order_id:order.id,nexus_client_id:user.client_id,nexus_hosting_plan_key:planKey,nexus_expected_amount_cents:String(selected.amount)}})
    });
    const checkout:any=await checkoutResponse.json().catch(()=>({}));
    const checkoutUrl=String(checkout.purchase_url||'');
    const checkoutId=String(checkout.id||'');
    let validUrl=false;try{const u=new URL(checkoutUrl);validUrl=u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname.toLowerCase())&&u.pathname.startsWith('/checkout/');}catch{}
    if(!checkoutResponse.ok||!checkoutId.startsWith('ch_')||!validUrl){
      const message=String(checkout.error?.message||checkout.message||'Whop did not return a valid recurring checkout.');
      console.error('[WHOP_HOSTING_CHECKOUT_FAILED]',{status:checkoutResponse.status,orderId:order.id,planKey,checkoutIdPresent:Boolean(checkoutId),purchaseUrlPresent:Boolean(checkoutUrl),message});
      return c.json({error:'Checkout Unavailable',message:'Whop could not create the managed hosting checkout ('+checkoutResponse.status+'): '+message+'. No payment was taken.'},502);
    }
    await db.execute('INSERT INTO client_order_hosting_intents (id,order_id,client_id,plan_key,plan_id,checkout_configuration_id,amount_cents,checkout_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,\'pending\',?,?)',[intentId,order.id,user.client_id,planKey,configured.plan_id,checkoutId,selected.amount,checkoutUrl,now,now]);
    await db.execute("UPDATE client_orders SET hosting_plan_key=?,hosting_status='checkout_pending',updated_at=? WHERE id=?",[planKey,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_HOSTING_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{intent_id:intentId,plan_key:planKey,amount_cents:selected.amount,whop_plan_id:configured.plan_id,checkout_configuration_id:checkoutId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:checkoutUrl,plan_key:planKey,amount_cents:selected.amount,billing_period_days:30});
  });
  app.get('/api/portal/order/website-export', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'The website project export is available after the full project balance is paid.'},409);
    const websites=await db.query<any>('SELECT id,client_id,name,slug,status,config_json,preview_url,approval_status,approved_at,created_at,updated_at FROM websites WHERE client_id=? ORDER BY created_at DESC',[user.client_id]);
    const result=[];
    for(const website of websites){
      const domains=await db.query<any>('SELECT domain_name,is_primary,status,cf_ssl_status,created_at,updated_at FROM domains WHERE website_id=? AND client_id=?',[website.id,user.client_id]);
      const assets=await db.query<any>('SELECT id,file_name,content_type,byte_size,data_base64,created_at FROM website_assets WHERE website_id=? AND client_id=? ORDER BY created_at',[website.id,user.client_id]);
      result.push({...website,domains,assets:assets.map((asset:any)=>({...asset,content_base64:asset.data_base64||null}))});
    }
    const payload={export_type:'novel-web-agency-website-data',export_version:1,exported_at:new Date().toISOString(),client_id:user.client_id,ownership_notice:'This export contains your website configuration/content and available embedded media data. It does not include Novel Web Agency hosting infrastructure or internal tools. A source-code package is provided when source files are generated and stored by the Website Production Engine.',websites:result};
    c.header('Content-Type','application/json; charset=utf-8');
    c.header('Content-Disposition','attachment; filename="novel-website-data-export.json"');
    c.header('Cache-Control','no-store');
    return c.body(JSON.stringify(payload,null,2));
  });
  app.post('/api/portal/order/hosting-cancel-request', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||!['active','past_due'].includes(order.hosting_status))return c.json({error:'Not Active',message:'There is no active hosting subscription to cancel.'},409);
    const intent=await db.queryFirst<any>("SELECT * FROM client_order_hosting_intents WHERE order_id=? AND status='active' ORDER BY activated_at DESC LIMIT 1",[order.id]);
    if(!intent?.membership_id)return c.json({error:'Subscription Reference Missing',message:'The Whop membership reference is missing. Contact support to request cancellation.'},409);
    const pending=await db.queryFirst<any>("SELECT id FROM client_order_hosting_cancellation_requests WHERE order_id=? AND status='pending'",[order.id]);
    if(pending)return c.json({success:true,request_id:pending.id,status:'pending',message:'Your cancellation request is already being processed.'});
    const b=await c.req.json().catch(()=>({}));
    const id='host-cancel-'+crypto.randomUUID();const now=new Date().toISOString();
    await db.execute('INSERT INTO client_order_hosting_cancellation_requests (id,order_id,client_id,hosting_intent_id,status,requested_at,client_note) VALUES (?,?,?,? ,\'pending\',?,?)',[id,order.id,user.client_id,intent.id,now,text(b.note,1000)||null]);
    await logAuditEvent(db,user.id,user.client_id,'HOSTING_CANCELLATION_REQUESTED','CLIENT_ORDER',order.id,{request_id:id,hosting_intent_id:intent.id},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,request_id:id,status:'pending',message:'Your cancellation request has been received. Hosting remains active until the recurring Whop membership is cancelled and the current paid period ends.'});
  });
  app.get('/api/admin/hosting-cancellations', requireAdmin, async c => {
    const db=getDb(c.env?.DB);
    return c.json({requests:await db.query<any>("SELECT r.*,cl.name AS client_name,cl.company AS client_company,cl.contact_email,o.hosting_plan_key,o.hosting_membership_id FROM client_order_hosting_cancellation_requests r JOIN clients cl ON cl.id=r.client_id JOIN client_orders o ON o.id=r.order_id ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END,r.requested_at DESC")});
  });
  app.patch('/api/admin/hosting-cancellations/:id', requireAdmin, async c => {
    const db=getDb(c.env?.DB);const id=c.req.param('id');const request=await db.queryFirst<any>('SELECT * FROM client_order_hosting_cancellation_requests WHERE id=?',[id]);
    if(!request)return c.json({error:'Not Found'},404);
    if(request.status!=='pending')return c.json({error:'Already Processed'},409);
    const b=await c.req.json().catch(()=>({}));const status=b.status==='confirmed'?'confirmed':b.status==='rejected'?'rejected':'';
    if(!status)return c.json({error:'Validation Error',message:'Set status to confirmed or rejected.'},400);
    if(status==='confirmed'&&b.whop_cancelled!==true)return c.json({error:'Whop Cancellation Required',message:'First cancel the matching membership in Whop. Then confirm that action here.'},409);
    const now=new Date().toISOString();const note=text(b.agency_note,1000)||null;
    await db.execute('UPDATE client_order_hosting_cancellation_requests SET status=?,processed_at=?,processed_by=?,agency_note=? WHERE id=?',[status,now,c.get('user').id,note,id]);
    if(status==='confirmed'){
      await db.execute("UPDATE client_order_hosting_intents SET status='cancelled',updated_at=? WHERE id=?",[now,request.hosting_intent_id]);
      await db.execute("UPDATE client_orders SET hosting_status='cancelled',hosting_next_billing_at=NULL,updated_at=? WHERE id=?",[now,request.order_id]);
      await db.execute("UPDATE websites SET status='suspended',updated_at=? WHERE client_id=? AND status='active'",[now,request.client_id]);
    }
    await logAuditEvent(db,c.get('user').id,request.client_id,'HOSTING_CANCELLATION_'+status.toUpperCase(),'CLIENT_ORDER',request.order_id,{request_id:id,agency_note:note},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,status,message:status==='confirmed'?'Cancellation recorded after Whop membership cancellation.':'Cancellation request rejected; subscription remains unchanged.'});
  });
  app.post('/api/portal/order/agreement-email', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const record=await db.queryFirst<any>("SELECT a.*,cl.contact_email FROM client_order_agreement_acceptances a JOIN clients cl ON cl.id=a.client_id WHERE a.client_id=? ORDER BY a.accepted_at DESC LIMIT 1",[user.client_id]);
    if(!record)return c.json({error:'Not Found',message:'No recorded agreement acceptance was found.'},404);
    if(record.email_status==='sent')return c.json({success:true,email_status:'sent',message:'The agreement copy was already emailed.'});
    let snapshot:any={};try{snapshot=JSON.parse(record.agreement_snapshot_json);}catch{return c.json({error:'Conflict',message:'The saved agreement copy cannot be read.'},409);}
    const result=await sendAgreementCopy(c.env,{email:String(record.contact_email||''),signer:record.signer_name,snapshot,acceptanceId:record.id});
    const now=new Date().toISOString();
    await db.execute('UPDATE client_order_agreement_acceptances SET email_status=?,email_sent_at=?,email_error=?,updated_at=? WHERE id=?',[result.status,result.status==='sent'?now:null,result.error||null,now,record.id]);
    return c.json({success:result.status==='sent',email_status:result.status,email_error:result.error||null,message:result.status==='sent'?'Agreement copy emailed successfully.':result.status==='pending_configuration'?'Email is not configured yet.':'Email delivery failed. Please retry later.'});
  });
  // No test bypass: order settlement is exclusively driven by verified Whop webhooks.
}
