import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import { notifyWebsiteOwner, notifyWebsiteOwnerSms } from './notifications';
import crypto from 'node:crypto';

const text = (v:any,max:number) => typeof v === 'string' ? v.trim().slice(0,max) : '';
export function registerBookingRoutes(app:Hono<Env>) {
  // Native booking is the default. External integrations are opt-in and never required.
  app.post('/api/public/websites/:id/bookings', async c => {
    const db=getDb(c.env?.DB);
    const website=await db.queryFirst<any>("SELECT id,client_id,status FROM websites WHERE id=? AND status='active'",[c.req.param('id')]);
    if(!website)return c.json({error:'Not Found',message:'Website not found.'},404);
    const body=await c.req.json().catch(()=>({}));
    if(text(body.website_url,200))return c.json({success:true});
    const name=text(body.name,100), phone=text(body.phone,50), email=text(body.email,180).toLowerCase();
    const service=text(body.service,120), date=text(body.date,10), time=text(body.time,5), notes=text(body.notes,1200);
    if(name.length<2||phone.length<5||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||(email&&!/^\S+@\S+\.\S+$/.test(email)))return c.json({error:'Validation Error',message:'Enter your name, phone, a valid date and a time.'},400);
    const chosenDate=new Date(date+'T00:00:00Z');
    if(Number.isNaN(chosenDate.getTime())||chosenDate.toISOString().slice(0,10)!==date)return c.json({error:'Validation Error',message:'Choose a valid booking date.'},400);
    const existing=await db.queryFirst<any>("SELECT id FROM website_bookings WHERE website_id=? AND requested_date=? AND requested_time=? AND status IN ('new','confirmed')",[website.id,date,time]);
    if(existing)return c.json({error:'Slot Unavailable',message:'That requested time is already reserved. Please choose another time.'},409);
    const ip=c.req.header('cf-connecting-ip')||'unknown';
    const { checkRateLimit }=await import('./rateLimiter');
    const limit=await checkRateLimit(db,'public_booking',crypto.createHash('sha256').update(ip+':'+website.id).digest('hex').slice(0,48),5,60*60*1000,{secret:c.env?.RATE_LIMIT_SECRET,isProduction:c.env?.ENVIRONMENT==='production'});
    if(!limit.allowed)return c.json({error:'Too Many Requests',message:'Please wait before submitting another booking request.'},429);
    const id='book-'+crypto.randomUUID(),now=new Date().toISOString();
    try{await db.execute('INSERT INTO website_bookings (id,client_id,website_id,customer_name,customer_email,customer_phone,service,requested_date,requested_time,notes,status,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,\'native\',?,?)',[id,website.client_id,website.id,name,email||null,phone,service||null,date,time,notes,'new',now,now]);}catch(error){return c.json({error:'Slot Unavailable',message:'That requested time has just been reserved. Please choose another time.'},409);}
    await notifyWebsiteOwner(db,c.env,website.client_id,website.id,'New website booking request',name+' requested '+(service||'an appointment')+' on '+date+' at '+time+'. Phone: '+phone+'. Email: '+(email||'not provided')+'. Details: '+notes);\n    await notifyWebsiteOwnerSms(db,c.env,website.client_id,website.id,'New booking request from '+name+' for '+date+' at '+time+'. Call '+phone+'.');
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
