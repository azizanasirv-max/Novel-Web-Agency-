import { Hono } from 'hono';
import crypto from 'node:crypto';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';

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
  version: 1,
  title: 'Website Design & Development Agreement',
  sections: [
    { title: 'Project scope', body: 'Novel Web Agency will deliver the website services included in the package selected in this order. Additional work outside that scope requires written approval and may be quoted separately.' },
    { title: 'Client responsibilities', body: 'The client will provide accurate business information, brand assets, content, approvals and access reasonably required to complete the project.' },
    { title: 'Timeline and revisions', body: 'Work begins after the required initial payment and receipt of essential materials. Delivery dates are estimates and may change when client feedback or materials are delayed. Included revisions are limited to the selected package scope.' },
    { title: 'Payment', body: 'The selected upfront amount is due before production begins. Any remaining balance is due before final handover or publication. Third-party fees, domain renewals and optional ongoing care are separate unless expressly included.' },
    { title: 'Ownership and third parties', body: 'After all agreed project fees are paid, the client receives the agreed website deliverables. Third-party platforms, fonts, plugins and services remain subject to their own licence terms.' },
    { title: 'Cancellation and communication', body: 'Either party should raise concerns promptly in writing. Work already completed and approved third-party costs remain payable. Project communication and approvals are recorded in the client workspace.' }
  ]
};


function escapeEmailHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch));
}

async function sendAgreementCopy(env: any, input: {email:string; signer:string; orderId:string; snapshot:any; acceptanceId:string}) {
  const apiKey=env?.RESEND_API_KEY||(typeof process!=='undefined'?process.env?.RESEND_API_KEY:undefined);
  if(!apiKey)return {status:'pending_configuration',error:'RESEND_API_KEY is not configured.'};
  const from=env?.EMAIL_FROM||env?.RESEND_FROM_EMAIL||(typeof process!=='undefined'?process.env?.EMAIL_FROM:undefined)||'Novel Web Agency <onboarding@resend.dev>';
  const sections=(input.snapshot.sections||[]).map((section:any)=>'<h3 style="margin:24px 0 6px;color:#18382c">'+escapeEmailHtml(section.title)+'</h3><p style="margin:0;line-height:1.65;color:#43564b">'+escapeEmailHtml(section.body)+'</p>').join('');
  const html='<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#1e3027"><h2 style="color:#173d2b">Your accepted project agreement</h2><p>Hello '+escapeEmailHtml(input.signer)+',</p><p>This is a copy of the exact project agreement you accepted with Novel Web Agency.</p><div style="padding:18px;background:#f5f4ed;border-radius:12px"><p><b>Agreement:</b> '+escapeEmailHtml(input.snapshot.title)+'</p><p><b>Version:</b> '+escapeEmailHtml(input.snapshot.version)+'</p><p><b>Package:</b> '+escapeEmailHtml(input.snapshot.package_name)+'</p><p><b>Project total:</b> (app: Hono<Env>) {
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
    const paid=b.paid_cents===undefined?old.paid_cents:Number(b.paid_cents);
    if(status&&!['not_started','discovery','design','development','client_review','launch','delivered'].includes(status))return c.json({error:'Validation Error',message:'Invalid project status.'},400);
    if(!Number.isInteger(progress)||progress<0||progress>100||!Number.isInteger(paid)||paid<0||paid>old.total_cents)return c.json({error:'Validation Error',message:'Invalid progress or payment amount.'},400);
    const delivery=text(b.delivery_url,1000); const review=text(b.review_url,1000); const care=text(b.care_subscription_url,1000);
    for(const u of [delivery,review,care])if(u){try{const x=new URL(u);if(x.protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Links must be valid HTTPS URLs.'},400);}}
    const now=new Date().toISOString(); const payStatus=paid>=old.total_cents?'paid':paid>0?'partially_paid':old.payment_status;
    await db.execute('UPDATE client_orders SET project_status=?,project_progress=?,paid_cents=?,payment_status=?,delivery_url=?,review_url=?,care_subscription_url=?,delivery_approved_at=CASE WHEN ? IS NOT NULL AND ?=100 THEN COALESCE(delivery_approved_at,?) ELSE delivery_approved_at END,updated_at=? WHERE id=?',
      [status||old.project_status,progress,paid,payStatus,delivery||old.delivery_url,review||old.review_url,care||old.care_subscription_url,delivery||null,progress,now,now,id]);
    await logAuditEvent(db,c.get('user').id,old.client_id,'CLIENT_ORDER_UPDATED','CLIENT_ORDER',id,{project_status:status||old.project_status,project_progress:progress,paid_cents:paid},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id])});
  });
  app.get('/api/portal/order', requireAuth, async c => {
    const user=c.get('user'); if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB); const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
    let order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order){const id='ord-'+crypto.randomUUID();const now=new Date().toISOString();await db.execute('INSERT INTO client_orders (id,client_id,created_at,updated_at) VALUES (?,?,?,?)',[id,user.client_id,now,now]);order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id]);}
    let details:any={};try{details=JSON.parse(order.business_details_json||'{}');}catch{}
    const website=await db.queryFirst<any>("SELECT preview_url FROM websites WHERE client_id=? AND preview_url IS NOT NULL AND preview_url!='' ORDER BY created_at DESC LIMIT 1",[user.client_id]);
    details.preview_url=details.preview_url||website?.preview_url||'';
    return c.json({order,client:{id:client.id,name:client.name,company:client.company,email:client.contact_email},details,packages:await db.query<any>('SELECT package_key,name,price_cents,description,features_json FROM order_packages WHERE is_active=1 ORDER BY sort_order'),agreement,careConsent:await db.queryFirst<any>('SELECT id,plan_key,amount_cents,first_charge_date,billing_timezone,renewal_rule,cancellation_terms,consent_version,signer_name,accepted_at FROM client_order_care_consents WHERE order_id=? ORDER BY accepted_at DESC LIMIT 1',[order.id])});
  });
  app.put('/api/portal/order', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);if(!order)return c.json({error:'Not Found'},404);
    if(order.agreement_accepted_at||order.payment_status!=='not_requested')return c.json({error:'Locked',message:'This order has been submitted and can no longer be edited.'},409);
    const b=await c.req.json().catch(()=>({}));const p=await db.queryFirst<any>('SELECT * FROM order_packages WHERE package_key=? AND is_active=1',[text(b.package_key,20)]);
    if(!p)return c.json({error:'Validation Error',message:'Choose an available package.'},400);
    const details={business_name:text(b.business_name,160),phone:text(b.phone,50),email:text(b.email,180).toLowerCase(),hours:text(b.hours,1000),services:text(b.services,3000),assets_url:text(b.assets_url,1000),preview_url:text(b.preview_url,1000)};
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
    const b=await c.req.json().catch(()=>({}));const signer=text(b.signer,120);
    if(b.accepted!==true||signer.length<2)return c.json({error:'Validation Error',message:'Tick the agreement box and enter your full name.'},400);
    const now=new Date().toISOString();
    const snapshot={...agreement,version:String(agreement.version),package_name:order.package_name_snapshot,total_cents:Number(order.total_cents),upfront_cents:Number(order.upfront_cents),accepted_by:signer,accepted_at:now};
    const snapshotJson=JSON.stringify(snapshot);
    const snapshotHash=crypto.createHash('sha256').update(snapshotJson).digest('hex');
    const acceptanceId='agr-'+crypto.randomUUID();
    const ip=(c.req.header('cf-connecting-ip')||c.req.header('x-forwarded-for')?.split(',')[0]?.trim()||'').slice(0,100)||null;
    const userAgent=(c.req.header('user-agent')||'').slice(0,500)||null;
    await db.execute('INSERT INTO client_order_agreement_acceptances (id,order_id,client_id,agreement_version,agreement_snapshot_json,agreement_sha256,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,email_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?,\'pending\',?,?)',[acceptanceId,order.id,user.client_id,snapshot.version,snapshotJson,snapshotHash,signer,now,ip,userAgent,now,now]);
    await db.execute('UPDATE client_orders SET agreement_accepted_at=?,agreement_signer=?,agreement_snapshot_json=?,updated_at=? WHERE id=?',[now,signer,snapshotJson,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_AGREEMENT_ACCEPTED','CLIENT_ORDER',order.id,{agreement_version:snapshot.version,acceptance_id:acceptanceId,agreement_sha256:snapshotHash,signer,accepted_checkbox:true,accepted_at:now,user_agent:userAgent},ip);
    const email=await sendAgreementCopy(c.env,{email:String(order.contact_email||''),signer,orderId:order.id,snapshot,acceptanceId});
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
    if(['paid','skipped_test'].includes(order.payment_status))return c.json({error:'Conflict',message:'This order is already settled.'},409);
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
    await db.execute("UPDATE client_orders SET payment_choice=?,payment_status='pending',updated_at=? WHERE id=? AND payment_status NOT IN ('paid','skipped_test')",[choice,now,order.id]);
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
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({error:'Not Found'},404);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Choose handover or maintenance after the website is live and the project balance is fully paid.'},409);
    const b=await c.req.json().catch(()=>({}));const choice=b.choice==='maintenance'?'maintenance':b.choice==='handover'?'handover':'';
    if(!choice)return c.json({error:'Validation Error',message:'Choose full handover or ongoing maintenance.'},400);
    const planKey=choice==='maintenance'?String(b.plan_key||''):'';
    if(choice==='maintenance'&&!['starter','growth','pro'].includes(planKey))return c.json({error:'Validation Error',message:'Choose one of the available monthly maintenance plans.'},400);
    if(order.care_status==='active')return c.json({error:'Conflict',message:'An active maintenance subscription cannot be replaced here.'},409);
    const now=new Date().toISOString();
    await db.execute("UPDATE client_orders SET handover_choice=?,care_plan_key=?,care_status=?,care_selected_at=?,updated_at=? WHERE id=?",[choice,choice==='maintenance'?planKey:null,choice==='maintenance'?'pending_activation':'declined',choice==='maintenance'?now:null,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_HANDOVER_CHOICE_SAVED','CLIENT_ORDER',order.id,{choice,plan_key:planKey||null},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,choice,care_status:choice==='maintenance'?'pending_activation':'declined',message:choice==='maintenance'?'Maintenance selected. No charge will be made until the live-site checkout is completed.':'Full handover selected.'});
  });
  app.post('/api/portal/order/agreement-email', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const record=await db.queryFirst<any>("SELECT a.*,cl.contact_email FROM client_order_agreement_acceptances a JOIN clients cl ON cl.id=a.client_id WHERE a.client_id=? ORDER BY a.accepted_at DESC LIMIT 1",[user.client_id]);
    if(!record)return c.json({error:'Not Found',message:'No recorded agreement acceptance was found.'},404);
    if(record.email_status==='sent')return c.json({success:true,email_status:'sent',message:'The agreement copy was already emailed.'});
    let snapshot:any={};try{snapshot=JSON.parse(record.agreement_snapshot_json);}catch{return c.json({error:'Conflict',message:'The saved agreement copy cannot be read.'},409);}
    const result=await sendAgreementCopy(c.env,{email:String(record.contact_email||''),signer:record.signer_name,orderId:record.order_id,snapshot,acceptanceId:record.id});
    const now=new Date().toISOString();
    await db.execute('UPDATE client_order_agreement_acceptances SET email_status=?,email_sent_at=?,email_error=?,updated_at=? WHERE id=?',[result.status,result.status==='sent'?now:null,result.error||null,now,record.id]);
    return c.json({success:result.status==='sent',email_status:result.status,email_error:result.error||null,message:result.status==='sent'?'Agreement copy emailed successfully.':result.status==='pending_configuration'?'Email is not configured yet.':'Email delivery failed. Please retry later.'});
  });
  app.post('/api/portal/order/care-consent', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({error:'Not Found'},404);
    const b=await c.req.json().catch(()=>({}));const planKey=String(b.plan_key||'');const signer=text(b.signer,120);
    if(b.accepted!==true||!['starter','growth','pro'].includes(planKey)||signer.length<2)return c.json({error:'Validation Error',message:'Choose a care plan, tick its separate consent box and enter your full name.'},400);
    if(order.care_status==='active')return c.json({error:'Conflict',message:'An active care subscription cannot be replaced here.'},409);
    const prices:Record<string,number>={starter:4900,growth:8900,pro:13900};const names:Record<string,string>={starter:'Starter',growth:'Growth',pro:'Pro'};
    const amount=prices[planKey];const now=new Date().toISOString();const firstDate='upon_site_launch';
    const timezone=text(b.timezone,80)||'UTC';try{new Intl.DateTimeFormat('en-US',{timeZone:timezone});}catch{return c.json({error:'Validation Error',message:'Invalid billing timezone.'},400);}
    const renewalRule='After the first successful payment on the site launch date, charge on the same calendar day each month. If a month has no matching day, charge on its final day and resume the original day in the following month.';
    const cancellation='You may cancel at any time before the next scheduled monthly charge. Cancellation stops future charges; the current paid service period remains available until its end.';
    const consentSnapshot={version:'care-consent-v1',plan_key:planKey,plan_name:names[planKey],amount_cents:amount,currency:'USD',first_charge_date:firstDate,billing_timezone:timezone,renewal_rule:renewalRule,cancellation_terms:cancellation,signer_name:signer,accepted_at:now};
    const consentId='care-consent-'+crypto.randomUUID();const ip=(c.req.header('cf-connecting-ip')||c.req.header('x-forwarded-for')?.split(',')[0]?.trim()||'').slice(0,100)||null;const ua=(c.req.header('user-agent')||'').slice(0,500)||null;
    await db.execute('INSERT INTO client_order_care_consents (id,order_id,client_id,plan_key,amount_cents,first_charge_date,renewal_rule,cancellation_terms,consent_version,consent_snapshot_json,signer_name,accepted_checkbox,accepted_at,accepted_ip,accepted_user_agent,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)',[consentId,order.id,user.client_id,planKey,amount,firstDate,renewalRule,cancellation,'care-consent-v1',JSON.stringify(consentSnapshot),signer,now,ip,ua,now]);
    await db.execute("UPDATE client_orders SET handover_choice='maintenance',care_plan_key=?,care_status='pending_activation',care_selected_at=?,updated_at=? WHERE id=?",[planKey,now,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_CARE_PLAN_CONSENT_RECORDED','CLIENT_ORDER',order.id,{consent_id:consentId,plan_key:planKey,amount_cents:amount,first_charge_date:firstDate,billing_timezone:timezone,renewal_rule:renewalRule,cancellation_terms:cancellation,signer,accepted_checkbox:true},ip);
    return c.json({success:true,consent_id:consentId,plan_key:planKey,amount_cents:amount,first_charge_date:firstDate,billing_timezone:timezone,renewal_rule:renewalRule,cancellation_terms:cancellation,status:'consent_saved',message:'Your separate care-plan consent has been saved. No charge has been made. We will confirm the first charge date when the site is ready to go live.'});
  });
  app.post('/api/portal/order/maintenance-checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||order.handover_choice!=='maintenance'||order.care_status!=='pending_activation'||!order.care_plan_key)return c.json({error:'Conflict',message:'Select a maintenance plan first.'},409);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Maintenance checkout opens only after the website is live and the project is fully paid.'},409);
    const existing=await db.queryFirst<any>("SELECT * FROM client_order_care_intents WHERE order_id=? AND status='pending'",[order.id]);
    if(existing&&existing.plan_key===order.care_plan_key){let safe=false;try{const u=new URL(existing.checkout_url);safe=u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname.toLowerCase());}catch{}if(safe)return c.json({success:true,checkout_url:existing.checkout_url,reused:true,amount_cents:existing.amount_cents});}
    if(existing)await db.execute("UPDATE client_order_care_intents SET status='failed',updated_at=? WHERE id=?",[new Date().toISOString(),existing.id]);
    const prices:Record<string,number>={starter:4900,growth:8900,pro:13900};
    const titles:Record<string,string>={starter:'Website Care Starter',growth:'Website Care Growth',pro:'Website Care Pro'};
    const amount=prices[order.care_plan_key];
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id||!String(company.company_id).startsWith('biz_'))return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    const id='care-'+crypto.randomUUID();const now=new Date().toISOString();
    const metadata={nexus_care_intent_id:id,nexus_order_id:order.id,nexus_client_id:user.client_id,nexus_care_plan_key:order.care_plan_key,nexus_expected_amount_cents:String(amount)};
    const payload={account_id:company.company_id,variant:{billing_type:'renewal',initial_price:0,renewal_price:amount/100,billing_period:30,currency:'usd',title:titles[order.care_plan_key],description:'Monthly website maintenance. Subscription begins when the client completes checkout after website launch.',visibility:'hidden',unlimited_stock:true},mode:'payment',redirect_url:new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev')).toString(),metadata,force_create_new_plan:true};
    const response=await fetch('https://api.whop.com/api/v1/checkout_configurations',{method:'POST',headers:{Authorization:'Bearer '+apiKey,Accept:'application/json','Content-Type':'application/json','Api-Version-Date':'2026-10-27-2','Idempotency-Key':id},body:JSON.stringify(payload)});
    const checkout:any=await response.json().catch(()=>({}));
    const variantId=String(checkout.variant?.id||checkout.variant_id||checkout.plan?.id||checkout.plan_id||'');
    const configId=String(checkout.id||'');const url=String(checkout.purchase_url||'');
    let parsed:URL|null=null;try{parsed=new URL(url);}catch{}
    const billingType=String(checkout.variant?.billing_type||checkout.plan?.billing_type||'');
    if(!response.ok||!variantId.startsWith('plan_')||!configId.startsWith('ch_')||!parsed||parsed.protocol!=='https:'||!['whop.com','www.whop.com'].includes(parsed.hostname.toLowerCase())||(billingType&&billingType!=='renewal')){
      console.error('[WHOP_CARE_CHECKOUT_FAILED]',{status:response.status,planKey:order.care_plan_key,variant:!!variantId,config:!!configId,url:!!parsed,billingType});
      return c.json({error:'Checkout Unavailable',message:'Whop could not create a verified monthly maintenance checkout. No payment was taken.'},502);
    }
    await db.execute("INSERT INTO client_order_care_intents (id,order_id,client_id,plan_key,variant_id,checkout_configuration_id,amount_cents,checkout_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?, 'pending',?,?)",[id,order.id,user.client_id,order.care_plan_key,variantId,configId,amount,url,now,now]);
    await db.execute("UPDATE client_orders SET care_status='checkout_pending',updated_at=? WHERE id=?",[now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_MAINTENANCE_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{plan_key:order.care_plan_key,amount_cents:amount,variant_id:variantId,checkout_configuration_id:configId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:url,amount_cents:amount,plan_key:order.care_plan_key,variant_id:variantId,checkout_configuration_id:configId});
  });

  // Temporary test bypass remains available only to the existing designated test account.
  app.post('/api/portal/order/payment-skip', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const client=await db.queryFirst<any>('SELECT contact_email FROM clients WHERE id=?',[user.client_id]);
    if(String(client?.contact_email||'').trim().toLowerCase()!=='novelwebagency@gmail.com')return c.json({error:'Forbidden',message:'The temporary payment skip is restricted to the designated test client.'},403);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order?.agreement_accepted_at||!order?.package_key)return c.json({error:'Conflict',message:'Complete the agreement and select a package before using the test skip.'},409);
    if(['paid','skipped_test'].includes(order.payment_status))return c.json({error:'Conflict',message:'This order is already settled.'},409);
    const now=new Date().toISOString();
    await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE order_id=? AND status='pending'",[now,order.id]);
    await db.execute("UPDATE client_orders SET payment_status='skipped_test',updated_at=? WHERE id=?",[now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_PAYMENT_SKIPPED_TEST','CLIENT_ORDER',order.id,{temporary:true},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,temporary:true,payment_status:'skipped_test',message:'Temporary test payment skip applied. No payment was made.'});
  });
}
+(Number(input.snapshot.total_cents)/100).toFixed(2)+'</p><p><b>Accepted by:</b> '+escapeEmailHtml(input.signer)+'</p><p><b>Accepted at:</b> '+escapeEmailHtml(input.snapshot.accepted_at)+'</p><p><b>Record reference:</b> '+escapeEmailHtml(input.acceptanceId)+'</p></div>'+sections+'<p style="margin-top:28px;color:#66766c;font-size:12px">Keep this email for your records. Contact Novel Web Agency if you have questions about the agreement.</p></div>';
  try {
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[input.email],subject:'Copy of your accepted Novel Web Agency agreement',html,tags:[{name:'type',value:'agreement-copy'}]})});
    const result:any=await response.json().catch(()=>({}));
    if(!response.ok)return {status:'failed',error:String(result.message||result.name||'Email provider rejected the request.').slice(0,300)};
    return {status:'sent',email_id:String(result.id||''),error:null};
  } catch (error:any) {
    return {status:'failed',error:String(error?.message||'Email delivery request failed.').slice(0,300)};
  }
}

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
    const paid=b.paid_cents===undefined?old.paid_cents:Number(b.paid_cents);
    if(status&&!['not_started','discovery','design','development','client_review','launch','delivered'].includes(status))return c.json({error:'Validation Error',message:'Invalid project status.'},400);
    if(!Number.isInteger(progress)||progress<0||progress>100||!Number.isInteger(paid)||paid<0||paid>old.total_cents)return c.json({error:'Validation Error',message:'Invalid progress or payment amount.'},400);
    const delivery=text(b.delivery_url,1000); const review=text(b.review_url,1000); const care=text(b.care_subscription_url,1000);
    for(const u of [delivery,review,care])if(u){try{const x=new URL(u);if(x.protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Links must be valid HTTPS URLs.'},400);}}
    const now=new Date().toISOString(); const payStatus=paid>=old.total_cents?'paid':paid>0?'partially_paid':old.payment_status;
    await db.execute('UPDATE client_orders SET project_status=?,project_progress=?,paid_cents=?,payment_status=?,delivery_url=?,review_url=?,care_subscription_url=?,delivery_approved_at=CASE WHEN ? IS NOT NULL AND ?=100 THEN COALESCE(delivery_approved_at,?) ELSE delivery_approved_at END,updated_at=? WHERE id=?',
      [status||old.project_status,progress,paid,payStatus,delivery||old.delivery_url,review||old.review_url,care||old.care_subscription_url,delivery||null,progress,now,now,id]);
    await logAuditEvent(db,c.get('user').id,old.client_id,'CLIENT_ORDER_UPDATED','CLIENT_ORDER',id,{project_status:status||old.project_status,project_progress:progress,paid_cents:paid},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id])});
  });
  app.get('/api/portal/order', requireAuth, async c => {
    const user=c.get('user'); if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB); const client=await db.queryFirst<any>('SELECT * FROM clients WHERE id=?',[user.client_id]);
    let order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order){const id='ord-'+crypto.randomUUID();const now=new Date().toISOString();await db.execute('INSERT INTO client_orders (id,client_id,created_at,updated_at) VALUES (?,?,?,?)',[id,user.client_id,now,now]);order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[id]);}
    let details:any={};try{details=JSON.parse(order.business_details_json||'{}');}catch{}
    const website=await db.queryFirst<any>("SELECT preview_url FROM websites WHERE client_id=? AND preview_url IS NOT NULL AND preview_url!='' ORDER BY created_at DESC LIMIT 1",[user.client_id]);
    details.preview_url=details.preview_url||website?.preview_url||'';
    return c.json({order,client:{id:client.id,name:client.name,company:client.company,email:client.contact_email},details,packages:await db.query<any>('SELECT package_key,name,price_cents,description,features_json FROM order_packages WHERE is_active=1 ORDER BY sort_order'),agreement});
  });
  app.put('/api/portal/order', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);if(!order)return c.json({error:'Not Found'},404);
    if(order.agreement_accepted_at||order.payment_status!=='not_requested')return c.json({error:'Locked',message:'This order has been submitted and can no longer be edited.'},409);
    const b=await c.req.json().catch(()=>({}));const p=await db.queryFirst<any>('SELECT * FROM order_packages WHERE package_key=? AND is_active=1',[text(b.package_key,20)]);
    if(!p)return c.json({error:'Validation Error',message:'Choose an available package.'},400);
    const details={business_name:text(b.business_name,160),phone:text(b.phone,50),email:text(b.email,180).toLowerCase(),hours:text(b.hours,1000),services:text(b.services,3000),assets_url:text(b.assets_url,1000),preview_url:text(b.preview_url,1000)};
    if(details.business_name.length<2||details.phone.length<5||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))return c.json({error:'Validation Error',message:'Enter a business name, valid email and phone number.'},400);
    if(details.assets_url){try{if(new URL(details.assets_url).protocol!=='https:')throw 0;}catch{return c.json({error:'Validation Error',message:'Asset folder link must use HTTPS.'},400);}}
    const now=new Date().toISOString();await db.execute('UPDATE client_orders SET package_key=?,package_name_snapshot=?,total_cents=?,upfront_cents=?,business_details_json=?,updated_at=? WHERE id=?',[p.package_key,p.name,p.price_cents,Math.ceil(p.price_cents/2),JSON.stringify(details),now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_DETAILS_SAVED','CLIENT_ORDER',order.id,{package_key:p.package_key},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id])});
  });
  app.post('/api/portal/order/accept-agreement', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||!order.package_key||!order.total_cents)return c.json({error:'Conflict',message:'Save your package and business details first.'},409);
    if(order.agreement_accepted_at)return c.json({success:true,order});
    const b=await c.req.json().catch(()=>({}));const signer=text(b.signer,120);
    if(!b.accepted||signer.length<2)return c.json({error:'Validation Error',message:'Confirm acceptance and enter your full name.'},400);
    const now=new Date().toISOString();const snapshot={...agreement,package_name:order.package_name_snapshot,total_cents:order.total_cents,upfront_cents:order.upfront_cents,accepted_by:signer,accepted_at:now};
    await db.execute('UPDATE client_orders SET agreement_accepted_at=?,agreement_signer=?,agreement_snapshot_json=?,updated_at=? WHERE id=?',[now,signer,JSON.stringify(snapshot),now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_AGREEMENT_ACCEPTED','CLIENT_ORDER',order.id,{version:1,signer},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,order:await db.queryFirst<any>('SELECT * FROM client_orders WHERE id=?',[order.id])});
  });
  // Create a server-priced, one-time Whop checkout for the selected order amount.
  app.post('/api/portal/order/checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const order=await db.queryFirst<any>('SELECT o.*,cl.contact_email,cl.name AS client_name FROM client_orders o JOIN clients cl ON cl.id=o.client_id WHERE o.client_id=?',[user.client_id]);
    if(!order?.agreement_accepted_at)return c.json({error:'Conflict',message:'Accept the in-app agreement before paying.'},409);
    if(!order.package_key||!Number.isSafeInteger(Number(order.total_cents))||Number(order.total_cents)<100)return c.json({error:'Conflict',message:'Select and save a package before paying.'},409);
    if(['paid','skipped_test'].includes(order.payment_status))return c.json({error:'Conflict',message:'This order is already settled.'},409);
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
    await db.execute("UPDATE client_orders SET payment_choice=?,payment_status='pending',updated_at=? WHERE id=? AND payment_status NOT IN ('paid','skipped_test')",[choice,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{choice,amount_cents:amountCents,redirect_url:redirectUrl,checkout_configuration_id:checkoutConfigurationId,variant_id:createdPlanId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:purchaseUrl,redirect_url:redirectUrl,amount_cents:amountCents,plan_id:createdPlanId,variant_id:createdPlanId,checkout_configuration_id:checkoutConfigurationId});
  });

  app.get('/api/portal/order/payments', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({order:null,payments:[],agreement:null});
    const payments=await db.query<any>('SELECT id,amount_cents,currency,payment_type,status,whop_transaction_id,created_at FROM payments WHERE client_id=? ORDER BY created_at DESC',[user.client_id]);
    let agreementSnapshot=null;try{agreementSnapshot=order.agreement_snapshot_json?JSON.parse(order.agreement_snapshot_json):null;}catch{}
    return c.json({order,payments,agreement:agreementSnapshot});
  });
  app.post('/api/portal/order/handover-choice', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order)return c.json({error:'Not Found'},404);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Choose handover or maintenance after the website is live and the project balance is fully paid.'},409);
    const b=await c.req.json().catch(()=>({}));const choice=b.choice==='maintenance'?'maintenance':b.choice==='handover'?'handover':'';
    if(!choice)return c.json({error:'Validation Error',message:'Choose full handover or ongoing maintenance.'},400);
    const planKey=choice==='maintenance'?String(b.plan_key||''):'';
    if(choice==='maintenance'&&!['starter','growth','pro'].includes(planKey))return c.json({error:'Validation Error',message:'Choose one of the available monthly maintenance plans.'},400);
    if(order.care_status==='active')return c.json({error:'Conflict',message:'An active maintenance subscription cannot be replaced here.'},409);
    const now=new Date().toISOString();
    await db.execute("UPDATE client_orders SET handover_choice=?,care_plan_key=?,care_status=?,care_selected_at=?,updated_at=? WHERE id=?",[choice,choice==='maintenance'?planKey:null,choice==='maintenance'?'pending_activation':'declined',choice==='maintenance'?now:null,now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_HANDOVER_CHOICE_SAVED','CLIENT_ORDER',order.id,{choice,plan_key:planKey||null},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,choice,care_status:choice==='maintenance'?'pending_activation':'declined',message:choice==='maintenance'?'Maintenance selected. No charge will be made until the live-site checkout is completed.':'Full handover selected.'});
  });
  app.post('/api/portal/order/maintenance-checkout', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order||order.handover_choice!=='maintenance'||order.care_status!=='pending_activation'||!order.care_plan_key)return c.json({error:'Conflict',message:'Select a maintenance plan first.'},409);
    if(order.project_status!=='delivered'||!order.delivery_url||Number(order.paid_cents)<Number(order.total_cents))return c.json({error:'Not Ready',message:'Maintenance checkout opens only after the website is live and the project is fully paid.'},409);
    const existing=await db.queryFirst<any>("SELECT * FROM client_order_care_intents WHERE order_id=? AND status='pending'",[order.id]);
    if(existing&&existing.plan_key===order.care_plan_key){let safe=false;try{const u=new URL(existing.checkout_url);safe=u.protocol==='https:'&&['whop.com','www.whop.com'].includes(u.hostname.toLowerCase());}catch{}if(safe)return c.json({success:true,checkout_url:existing.checkout_url,reused:true,amount_cents:existing.amount_cents});}
    if(existing)await db.execute("UPDATE client_order_care_intents SET status='failed',updated_at=? WHERE id=?",[new Date().toISOString(),existing.id]);
    const prices:Record<string,number>={starter:4900,growth:8900,pro:13900};
    const titles:Record<string,string>={starter:'Website Care Starter',growth:'Website Care Growth',pro:'Website Care Pro'};
    const amount=prices[order.care_plan_key];
    const apiKey=c.env?.WHOP_API_KEY||(typeof process!=='undefined'?process.env?.WHOP_API_KEY:undefined);
    if(!apiKey)return c.json({error:'Configuration Required',message:'Whop checkout is not configured.'},503);
    const company=await db.queryFirst<any>("SELECT company_id FROM whop_company_config WHERE id='primary'");
    if(!company?.company_id||!String(company.company_id).startsWith('biz_'))return c.json({error:'Configuration Required',message:'The Whop business account is not configured.'},503);
    const id='care-'+crypto.randomUUID();const now=new Date().toISOString();
    const metadata={nexus_care_intent_id:id,nexus_order_id:order.id,nexus_client_id:user.client_id,nexus_care_plan_key:order.care_plan_key,nexus_expected_amount_cents:String(amount)};
    const payload={account_id:company.company_id,variant:{billing_type:'renewal',initial_price:0,renewal_price:amount/100,billing_period:30,currency:'usd',title:titles[order.care_plan_key],description:'Monthly website maintenance. Subscription begins when the client completes checkout after website launch.',visibility:'hidden',unlimited_stock:true},mode:'payment',redirect_url:new URL('/welcome?payment_return=1&order_id='+encodeURIComponent(order.id),String(c.env?.APP_URL||'https://novel-web-agency.aziza-naser-et.workers.dev')).toString(),metadata,force_create_new_plan:true};
    const response=await fetch('https://api.whop.com/api/v1/checkout_configurations',{method:'POST',headers:{Authorization:'Bearer '+apiKey,Accept:'application/json','Content-Type':'application/json','Api-Version-Date':'2026-10-27-2','Idempotency-Key':id},body:JSON.stringify(payload)});
    const checkout:any=await response.json().catch(()=>({}));
    const variantId=String(checkout.variant?.id||checkout.variant_id||checkout.plan?.id||checkout.plan_id||'');
    const configId=String(checkout.id||'');const url=String(checkout.purchase_url||'');
    let parsed:URL|null=null;try{parsed=new URL(url);}catch{}
    const billingType=String(checkout.variant?.billing_type||checkout.plan?.billing_type||'');
    if(!response.ok||!variantId.startsWith('plan_')||!configId.startsWith('ch_')||!parsed||parsed.protocol!=='https:'||!['whop.com','www.whop.com'].includes(parsed.hostname.toLowerCase())||(billingType&&billingType!=='renewal')){
      console.error('[WHOP_CARE_CHECKOUT_FAILED]',{status:response.status,planKey:order.care_plan_key,variant:!!variantId,config:!!configId,url:!!parsed,billingType});
      return c.json({error:'Checkout Unavailable',message:'Whop could not create a verified monthly maintenance checkout. No payment was taken.'},502);
    }
    await db.execute("INSERT INTO client_order_care_intents (id,order_id,client_id,plan_key,variant_id,checkout_configuration_id,amount_cents,checkout_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?, 'pending',?,?)",[id,order.id,user.client_id,order.care_plan_key,variantId,configId,amount,url,now,now]);
    await db.execute("UPDATE client_orders SET care_status='checkout_pending',updated_at=? WHERE id=?",[now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_MAINTENANCE_CHECKOUT_CREATED','CLIENT_ORDER',order.id,{plan_key:order.care_plan_key,amount_cents:amount,variant_id:variantId,checkout_configuration_id:configId},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,checkout_url:url,amount_cents:amount,plan_key:order.care_plan_key,variant_id:variantId,checkout_configuration_id:configId});
  });

  // Temporary test bypass remains available only to the existing designated test account.
  app.post('/api/portal/order/payment-skip', requireAuth, async c => {
    const user=c.get('user');if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const client=await db.queryFirst<any>('SELECT contact_email FROM clients WHERE id=?',[user.client_id]);
    if(String(client?.contact_email||'').trim().toLowerCase()!=='novelwebagency@gmail.com')return c.json({error:'Forbidden',message:'The temporary payment skip is restricted to the designated test client.'},403);
    const order=await db.queryFirst<any>('SELECT * FROM client_orders WHERE client_id=?',[user.client_id]);
    if(!order?.agreement_accepted_at||!order?.package_key)return c.json({error:'Conflict',message:'Complete the agreement and select a package before using the test skip.'},409);
    if(['paid','skipped_test'].includes(order.payment_status))return c.json({error:'Conflict',message:'This order is already settled.'},409);
    const now=new Date().toISOString();
    await db.execute("UPDATE client_order_payment_intents SET status='failed',updated_at=? WHERE order_id=? AND status='pending'",[now,order.id]);
    await db.execute("UPDATE client_orders SET payment_status='skipped_test',updated_at=? WHERE id=?",[now,order.id]);
    await logAuditEvent(db,user.id,user.client_id,'CLIENT_ORDER_PAYMENT_SKIPPED_TEST','CLIENT_ORDER',order.id,{temporary:true},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,temporary:true,payment_status:'skipped_test',message:'Temporary test payment skip applied. No payment was made.'});
  });
}
