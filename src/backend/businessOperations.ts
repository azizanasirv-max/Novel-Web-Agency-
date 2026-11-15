import { Hono } from 'hono';
import { getDb } from './db';
import { requireAdmin, requireAuth, Env } from './middleware/authMiddleware';
import { logAuditEvent, hashToken } from './auth';
import { notifyWebsiteOwner, notifyWebsiteOwnerSms } from './notifications';
import { executeConfiguredIntegrationAction } from './integrations';
import crypto from 'node:crypto';

const t=(v:any,n=500)=>typeof v==='string'?v.trim().slice(0,n):'';
const id=(prefix:string)=>prefix+'-'+crypto.randomUUID();
const now=()=>new Date().toISOString();
async function ownedSite(db:any,websiteId:string,user:any,adminOnly=false){
 const site=await db.queryFirst('SELECT id,client_id,status FROM websites WHERE id=?',[websiteId]);
 if(!site)return{site:null,response:{error:'Not Found',message:'Website not found.'},status:404};
 if(adminOnly&&user.role!=='admin')return{site:null,response:{error:'Forbidden'},status:403};
 if(user.role!=='admin'&&site.client_id!==user.client_id)return{site:null,response:{error:'Forbidden'},status:403};
 return{site};
}
function validEmail(v:string){return !v||/^\S+@\S+\.\S+$/.test(v);}
async function validPreviewSubmission(db:any,websiteId:string,body:any):Promise<boolean>{
 const buildId=typeof body?.preview_build_id==='string'?body.preview_build_id.slice(0,120):'';
 const key=typeof body?.preview_key==='string'?body.preview_key.slice(0,128):'';
 if(!buildId||!key)return false;
 const build=await db.queryFirst("SELECT preview_token_hash FROM website_builds WHERE id=? AND website_id=? AND status NOT IN ('failed','superseded') AND preview_expires_at>?",[buildId,websiteId,new Date().toISOString()]);
 if(!build?.preview_token_hash)return false;
 return hashToken(key)===build.preview_token_hash;
}

export function registerBusinessOperationsRoutes(app:Hono<Env>){
 app.get('/api/public/websites/:id/services',async c=>{
  const db=getDb(c.env?.DB),site=await db.queryFirst<any>("SELECT id FROM websites WHERE id=? AND status='active'",[c.req.param('id')]);
  if(!site)return c.json({error:'Not Found'},404);
  return c.json({services:await db.query('SELECT id,name,description,category,duration_minutes,price_label FROM website_service_catalog WHERE website_id=? AND is_active=1 ORDER BY sort_order,name',[site.id])});
 });
 app.get('/api/public/websites/:id/availability',async c=>{
  const db=getDb(c.env?.DB),site=await db.queryFirst<any>("SELECT id FROM websites WHERE id=? AND status='active'",[c.req.param('id')]);
  if(!site)return c.json({error:'Not Found'},404);
  const date=t(c.req.query('date'),10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return c.json({error:'Validation Error',message:'Provide date as YYYY-MM-DD.'},400);
  const day=new Date(date+'T00:00:00Z').getUTCDay();
  const staff=await db.query<any>(`SELECT s.id,s.name,s.role,a.start_time,a.end_time FROM website_staff s
   JOIN website_staff_availability a ON a.staff_id=s.id AND a.client_id=s.client_id AND a.website_id=s.website_id
   WHERE s.website_id=? AND s.is_active=1 AND a.weekday=? AND a.is_available=1 ORDER BY s.name,a.start_time`,[site.id,day]);
  const bookings=await db.query<any>("SELECT staff_id,requested_time FROM website_bookings WHERE website_id=? AND requested_date=? AND status IN ('new','confirmed') AND staff_id IS NOT NULL",[site.id,date]);
  const booked=new Map<string,string[]>();for(const b of bookings){const list=booked.get(b.staff_id)||[];list.push(b.requested_time);booked.set(b.staff_id,list);}
  return c.json({date,weekday:day,staff:staff.map((s:any)=>({...s,booked_times:booked.get(s.id)||[]}))});
 });
 // Public estimate request intake. Stored in NexusWeb first; external workflow is optional.
 app.post('/api/public/websites/:id/estimates',async c=>{
  const db=getDb(c.env?.DB),site=await db.queryFirst<any>("SELECT id,client_id,status FROM websites WHERE id=?",[c.req.param('id')]);
  if(!site)return c.json({error:'Not Found'},404);
  const b=await c.req.json().catch(()=>({}));
  if(site.status!=='active'&&!(await validPreviewSubmission(db,site.id,b)))return c.json({error:'Not Found'},404);
  if(t(b.website_url,200))return c.json({success:true});
  const name=t(b.name,100),phone=t(b.phone,50),email=t(b.email,180).toLowerCase(),service=t(b.service,120),description=t(b.description||b.message,3000),location=t(b.location,300),preferredDate=t(b.preferred_date,10);
  if(name.length<2||phone.length<5||description.length<10||!validEmail(email))return c.json({error:'Validation Error',message:'Enter your name, phone number, a valid email address if supplied, and job details.'},400);
  if(preferredDate&&!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate))return c.json({error:'Validation Error',message:'Preferred date must use YYYY-MM-DD.'},400);
  const ip=c.req.header('cf-connecting-ip')||'unknown';
  const {checkRateLimit}=await import('./rateLimiter');
  const limit=await checkRateLimit(db,'public_estimate',crypto.createHash('sha256').update(ip+':'+site.id).digest('hex').slice(0,48),5,60*60*1000,{secret:c.env?.RATE_LIMIT_SECRET,isProduction:c.env?.ENVIRONMENT==='production'});
  if(!limit.allowed)return c.json({error:'Too Many Requests',message:'Please wait before submitting another estimate request.'},429);
  const stamp=now(),estimateId=id('est');
  let customer=await db.queryFirst<any>('SELECT id FROM website_customers WHERE website_id=? AND phone=?',[site.id,phone]);
  if(customer)await db.execute('UPDATE website_customers SET name=?,email=?,last_seen_at=? WHERE id=?',[name,email||null,stamp,customer.id]);
  else{const customerId=id('cust');await db.execute('INSERT INTO website_customers(id,client_id,website_id,name,email,phone,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)',[customerId,site.client_id,site.id,name,email||null,phone,stamp,stamp]);customer={id:customerId};}
  await db.execute('INSERT INTO website_estimates(id,client_id,website_id,customer_id,customer_name,customer_email,customer_phone,service,description,location,preferred_date,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[estimateId,site.client_id,site.id,customer.id,name,email||null,phone,service||null,description,location||null,preferredDate||null,'new',stamp,stamp]);
  await notifyWebsiteOwner(db,c.env,site.client_id,site.id,'New estimate request',name+' requested an estimate for '+(service||'a service')+'. Phone: '+phone+'. Details: '+description);
  await notifyWebsiteOwnerSms(db,c.env,site.client_id,site.id,'New estimate request from '+name+'. Call '+phone+'.');
  const external=await db.queryFirst<any>("SELECT * FROM website_integrations WHERE website_id=? AND feature='estimates' AND mode='external' LIMIT 1",[site.id]);
  let externalSync:'not_configured'|'synced'|'failed'='not_configured';
  if(external?.status==='connected'){
   let settings:any={};try{settings=JSON.parse(external.settings_json||'{}')}catch{}
   const result=await executeConfiguredIntegrationAction(db,c.env,site.id,'estimates',t(settings.action_name||'create_estimate',80),{customer:{name,email:email||null,phone},service:service||null,description,location:location||null,preferred_date:preferredDate||null,estimate_id:estimateId});
   externalSync=result.ok?'synced':'failed';
  }
  return c.json({success:true,message:externalSync==='failed'?'Your request was saved in the business website. External provider synchronization needs attention.':'Your estimate request has been received.',estimate_id:estimateId,external_sync:externalSync},201);
 });


 // Public enquiry intake. Uses the current website ID and accepts signed preview submissions.
 app.post('/api/public/websites/:id/enquiries',async c=>{
  const db=getDb(c.env?.DB),site=await db.queryFirst<any>("SELECT id,client_id,status FROM websites WHERE id=?",[c.req.param('id')]);
  if(!site)return c.json({error:'Not Found',message:'Website not found.'},404);
  const body=await c.req.json().catch(()=>({}));
  if(site.status!=='active'&&!(await validPreviewSubmission(db,site.id,body)))return c.json({error:'Not Found',message:'This website preview is not accepting submissions. Refresh the preview and try again.'},404);
  if(t(body.website_url,200))return c.json({success:true});
  const name=t(body.name,100),phone=t(body.phone,50),email=t(body.email,180).toLowerCase(),service=t(body.service,120),message=t(body.message,2000);
  if(name.length<2||phone.length<5||message.length<8||!validEmail(email))return c.json({error:'Validation Error',message:'Enter your name, phone number, a valid email address if supplied, and a message of at least 8 characters.'},400);
  const ip=c.req.header('cf-connecting-ip')||'unknown';
  const {checkRateLimit}=await import('./rateLimiter');
  const limit=await checkRateLimit(db,'public_enquiry',crypto.createHash('sha256').update(ip+':'+site.id).digest('hex').slice(0,48),5,60*60*1000,{secret:c.env?.RATE_LIMIT_SECRET,isProduction:c.env?.ENVIRONMENT==='production'});
  if(!limit.allowed)return c.json({error:'Too Many Requests',message:'Please wait before sending another enquiry.'},429);
  const stamp=now(),enquiryId=id('enq');
  let customer=await db.queryFirst<any>('SELECT id FROM website_customers WHERE website_id=? AND phone=?',[site.id,phone]);
  if(customer)await db.execute('UPDATE website_customers SET name=?,email=?,last_seen_at=? WHERE id=?',[name,email||null,stamp,customer.id]);
  else{const customerId=id('cust');await db.execute('INSERT INTO website_customers(id,client_id,website_id,name,email,phone,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)',[customerId,site.client_id,site.id,name,email||null,phone,stamp,stamp]);customer={id:customerId};}
  await db.execute('INSERT INTO website_enquiries(id,client_id,website_id,name,email,phone,service,message,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[enquiryId,site.client_id,site.id,name,email||null,phone,service||null,message,'new',stamp]);
  await notifyWebsiteOwner(db,c.env,site.client_id,site.id,'New website enquiry',name+' sent an enquiry.'+(service?' Service: '+service+'.':'')+' Phone: '+phone+'. Email: '+(email||'not provided')+'. Message: '+message);
  return c.json({success:true,message:'Your enquiry has been received. The business will contact you shortly.',enquiry_id:enquiryId},201);
 });

 // Common read APIs for admin and client portal.
 for(const prefix of ['/api/admin/websites/:id','/api/portal/websites/:id']){
  const admin=prefix.startsWith('/api/admin');
  const guard=admin?requireAdmin:requireAuth;
  app.get(prefix+'/operations',guard,async c=>{
   const db=getDb(c.env?.DB),user=c.get('user'),owned=await ownedSite(db,c.req.param('id')||'',user,admin);
   if(!owned.site)return c.json(owned.response,owned.status as any);
   const site=owned.site;
   const [customers,services,estimates,staff,availability]=await Promise.all([
    db.query('SELECT * FROM website_customers WHERE client_id=? AND website_id=? ORDER BY last_seen_at DESC LIMIT 300',[site.client_id,site.id]),
    db.query('SELECT * FROM website_service_catalog WHERE client_id=? AND website_id=? ORDER BY sort_order,name',[site.client_id,site.id]),
    db.query('SELECT * FROM website_estimates WHERE client_id=? AND website_id=? ORDER BY created_at DESC LIMIT 200',[site.client_id,site.id]),
    db.query('SELECT * FROM website_staff WHERE client_id=? AND website_id=? ORDER BY name',[site.client_id,site.id]),
    db.query('SELECT a.* FROM website_staff_availability a WHERE a.client_id=? AND a.website_id=? ORDER BY a.weekday,a.start_time',[site.client_id,site.id])
   ]);
   return c.json({customers,services,estimates,staff,availability});
  });
 }
 // Service catalogue create/update/delete. Client portal and admin have tenant-bound access.
 for(const [prefix,guard,admin] of [['/api/admin/websites/:id/services',requireAdmin,true],['/api/portal/websites/:id/services',requireAuth,false]] as const){
  app.post(prefix,guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const b=await c.req.json().catch(()=>({})),name=t(b.name,120);if(!name)return c.json({error:'Validation Error',message:'Service name is required.'},400);
   const stamp=now(),serviceId=id('svc');
   await db.execute('INSERT INTO website_service_catalog(id,client_id,website_id,name,description,category,duration_minutes,price_label,is_active,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[serviceId,owned.site.client_id,owned.site.id,name,t(b.description,1000)||null,t(b.category,100)||null,Number.isInteger(b.duration_minutes)&&b.duration_minutes>0&&b.duration_minutes<=1440?b.duration_minutes:null,t(b.price_label,100)||null,b.is_active===false?0:1,Number.isInteger(b.sort_order)?b.sort_order:0,stamp,stamp]);
   await logAuditEvent(db,c.get('user').id,owned.site.client_id,'BUSINESS_SERVICE_CREATED','BUSINESS_SERVICE',serviceId,{name},c.req.header('cf-connecting-ip')||null);
   return c.json({success:true,service:await db.queryFirst('SELECT * FROM website_service_catalog WHERE id=?',[serviceId])},201);
  });
  app.patch(prefix+'/:serviceId',guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const old=await db.queryFirst<any>('SELECT * FROM website_service_catalog WHERE id=? AND client_id=? AND website_id=?',[c.req.param('serviceId'),owned.site.client_id,owned.site.id]);if(!old)return c.json({error:'Not Found'},404);
   const b=await c.req.json().catch(()=>({})),stamp=now();
   await db.execute('UPDATE website_service_catalog SET name=?,description=?,category=?,duration_minutes=?,price_label=?,is_active=?,sort_order=?,updated_at=? WHERE id=?',[b.name===undefined?old.name:t(b.name,120),b.description===undefined?old.description:t(b.description,1000),b.category===undefined?old.category:t(b.category,100),b.duration_minutes===undefined?old.duration_minutes:(Number.isInteger(b.duration_minutes)&&b.duration_minutes>0&&b.duration_minutes<=1440?b.duration_minutes:null),b.price_label===undefined?old.price_label:t(b.price_label,100),b.is_active===undefined?old.is_active:(b.is_active?1:0),Number.isInteger(b.sort_order)?b.sort_order:old.sort_order,stamp,old.id]);
   return c.json({success:true,service:await db.queryFirst('SELECT * FROM website_service_catalog WHERE id=?',[old.id])});
  });
  app.delete(prefix+'/:serviceId',guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const result=await db.execute('DELETE FROM website_service_catalog WHERE id=? AND client_id=? AND website_id=?',[c.req.param('serviceId'),owned.site.client_id,owned.site.id]);
   return c.json({success:true});
  });
 }
 // Estimate status and internal notes management.
 for(const [prefix,guard,admin] of [['/api/admin/websites/:id/estimates/:estimateId',requireAdmin,true],['/api/portal/websites/:id/estimates/:estimateId',requireAuth,false]] as const){
  app.patch(prefix,guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const old=await db.queryFirst<any>('SELECT * FROM website_estimates WHERE id=? AND client_id=? AND website_id=?',[c.req.param('estimateId'),owned.site.client_id,owned.site.id]);if(!old)return c.json({error:'Not Found'},404);
   const b=await c.req.json().catch(()=>({})),allowed=['new','reviewing','quoted','accepted','declined','completed','closed'];
   const status=b.status===undefined?old.status:String(b.status);if(!allowed.includes(status))return c.json({error:'Validation Error',message:'Invalid estimate status.'},400);
   const stamp=now();await db.execute('UPDATE website_estimates SET status=?,quoted_amount_label=?,internal_notes=?,updated_at=? WHERE id=?',[status,b.quoted_amount_label===undefined?old.quoted_amount_label:t(b.quoted_amount_label,100),b.internal_notes===undefined?old.internal_notes:t(b.internal_notes,2000),stamp,old.id]);
   return c.json({success:true,estimate:await db.queryFirst('SELECT * FROM website_estimates WHERE id=?',[old.id])});
  });
 }
 // Staff records and weekly availability.
 for(const [prefix,guard,admin] of [['/api/admin/websites/:id/staff',requireAdmin,true],['/api/portal/websites/:id/staff',requireAuth,false]] as const){
  app.post(prefix,guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const b=await c.req.json().catch(()=>({})),name=t(b.name,100);if(!name)return c.json({error:'Validation Error',message:'Staff member name is required.'},400);
   const stamp=now(),staffId=id('staff');await db.execute('INSERT INTO website_staff(id,client_id,website_id,name,role,email,phone,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[staffId,owned.site.client_id,owned.site.id,name,t(b.role,100)||null,t(b.email,180)||null,t(b.phone,50)||null,1,stamp,stamp]);
   return c.json({success:true,staff:await db.queryFirst('SELECT * FROM website_staff WHERE id=?',[staffId])},201);
  });
  app.patch(prefix+'/:staffId',guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const old=await db.queryFirst<any>('SELECT * FROM website_staff WHERE id=? AND client_id=? AND website_id=?',[c.req.param('staffId'),owned.site.client_id,owned.site.id]);if(!old)return c.json({error:'Not Found'},404);
   const b=await c.req.json().catch(()=>({}));await db.execute('UPDATE website_staff SET name=?,role=?,email=?,phone=?,is_active=?,updated_at=? WHERE id=?',[b.name===undefined?old.name:t(b.name,100),b.role===undefined?old.role:t(b.role,100),b.email===undefined?old.email:t(b.email,180),b.phone===undefined?old.phone:t(b.phone,50),b.is_active===undefined?old.is_active:(b.is_active?1:0),now(),old.id]);
   return c.json({success:true,staff:await db.queryFirst('SELECT * FROM website_staff WHERE id=?',[old.id])});
  });
  app.post(prefix+'/:staffId/availability',guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   const staff=await db.queryFirst<any>('SELECT id FROM website_staff WHERE id=? AND client_id=? AND website_id=?',[c.req.param('staffId'),owned.site.client_id,owned.site.id]);if(!staff)return c.json({error:'Not Found'},404);
   const b=await c.req.json().catch(()=>({}));if(!Number.isInteger(b.weekday)||b.weekday<0||b.weekday>6||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t(b.start_time,5))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t(b.end_time,5))||b.start_time>=b.end_time)return c.json({error:'Validation Error',message:'Provide weekday 0-6 and a valid start/end time.'},400);
   const aid=id('avail');await db.execute('INSERT INTO website_staff_availability(id,client_id,website_id,staff_id,weekday,start_time,end_time,is_available) VALUES(?,?,?,?,?,?,?,?)',[aid,owned.site.client_id,owned.site.id,staff.id,b.weekday,b.start_time,b.end_time,b.is_available===false?0:1]);
   return c.json({success:true,availability:await db.queryFirst('SELECT * FROM website_staff_availability WHERE id=?',[aid])},201);
  });
  app.delete(prefix+'/:staffId/availability/:availabilityId',guard,async c=>{
   const db=getDb(c.env?.DB),owned=await ownedSite(db,c.req.param('id')||'',c.get('user'),admin);if(!owned.site)return c.json(owned.response,owned.status as any);
   await db.execute('DELETE FROM website_staff_availability WHERE id=? AND staff_id=? AND client_id=? AND website_id=?',[c.req.param('availabilityId'),c.req.param('staffId'),owned.site.client_id,owned.site.id]);return c.json({success:true});
  });
 }
}
