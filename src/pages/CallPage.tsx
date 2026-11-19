import React,{useEffect,useRef,useState} from 'react';
type Props={user:any};
export const CallPage:React.FC<Props>=({user})=>{
 const [clients,setClients]=useState<any[]>([]),[clientId,setClientId]=useState(''),[invite,setInvite]=useState(''),[callId,setCallId]=useState(''),[status,setStatus]=useState('Ready'),[error,setError]=useState(''),[suggestions,setSuggestions]=useState<string[]>([]),[bosonStatus,setBosonStatus]=useState('Waiting for call');
 const pc=useRef<RTCPeerConnection|null>(null),ws=useRef<WebSocket|null>(null),local=useRef<MediaStream|null>(null),remote=useRef<MediaStream|null>(null),audio=useRef<HTMLAudioElement|null>(null),boson=useRef<WebSocket|null>(null),audioContext=useRef<AudioContext|null>(null),processor=useRef<ScriptProcessorNode|null>(null);
 const params=new URLSearchParams(window.location.search),incomingId=params.get('call')||'',incomingInvite=params.get('invite')||'';
 useEffect(()=>{if(user?.role==='admin')fetch('/api/admin/clients').then(r=>r.json()).then(d=>setClients(d.clients||[])).catch(()=>{});},[user]);
 const create=async()=>{setError('');const r=await fetch('/api/admin/calls',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({client_id:clientId})});const d=await r.json();if(!r.ok){setError(d.message||'Could not create call');return;}setCallId(d.call.id);setInvite(d.invite_url);};
 const connect=async()=>{
  const id=user.role==='client'?incomingId:callId;if(!id)return;
  setError('');setStatus('Preparing secure call…');
  try{
   const joinUrl=user.role==='client'?'/api/calls/'+id+'/join':'/api/admin/calls/'+id+'/operator-ticket?scope=admin';
   const ticketResponse=await fetch(joinUrl,{method:'POST',headers:{'content-type':'application/json'},body:user.role==='client'?JSON.stringify({invite:incomingInvite}):'{}'});
   const td=await ticketResponse.json();if(!ticketResponse.ok)throw new Error(td.message||'Could not authorize call');
   const turn=await fetch('/api/calls/turn-credentials?scope='+(user.role==='admin'?'admin':'client'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({call_id:id})});
   let iceServers:any[]=[{urls:'stun:stun.cloudflare.com:3478'}];if(turn.ok){const t=await turn.json();iceServers=t.iceServers||iceServers;}
   const peer=new RTCPeerConnection({iceServers});pc.current=peer;
   local.current=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   local.current.getTracks().forEach(track=>peer.addTrack(track,local.current!));
   peer.ontrack=event=>{remote.current=event.streams[0]||new MediaStream([event.track]);if(audio.current&&remote.current)audio.current.srcObject=remote.current;if(user.role==='admin')void startBoson(remote.current,id);};
   peer.onconnectionstatechange=()=>setStatus('WebRTC: '+peer.connectionState);
   const signalUrl='/api/calls/'+id+'/signal?scope='+(user.role==='admin'?'admin':'client')+'&ticket='+encodeURIComponent(td.ticket);
   const signalResponse=await fetch(signalUrl);if(!signalResponse.ok)throw new Error('Signaling authorization failed.');
   const socket=new WebSocket(signalUrl.replace(/^http/,'ws'));ws.current=socket;
   await new Promise<void>((resolve,reject)=>{socket.onopen=()=>resolve();socket.onerror=()=>reject(new Error('Could not connect to call signaling'));});
   socket.onmessage=async event=>{const m=JSON.parse(event.data);if(m.type==='offer'&&m.from!==(user.role==='admin'?'operator':'client')){await peer.setRemoteDescription(m.payload);const answer=await peer.createAnswer();await peer.setLocalDescription(answer);socket.send(JSON.stringify({type:'answer',payload:peer.localDescription}));}else if(m.type==='answer'&&m.from!==(user.role==='admin'?'operator':'client'))await peer.setRemoteDescription(m.payload);else if(m.type==='ice'&&m.from!==(user.role==='admin'?'operator':'client')&&m.payload)await peer.addIceCandidate(m.payload);};
   peer.onicecandidate=e=>{if(e.candidate&&socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'ice',payload:e.candidate}));};
   if(user.role==='admin'){const offer=await peer.createOffer();await peer.setLocalDescription(offer);socket.send(JSON.stringify({type:'offer',payload:peer.localDescription}));}
  }catch(e:any){setError(e.message||'Call connection failed');setStatus('Connection failed');}
 };
 const startBoson=async(stream:MediaStream,id:string)=>{
  if(boson.current||!stream.getAudioTracks().length)return;
  try{
   setBosonStatus('Authorizing private copilot…');
   const response=await fetch('/api/admin/calls/'+id+'/boson-secret?scope=admin',{method:'POST'});
   const data=await response.json();if(!response.ok||!data.value)throw new Error(data.message||'Boson credential unavailable');
   const socket=new WebSocket('wss://api.boson.ai/v1/realtime?model=higgs-realtime',['realtime','bai-client-secret.'+data.value]);boson.current=socket;
   socket.onopen=()=>{
    socket.send(JSON.stringify({type:'session.update',session:{type:'realtime',model:'higgs-realtime',output_modalities:['text'],instructions:'You are a private copilot for the agency operator. Listen to the customer and produce concise suggested replies, clarifying questions, objections and next steps. Never speak to the customer.',audio:{input:{format:{type:'audio/pcm',rate:24000},turn_detection:{type:'server_vad',silence_duration_ms:650}}}}}));
    const context=new AudioContext();audioContext.current=context;
    const source=context.createMediaStreamSource(stream),node=context.createScriptProcessor(4096,1,1),silent=context.createGain();silent.gain.value=0;processor.current=node;
    node.onaudioprocess=event=>{
     if(socket.readyState!==WebSocket.OPEN)return;
     const input=event.inputBuffer.getChannelData(0),ratio=context.sampleRate/24000,outLength=Math.floor(input.length/ratio),pcm=new Int16Array(outLength);
     for(let i=0;i<outLength;i++){const start=Math.floor(i*ratio),end=Math.min(input.length,Math.max(start+1,Math.floor((i+1)*ratio)));let sum=0;for(let j=start;j<end;j++)sum+=input[j];const sample=sum/(end-start);pcm[i]=Math.max(-1,Math.min(1,sample))*32767;}
     const bytes=new Uint8Array(pcm.buffer);let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
     socket.send(JSON.stringify({type:'input_audio_buffer.append',audio:btoa(binary)}));
    };
    source.connect(node);node.connect(silent);silent.connect(context.destination);setBosonStatus('Listening to customer audio · private');
   };
   socket.onmessage=event=>{let message:any;try{message=JSON.parse(event.data);}catch{return;}if(message.type==='response.output_text.delta'&&message.delta){setSuggestions(v=>[...v.slice(-3),message.delta]);}else if(message.type==='conversation.item.input_audio_transcription.completed'&&message.transcript){setSuggestions(v=>[...v.slice(-3),'Customer: '+message.transcript]);}else if(message.type==='error'){setBosonStatus('Copilot error: '+(message.error?.message||'protocol error'));}};
   socket.onerror=()=>setBosonStatus('Boson connection error');socket.onclose=()=>setBosonStatus('Copilot disconnected');
  }catch(e:any){setBosonStatus(e.message||'Copilot unavailable');}
 };
 const end=()=>{const id=user.role==='client'?incomingId:callId;if(id)void fetch('/api/calls/'+id+'/end?scope='+(user.role==='admin'?'admin':'client'),{method:'POST'}).catch(()=>{});boson.current?.close();boson.current=null;processor.current?.disconnect();processor.current=null;void audioContext.current?.close();audioContext.current=null;ws.current?.close();pc.current?.close();local.current?.getTracks().forEach(t=>t.stop());remote.current?.getTracks().forEach(t=>t.stop());setStatus('Call ended');setBosonStatus('Stopped');};
 useEffect(()=>()=>end(),[]);
 return <main className="min-h-screen bg-slate-950 text-white p-4 md:p-8"><div className="max-w-4xl mx-auto space-y-6"><header><p className="text-xs uppercase tracking-widest text-emerald-400">Novel · Custom WebRTC</p><h1 className="text-3xl font-bold mt-2">Private customer call</h1><p className="text-slate-400 mt-1">One-to-one encrypted browser audio. No LiveKit.</p></header>
 {user.role==='admin'&&<section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-3"><h2 className="font-semibold">Start a customer call</h2><select className="w-full rounded-lg bg-slate-800 p-3" value={clientId} onChange={e=>setClientId(e.target.value)}><option value="">Choose client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.company||c.name} · {c.contact_email}</option>)}</select><button onClick={create} disabled={!clientId} className="rounded-lg bg-emerald-600 px-4 py-3 font-semibold disabled:opacity-40">Create call invitation</button>{invite&&<div className="break-all rounded bg-slate-800 p-3 text-sm"><p>Send this private link to the selected client:</p><a className="text-emerald-300 underline" href={invite}>{invite}</a><button className="ml-3 underline" onClick={()=>navigator.clipboard.writeText(invite)}>Copy</button><p className="mt-2 text-xs text-slate-400">Invitation expires in 24 hours.</p><button onClick={()=>void connect()} className="mt-3 block rounded bg-indigo-600 px-4 py-2">Join as operator</button></div>}</section>}
 {user.role==='client'&&<section className="rounded-2xl border border-slate-800 bg-slate-900 p-5"><p className="text-slate-300">You have been invited to a private call with the agency.</p><button onClick={()=>void connect()} className="mt-4 rounded-lg bg-emerald-600 px-5 py-3 font-semibold">Join call</button></section>}
 <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Call status</h2><span className="text-sm text-emerald-300">{status}</span></div><audio ref={audio} autoPlay playsInline/><button onClick={end} className="rounded-lg bg-red-700 px-5 py-3">End call</button>{error&&<p className="text-red-300 text-sm">{error}</p>}</section>
 {user.role==='admin'&&<section className="rounded-2xl border border-violet-900 bg-violet-950/40 p-5"><p className="text-xs uppercase tracking-wider text-violet-300">Private · Operator only</p><h2 className="font-semibold mt-1">Boson copilot · {bosonStatus}</h2>{suggestions.map((s,i)=><p key={i} className="mt-3 text-sm text-violet-100">{s}</p>)}<p className="mt-3 text-xs text-slate-400">Customer-facing audio remains separate from the private copilot connection.</p></section>}
 </div></main>;
};
