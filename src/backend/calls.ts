import type { Hono } from 'hono';
import type { Env } from './middleware/authMiddleware';
import { getDb } from './db';
import { requireAuth, requireAdmin } from './middleware/authMiddleware';
import { generateToken, hashToken, logAuditEvent } from './auth';

type CallSocket = WebSocket & { serializeAttachment(value: unknown): void; deserializeAttachment(): unknown };
type CallDurableObjectState = { acceptWebSocket(socket: CallSocket): void; getWebSockets(): CallSocket[] };
declare const WebSocketPair: { new(): [WebSocket, CallSocket] };
const encoder = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const fromB64url = (value: string) => Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=')), c => c.charCodeAt(0));
async function sign(payload: Record<string, unknown>, secret: string) {
  const body=b64url(encoder.encode(JSON.stringify(payload)));
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(body)));
  return body+'.'+b64url(sig);
}
async function verify(ticket:string,secret:string) {
  const [body,sig]=ticket.split('.');
  if(!body||!sig)return null;
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const ok=await crypto.subtle.verify('HMAC',key,fromB64url(sig),encoder.encode(body));
  if(!ok)return null;
  try { const p=JSON.parse(new TextDecoder().decode(fromB64url(body))); return p.exp>Date.now()?p:null; } catch { return null; }
}

export function registerCallRoutes(app: Hono<Env>) {
  app.post('/api/admin/calls', requireAdmin, async c => {
    const body=await c.req.json().catch(()=>({}));
    const clientId=String(body.client_id||'');
    const db=getDb(c.env?.DB);
    const client=await db.queryFirst<any>("SELECT id,company,name,status FROM clients WHERE id=? AND status='active'",[clientId]);
    if(!client)return c.json({error:'Not Found',message:'Choose an active client.'},404);
    const now=new Date(),id='call-'+crypto.randomUUID(),invite=generateToken(),expires=new Date(now.getTime()+24*60*60*1000).toISOString();
    await db.execute("INSERT INTO call_sessions(id,client_id,created_by,status,invite_token_hash,created_at,expires_at) VALUES(?,?,?,'invited',?,?,?)",[id,clientId,c.get('user').id,hashToken(invite),now.toISOString(),expires]);
    await logAuditEvent(db,c.get('user').id,clientId,'CALL_INVITED','CALL',id,{expires_at:expires},c.req.header('cf-connecting-ip')||null);
    const origin=new URL(c.req.url).origin;
    return c.json({success:true,call:{id,client},invite_url:origin+'/calls?call='+encodeURIComponent(id)+'&invite='+encodeURIComponent(invite),expires_at:expires},201);
  });

  app.post('/api/calls/:id/join', requireAuth, async c => {
    const user=c.get('user');
    if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden'},403);
    const body=await c.req.json().catch(()=>({}));
    const db=getDb(c.env?.DB),id=c.req.param('id');
    const call=await db.queryFirst<any>("SELECT * FROM call_sessions WHERE id=? AND client_id=? AND status IN ('invited','active') AND expires_at>?",[id,user.client_id,new Date().toISOString()]);
    if(!call||hashToken(String(body.invite||''))!==call.invite_token_hash)return c.json({error:'Invalid invitation',message:'This call invitation is invalid or expired.'},404);
    const secret=c.env?.CALL_SIGNING_SECRET;
    if(!secret)return c.json({error:'Not configured',message:'Call signaling is not configured yet.'},503);
    const ticket=await sign({room:id,role:'client',client_id:user.client_id,exp:Date.now()+5*60*1000},secret);
    await db.execute("UPDATE call_sessions SET status='active',started_at=COALESCE(started_at,?) WHERE id=?",[new Date().toISOString(),id]);
    return c.json({success:true,ticket,role:'client',call_id:id});
  });

  app.post('/api/admin/calls/:id/operator-ticket', requireAdmin, async c => {
    const db=getDb(c.env?.DB),id=c.req.param('id'),user=c.get('user');
    const call=await db.queryFirst<any>("SELECT * FROM call_sessions WHERE id=? AND created_by=? AND status IN ('invited','active') AND expires_at>?",[id,user.id,new Date().toISOString()]);
    if(!call)return c.json({error:'Not Found',message:'Call not found or no longer active.'},404);
    const secret=c.env?.CALL_SIGNING_SECRET;
    if(!secret)return c.json({error:'Not configured',message:'Call signaling is not configured yet.'},503);
    return c.json({success:true,ticket:await sign({room:id,role:'operator',client_id:call.client_id,exp:Date.now()+5*60*1000},secret),role:'operator',call_id:id});
  });

  app.get('/api/calls/:id/signal', requireAuth, async c => {
    const ns=c.env?.CALL_ROOMS;
    if(!ns)return c.json({error:'Not configured',message:'Call signaling Durable Object is not configured.'},503);
    const ticket=c.req.query('ticket')||'';
    const payload=c.env?.CALL_SIGNING_SECRET?await verify(ticket,c.env.CALL_SIGNING_SECRET):null;
    if(!payload||payload.room!==c.req.param('id'))return c.json({error:'Unauthorized'},401);
    const user=c.get('user');
    if(payload.role==='client'&&(user.role!=='client'||user.client_id!==payload.client_id))return c.json({error:'Forbidden'},403);
    if(payload.role==='operator'&&user.role!=='admin')return c.json({error:'Forbidden'},403);
    const db=getDb(c.env?.DB);
    const call=await db.queryFirst<any>("SELECT id FROM call_sessions WHERE id=? AND status IN ('invited','active') AND expires_at>?",[payload.room,new Date().toISOString()]);
    if(!call)return c.json({error:'Call ended'},410);
    const id=ns.idFromName(payload.room),stub=ns.get(id);
    const target=new URL(c.req.url);target.pathname='/connect';target.searchParams.set('ticket',ticket);
    return stub.fetch(new Request(target.toString(),c.req.raw));
  });

  app.post('/api/calls/:id/end', requireAuth, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),id=c.req.param('id');
    const call=await db.queryFirst<any>('SELECT * FROM call_sessions WHERE id=?',[id]);
    if(!call||(user.role==='client'&&call.client_id!==user.client_id)||(user.role==='admin'&&call.created_by!==user.id))return c.json({error:'Not Found'},404);
    await db.execute("UPDATE call_sessions SET status='ended',ended_at=? WHERE id=? AND status!='ended'",[new Date().toISOString(),id]);
    return c.json({success:true});
  });

  // TURN credentials are short-lived and minted only for authenticated call participants.
  app.post('/api/calls/turn-credentials', requireAuth, async c => {
    const body=await c.req.json().catch(()=>({}));
    const id=String(body.call_id||''),db=getDb(c.env?.DB),user=c.get('user');
    const call=await db.queryFirst<any>('SELECT * FROM call_sessions WHERE id=? AND status IN (\'invited\',\'active\') AND expires_at>?',[id,new Date().toISOString()]);
    if(!call||(user.role==='client'&&call.client_id!==user.client_id)||(user.role==='admin'&&call.created_by!==user.id))return c.json({error:'Not Found'},404);
    const keyId=c.env?.CF_TURN_KEY_ID,token=c.env?.CF_TURN_API_TOKEN;
    if(!keyId||!token)return c.json({error:'TURN not configured',message:'Managed TURN credentials are not configured. Direct ICE may still connect, but relay fallback is unavailable.'},503);
    const response=await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/'+encodeURIComponent(keyId)+'/credentials/generate-ice-servers',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({ttl:3600,customIdentifier:id+':'+(user.role==='admin'?'operator':'client')})});
    const result:any=await response.json().catch(()=>({}));
    if(!response.ok||!Array.isArray(result.iceServers))return c.json({error:'TURN unavailable',message:'Could not issue temporary TURN credentials.'},502);
    return c.json({iceServers:result.iceServers});
  });

  // Mint an ephemeral Boson secret for the agency operator only. Customer sessions cannot call this route.
  app.post('/api/admin/calls/:id/boson-secret', requireAdmin, async c => {
    const user=c.get('user'),db=getDb(c.env?.DB),id=c.req.param('id');
    const call=await db.queryFirst<any>("SELECT id,client_id FROM call_sessions WHERE id=? AND created_by=? AND status IN ('invited','active') AND expires_at>?",[id,user.id,new Date().toISOString()]);
    if(!call)return c.json({error:'Not Found'},404);
    const apiKey=c.env?.BOSON_API_KEY;
    if(!apiKey)return c.json({error:'Boson not configured',message:'Add BOSON_API_KEY as a Worker secret to enable the private copilot.'},503);
    const upstream=await fetch('https://api.boson.ai/v1/realtime/client_secrets',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({expires_after:{seconds:600},session:{type:'realtime',model:'higgs-realtime',output_modalities:['text'],instructions:'You are a private live-call copilot for the agency operator. Listen to the customer conversation and provide concise suggested replies, clarifying questions, objections, and next steps. Never address the customer, never claim to have sent a message, and do not generate audio.'}})});
    const payload:any=await upstream.json().catch(()=>({}));
    const value=payload.value||payload.client_secret?.value;
    if(!upstream.ok||!value)return c.json({error:'Boson unavailable',message:'Boson could not issue an ephemeral copilot credential.'},502);
    await logAuditEvent(db,user.id,call.client_id,'BOSON_COPILOT_SESSION_CREATED','CALL',id,{expires_after_seconds:300},c.req.header('cf-connecting-ip')||null);
    return c.json({value,expires_at:payload.expires_at||payload.client_secret?.expires_at||null});
  });
}

export class CallSignalingRoom {
  state: CallDurableObjectState;
  env: { CALL_SIGNING_SECRET?: string };
  constructor(state: CallDurableObjectState, env: { CALL_SIGNING_SECRET?: string }) { this.state=state; this.env=env; }
  async fetch(request: Request): Promise<Response> {
    const url=new URL(request.url);
    if(url.pathname!=='/connect'||request.headers.get('Upgrade')!=='websocket')return new Response('Expected WebSocket',{status:426});
    const ticket=url.searchParams.get('ticket')||'';
    const secret=this.env.CALL_SIGNING_SECRET;
    if(!secret)return new Response('Not configured',{status:503});
    const payload=await verify(ticket,secret);
    if(!payload||!payload.room)return new Response('Unauthorized',{status:401});
    const pair=new WebSocketPair(),client=pair[0],server=pair[1];
    const peers=this.state.getWebSockets();
    if(peers.some(peer=>(peer.deserializeAttachment() as any)?.role===payload.role)) return new Response('This participant is already connected',{status:409});
    this.state.acceptWebSocket(server);
    server.serializeAttachment({role:payload.role,room:payload.room,client_id:payload.client_id});
    server.send(JSON.stringify({type:'ready',role:payload.role}));
    return new Response(null,{status:101,webSocket:client} as any);
  }
  async webSocketMessage(socket:WebSocket,message:string|ArrayBuffer):Promise<void>{
    let data:any;try{data=JSON.parse(typeof message==='string'?message:new TextDecoder().decode(message));}catch{return;}
    const attachment=(socket as CallSocket).deserializeAttachment() as any;
    if(!attachment||!['offer','answer','ice','hangup','quality'].includes(data.type))return;
    const outbound=JSON.stringify({type:data.type,payload:data.payload,from:attachment.role,at:Date.now()});
    for(const peer of this.state.getWebSockets()){
      if(peer===socket)continue;
      try{peer.send(outbound);}catch{}
    }
  }
  async webSocketClose(socket:WebSocket):Promise<void>{try{socket.close(1000,'closed');}catch{}}
  async webSocketError(socket:WebSocket):Promise<void>{try{socket.close(1011,'error');}catch{}}
}
