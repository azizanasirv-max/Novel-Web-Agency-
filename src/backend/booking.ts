import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent, hashToken } from './auth';
import { notifyWebsiteOwner, notifyWebsiteOwnerSms } from './notifications';
import { executeConfiguredIntegrationAction } from './integrations';
import crypto from 'node:crypto';

const text = (v:any,max:number) => typeof v === 'string' ? v.trim().slice(0,max) : '';
function localDateTimeToIso(date:string,time:string,timeZone:string):string|null{try{const target=Date.parse(date+'T'+time+':00.000Z');if(!Number.isFinite(target))return null;let candidate=target;for(let i=0;i<2;i++){const parts=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(candidate));const get=(k:string)=>Number(parts.find(p=>p.type===k)?.value||0);const wall=Date.UTC(get('year'),get('month')-1,get('day'),get('hour'),get('minute'),get('second'));candidate=target-(wall-candidate);}return new Date(candidate).toISOString();}catch{return null;}}
async function validPreviewSubmission(db:any,websiteId:string,body:any):Promise<boolean>{
 const buildId=typeof body?.preview_build_id==='string'?body.preview_build_id.slice(0,120):'';
 const key=typeof body?.preview_key==='string'?body.preview_key.slice(0,128):'';
 if(!buildId||!key)return false;
 const build=await db.queryFirst<any>("SELECT preview_token_hash FROM website_builds WHERE id=? AND website_id=? AND status NOT IN ('failed','superseded') AND preview_expires_at>?",[buildId,websiteId,new Date().toISOString()]);
 if(!build?.preview_token_hash)return false;
 return hashToken(key)===build.preview_token_hash;
}

export function registerBookingRoutes(app:Hono<Env>) {
  // Native booking is the default. External integrations are opt-in and never required.
  app.post('/api/public/websites/:id/bookings', async c => {
    const db=getDb(c.env?.DB);
    const website=await db.queryFirst<any>("SELECT id,client_id,status,config_json FROM websites WHERE id=?",[c.req.param('id')]);
    if(!website)return c.json({error:'Not Found',message:'Website not found.'},404);
    const body=await c.req.json().catch(()=>({}));
    if(website.status!=='active'&&!(await validPreviewSubmission(db,website.id,body)))return c.json({error:'Not Found',message:'Website not found.'},404);
    if(text(body.website_url,200))return c.json({success:true});
    const name=text(body.name,100), phone=text(body.phone,50), email=text(body.email,180).toLowerCase();
    const service=text(body.service,120), date=text(body.date,10), time=text(body.time,5), notes=text(body.notes,1200), staffId=text(body.staff_id,100);
    if(name.length<2||phone.length<5||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||(email&&!/^\S+@\S+\.\S+$/.test(email)))return c.json({error:'Validation Error',message:'Enter your name, phone, a valid date and a time.'},400);
    const chosenDate=new Date(date+'T00:00:00Z');
    if(Number.isNaN(chosenDate.getTime())||chosenDate.toISOString().slice(0,10)!==date)return c.json({error:'Validation Error',message:'Choose a valid booking date.'},400);
    if(staffId){
      const staff=await db.queryFirst<any>('SELECT id FROM website_staff WHERE id=? AND client_id=? AND website_id=? AND is_active=1',[staffId,website.client_id,website.id]);
      if(!staff)return c.json({error:'Invalid Staff Member',message:'Choose an active staff member for this website.'},400);
      const available=await db.queryFirst<any>('SELECT id FROM website_staff_availability WHERE staff_id=? AND weekday=? AND is_available=1 AND start_time<=? AND end_time>?',[staffId,chosenDate.getUTCDay(),time,time]);
      if(!available)return c.json({error:'Staff Unavailable',message:'That staff member is not available at the requested time.'},409);
      const conflict=await db.queryFirst<any>("SELECT id FROM website_bookings WHERE website_id=? AND staff_id=? AND requested_date=? AND requested_time=? AND status IN ('new','confirmed')",[website.id,staffId,date,time]);
      if(conflict)return c.json({error:'Slot Unavailable',message:'That staff member already has a booking at this time.'},409);
    }
    const integration=await db.queryFirst<any>("SELECT * FROM website_integrations WHERE website_id=? AND feature='booking' LIMIT 1",[website.id]);
    if(integration?.mode==='external'&&integration.status!=='connected')return c.json({error:'Booking Provider Unavailable',message:'The selected external booking provider is not connected. Contact the business or try again later.'},503);
    const ip=c.req.header('cf-connecting-ip')||'unknown';
    const { checkRateLimit }=await import('./rateLimiter');
    const limit=await checkRateLimit(db,'public_booking',crypto.createHash('sha256').update(ip+':'+website.id).digest('hex').slice(0,48),5,60*60*1000,{secret:c.env?.RATE_LIMIT_SECRET,isProduction:c.env?.ENVIRONMENT==='production'});
    if(!limit.allowed)return c.json({error:'Too Many Requests',message:'Please wait before submitting another booking request.'},429);
    const customerStamp=new Date().toISOString();
    const knownCustomer=await db.queryFirst<any>('SELECT id FROM website_customers WHERE website_id=? AND phone=?',[website.id,phone]);
    if(knownCustomer)await db.execute('UPDATE website_customers SET name=?,email=?,last_seen_at=? WHERE id=?',[name,email||null,customerStamp,knownCustomer.id]);
    else await db.execute('INSERT INTO website_customers(id,client_id,website_id,name,email,phone,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)',['cust-'+crypto.randomUUID(),website.client_id,website.id,name,email||null,phone,customerStamp,customerStamp]);
    if(integration?.mode==='external'){
      let settings:any={};try{settings=JSON.parse(integration.settings_json||'{}')}catch{}
      const timeZone=text(settings.time_zone||'UTC',80),start=localDateTimeToIso(date,time,timeZone);if(!start)return c.json({error:'Invalid Time Zone',message:'The configured booking time zone is invalid.'},400);
      const action=text(settings.action_name||'create_booking',80);
      const result=await executeConfiguredIntegrationAction(db,c.env,website.id,'booking',action,{customer:{name,email:email||null,phone},service:service||null,requested_start:start,requested_date:date,requested_time:time,time_zone:timeZone,staff_id:staffId||null,notes});
      if(!result.ok)return c.json({error:'External Booking Failed',message:result.message||'The booking provider rejected this request.'},502);
      const id='book-'+crypto.randomUUID(),now=new Date().toISOString();
      await db.execute("INSERT INTO website_bookings(id,client_id,website_id,customer_name,customer_email,customer_phone,service,requested_date,requested_time,notes,status,source,created_at,updated_at,staff_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,'external:provider',?,?,?)",[id,website.client_id,website.id,name,email||null,phone,service||null,date,time,notes,'new',now,now,staffId||null]);
      await notifyWebsiteOwner(db,c.env,website.client_id,website.id,'New external booking request',name+' booked '+(service||'an appointment')+' on '+date+' at '+time+'. Phone: '+phone+'. Email: '+email+'.');
      await notifyWebsiteOwnerSms(db,c.env,website.client_id,website.id,'New booking from '+name+' for '+date+' at '+time+'. Call '+phone+'.');
      return c.json({success:true,message:'Your booking has been sent to the external booking provider.',booking_id:id,provider_booking_id:result.data?.booking_id||result.data?.id||null},201);
    }
    const existing=await db.queryFirst<any>("SELECT id FROM website_bookings WHERE website_id=? AND requested_date=? AND requested_time=? AND status IN ('new','confirmed')",[website.id,date,time]);
    if(existing)return c.json({error:'Slot Unavailable',message:'That requested time is already reserved. Please choose another time.'},409);
    const id='book-'+crypto.randomUUID(),now=new Date().toISOString();
    try{await db.execute('INSERT INTO website_bookings (id,client_id,website_id,customer_name,customer_email,customer_phone,service,requested_date,requested_time,notes,status,source,created_at,updated_at,staff_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,\'native\',?,?,?)',[id,website.client_id,website.id,name,email||null,phone,service||null,date,time,notes,'new',now,now,staffId||null]);}catch(error){return c.json({error:'Slot Unavailable',message:'That requested time has just been reserved. Please choose another time.'},409);}
    await notifyWebsiteOwner(db,c.env,website.client_id,website.id,'New website booking request',name+' requested '+(service||'an appointment')+' on '+date+' at '+time+'. Phone: '+phone+'. Email: '+(email||'not provided')+'. Details: '+notes);
    await notifyWebsiteOwnerSms(db,c.env,website.client_id,website.id,'New booking request from '+name+' for '+date+' at '+time+'. Call '+phone+'.');
    return c.json({success:true,message:'Your booking request has been received. The business will confirm your appointment.',booking_id:id},201);
  });

  app.get('/api/portal/websites/:id/bookings',requireAuth,async c=>{
    const user=c.get('user'),db=getDb(c.env?.DB);
    const site=await db.queryFirst<any>('SELECT id,client_id FROM websites WHERE id=?',[c.req.param('id')]);
    if(!site)return c.json({error:'Not Found'},404);
    if(user.role==='client'&&site.client_id!==user.client_id)return c.json({error:'Forbidden'},403);
    const bookings=await db.query<any>('SELECT id,customer_name,customer_email,customer_phone,service,requested_date AS booking_date,requested_time AS booking_time,notes,status,created_at FROM website_bookings WHERE website_id=? AND client_id=? ORDER BY booking_date DESC,booking_time DESC LIMIT 200',[site.id,site.client_id]);
    return c.json({bookings});
  });

  app.patch('/api/portal/bookings/:id',requireAuth,async c=>{
    const user=c.get('user'),db=getDb(c.env?.DB),id=c.req.param('id');
    const booking=await db.queryFirst<any>('SELECT * FROM website_bookings WHERE id=?',[id]);
    if(!booking)return c.json({error:'Not Found'},404);
    if(user.role==='client'&&booking.client_id!==user.client_id)return c.json({error:'Forbidden'},403);
    const body=await c.req.json().catch(()=>({}));
    const status=text(body.status,20);
    if(!['confirmed','completed','cancelled','declined'].includes(status))return c.json({error:'Validation Error',message:'Unsupported booking status.'},400);
    const now=new Date().toISOString();
    await db.execute('UPDATE website_bookings SET status=?,updated_at=? WHERE id=?',[status,now,id]);
    await logAuditEvent(db,user.id,booking.client_id,'WEBSITE_BOOKING_STATUS_UPDATED','WEBSITE_BOOKING',id,{status},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,status});
  });

  app.get('/api/admin/websites/:id/bookings',requireAdmin,async c=>{
    const db=getDb(c.env?.DB),site=await db.queryFirst<any>('SELECT id,client_id FROM websites WHERE id=?',[c.req.param('id')]);
    if(!site)return c.json({error:'Not Found'},404);
    return c.json({bookings:await db.query('SELECT id,customer_name,customer_email,customer_phone,service,requested_date AS booking_date,requested_time AS booking_time,notes,status,created_at FROM website_bookings WHERE website_id=? ORDER BY booking_date DESC,booking_time DESC LIMIT 200',[site.id])});
  });
  app.patch('/api/admin/bookings/:id',requireAdmin,async c=>{
    const db=getDb(c.env?.DB),id=c.req.param('id');
    const booking=await db.queryFirst<any>('SELECT * FROM website_bookings WHERE id=?',[id]);
    if(!booking)return c.json({error:'Not Found'},404);
    const body=await c.req.json().catch(()=>({})),status=text(body.status,20);
    if(!['confirmed','completed','cancelled','declined'].includes(status))return c.json({error:'Validation Error',message:'Unsupported booking status.'},400);
    const now=new Date().toISOString();
    await db.execute('UPDATE website_bookings SET status=?,updated_at=? WHERE id=?',[status,now,id]);
    await logAuditEvent(db,c.get('user').id,booking.client_id,'WEBSITE_BOOKING_STATUS_UPDATED','WEBSITE_BOOKING',id,{status},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,status});
  });

}
