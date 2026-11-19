import type { Hono } from 'hono';
import type { Env } from './middleware/authMiddleware';
import { getDb } from './db';
import { requireAuth, requireAdmin } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';

const SIGNAL_TYPES = new Set(['offer','answer','ice']);
const MAX_SIGNAL_BYTES = 48 * 1024;
const PUBLIC_STUN = 'stun:stun.l.google.com:19302';

function callAccess(call:any,user:any) {
  if (!call || !['invited','active'].includes(call.status) || new Date(call.expires_at).getTime() <= Date.now()) return false;
  return user.role === 'admin' || (user.role === 'client' && user.client_id === call.client_id);
}

export function registerCallRoutes(app: Hono<Env>) {
  // A client requests a call from the already-authenticated portal. No second invite URL or bearer token.
  app.post('/api/portal/calls', requireAuth, async c => {
    const user=c.get('user');
    if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB),now=new Date(),expires=new Date(now.getTime()+2*60*60*1000).toISOString();
    await db.execute("UPDATE call_sessions SET status='expired' WHERE status IN ('invited','active') AND expires_at<=?",[now.toISOString()]);
    await db.execute("DELETE FROM call_signals WHERE call_id IN (SELECT id FROM call_sessions WHERE status IN ('ended','expired') OR expires_at<=?)",[now.toISOString()]);
    const existing=await db.queryFirst<any>("SELECT id,status,created_at,expires_at FROM call_sessions WHERE client_id=? AND status IN ('invited','active') AND expires_at>? ORDER BY created_at DESC LIMIT 1",[user.client_id,now.toISOString()]);
    if(existing)return c.json({success:true,call:existing,existing:true});
    const id='call-'+crypto.randomUUID();
    await db.execute("INSERT INTO call_sessions(id,client_id,created_by,status,invite_token_hash,created_at,expires_at) VALUES(?,?,?,'invited',NULL,?,?)",[id,user.client_id,user.id,now.toISOString(),expires]);
    await logAuditEvent(db,user.id,user.client_id,'CALL_REQUESTED','CALL',id,{},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,call:{id,status:'invited',created_at:now.toISOString(),expires_at:expires}},201);
  });

  app.get('/api/portal/calls/current', requireAuth, async c => {
    const user=c.get('user');
    if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const call=await db.queryFirst<any>("SELECT id,status,created_at,started_at,ended_at,expires_at FROM call_sessions WHERE client_id=? AND status IN ('invited','active') AND expires_at>? ORDER BY created_at DESC LIMIT 1",[user.client_id,new Date().toISOString()]);
    return c.json({call:call||null});
  });

  app.get('/api/admin/calls', requireAdmin, async c => {
    const db=getDb(c.env?.DB);
    const calls=await db.query<any>("SELECT cs.id,cs.client_id,cs.status,cs.created_at,cs.started_at,cs.expires_at,cs.operator_id,cl.name AS client_name,cl.company AS client_company,cl.contact_email FROM call_sessions cs JOIN clients cl ON cl.id=cs.client_id WHERE cs.status IN ('invited','active') AND cs.expires_at>? ORDER BY CASE cs.status WHEN 'invited' THEN 0 ELSE 1 END,cs.created_at DESC LIMIT 30",[new Date().toISOString()]);
    return c.json({calls});
  });

  app.post('/api/admin/calls/:id/join', requireAdmin, async c => {
    const db=getDb(c.env?.DB),id=c.req.param('id'),user=c.get('user');
    const call=await db.queryFirst<any>("SELECT id,client_id,status,expires_at,operator_id FROM call_sessions WHERE id=?",[id]);
    if(!callAccess(call,{role:'admin'})||(call.operator_id&&call.operator_id!==user.id))return c.json({error:'Not Found',message:'This call is no longer available.'},404);
    await db.execute("UPDATE call_sessions SET status='active',started_at=COALESCE(started_at,?),operator_id=? WHERE id=? AND status IN ('invited','active') AND (operator_id IS NULL OR operator_id=?)",[new Date().toISOString(),user.id,id,user.id]);
    const assigned=await db.queryFirst<any>('SELECT operator_id FROM call_sessions WHERE id=?',[id]);
    if(assigned?.operator_id!==user.id)return c.json({error:'Call already accepted',message:'Another agency operator has already joined this call.'},409);
    return c.json({success:true,call:{id:call.id,client_id:call.client_id,status:'active'}});
  });

  app.post('/api/calls/:id/signals', requireAuth, async c => {
    const user=c.get('user'),id=c.req.param('id'),db=getDb(c.env?.DB);
    const call=await db.queryFirst<any>('SELECT id,client_id,created_by,operator_id,status,expires_at FROM call_sessions WHERE id=?',[id]);
    if(!callAccess(call,user))return c.json({error:'Not Found'},404);
    if(user.role==='client'&&user.client_id!==call.client_id)return c.json({error:'Forbidden'},403);
    if(user.role==='admin'&&call.operator_id!==user.id)return c.json({error:'Join this call before signaling.'},403);
    const body=await c.req.json().catch(()=>null);
    if(!body||!SIGNAL_TYPES.has(body.type))return c.json({error:'Invalid signal type'},400);
    const payload=JSON.stringify(body.payload??null);
    if(new TextEncoder().encode(payload).byteLength>MAX_SIGNAL_BYTES)return c.json({error:'Signal payload is too large'},413);
    await db.execute('INSERT INTO call_signals(call_id,sender_role,sender_id,signal_type,payload_json,created_at) VALUES(?,?,?,?,?,?)',[id,user.role,user.id,body.type,payload,new Date().toISOString()]);
    return c.json({success:true});
  });

  app.get('/api/calls/:id/signals', requireAuth, async c => {
    const user=c.get('user'),id=c.req.param('id'),db=getDb(c.env?.DB);
    const call=await db.queryFirst<any>('SELECT id,client_id,operator_id,status,expires_at FROM call_sessions WHERE id=?',[id]);
    if(!callAccess(call,user))return c.json({error:'Not Found'},404);
    if(user.role==='client'&&user.client_id!==call.client_id)return c.json({error:'Forbidden'},403);
    if(user.role==='admin'&&call.operator_id!==user.id)return c.json({error:'Join this call before signaling.'},403);
    const after=Math.max(0,Math.floor(Number(c.req.query('after')||0))||0);
    const rows=await db.query<any>('SELECT id,sender_role,signal_type,payload_json,created_at FROM call_signals WHERE call_id=? AND id>? ORDER BY id ASC LIMIT 100',[id,after]);
    return c.json({signals:rows.map(row=>({id:row.id,from:row.sender_role,type:row.signal_type,payload:JSON.parse(row.payload_json)})),cursor:rows.length?rows[rows.length-1].id:after});
  });

  app.post('/api/calls/:id/end', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),id=c.req.param('id');
    const call=await db.queryFirst<any>('SELECT * FROM call_sessions WHERE id=?',[id]);
    if(!call||(user.role==='client'&&call.client_id!==user.client_id)||(user.role==='admin'&&call.operator_id!==user.id))return c.json({error:'Not Found'},404);
    await db.execute("UPDATE call_sessions SET status='ended',ended_at=? WHERE id=? AND status!='ended'",[new Date().toISOString(),id]);
    await db.execute('DELETE FROM call_signals WHERE call_id=?',[id]);
    await logAuditEvent(db,user.id,call.client_id,'CALL_ENDED','CALL',id,{},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true});
  });

  // ExpressTURN credentials are supplied later as Worker secrets. No Cloudflare TURN API is used.
  app.post('/api/calls/ice-servers', requireAuth, async c => {
    const body=await c.req.json().catch(()=>({})),id=String(body.call_id||''),user=c.get('user'),db=getDb(c.env?.DB);
    const call=await db.queryFirst<any>('SELECT id,client_id,operator_id,status,expires_at FROM call_sessions WHERE id=?',[id]);
    if(!callAccess(call,user)||(user.role==='client'&&call.client_id!==user.client_id)||(user.role==='admin'&&call.operator_id!==user.id))return c.json({error:'Not Found'},404);
    const urls=(c.env?.TURN_SERVER||'').split(',').map((value:string)=>value.trim()).filter((value:string)=>value.startsWith('turn:')||value.startsWith('turns:'));
    const iceServers:any[]=[{urls:PUBLIC_STUN}];
    if(urls.length&&c.env?.TURN_USERNAME&&c.env?.TURN_PASSWORD)iceServers.push({urls,username:c.env.TURN_USERNAME,credential:c.env.TURN_PASSWORD});
    return c.json({iceServers,turnConfigured:iceServers.length>1});
  });

  // Only an authenticated agency operator can mint a short-lived Boson credential.
  app.post('/api/admin/calls/:id/boson-secret', requireAdmin, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),id=c.req.param('id');
    const call=await db.queryFirst<any>("SELECT id,client_id,status,expires_at,operator_id FROM call_sessions WHERE id=? AND status='active' AND operator_id=? AND expires_at>?",[id,user.id,new Date().toISOString()]);
    if(!call)return c.json({error:'Not Found'},404);
    const apiKey=c.env?.BOSON_API_KEY;
    if(!apiKey)return c.json({error:'Boson not configured',message:'BOSON_API_KEY is not available as a Worker secret.'},503);
    const upstream=await fetch('https://api.boson.ai/v1/realtime/client_secrets',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({expires_after:{seconds:600},session:{type:'realtime',model:'higgs-realtime',output_modalities:['text'],instructions:'You are a private live-call copilot for the agency operator. Listen to the customer conversation and provide concise suggested replies, clarifying questions, objections, and next steps. Never address the customer, never claim to have sent a message, and do not generate audio.'}})});
    const payload:any=await upstream.json().catch(()=>({}));
    const value=payload.value||payload.client_secret?.value;
    if(!upstream.ok||!value)return c.json({error:'Boson unavailable',message:'Boson could not issue an ephemeral copilot credential.'},502);
    await logAuditEvent(db,user.id,call.client_id,'BOSON_COPILOT_SESSION_CREATED','CALL',id,{expires_after_seconds:600},c.req.header('cf-connecting-ip')||null);
    return c.json({value,expires_at:payload.expires_at||payload.client_secret?.expires_at||null});
  });
}
