import React,{useCallback,useEffect,useRef,useState} from 'react';

type Props={user:any};
type CallRecord={id:string;status:string;created_at:string;expires_at:string;client_id?:string;client_name?:string;client_company?:string;contact_email?:string};
const json=async(response:Response)=>response.json().catch(()=>({}));
export const CallPage:React.FC<Props>=({user})=>{
 const admin=user?.role==='admin';
 const [calls,setCalls]=useState<CallRecord[]>([]),[call,setCall]=useState<CallRecord|null>(null),[status,setStatus]=useState('Ready'),[error,setError]=useState(''),[turnReady,setTurnReady]=useState(false),[connected,setConnected]=useState(false),[bosonStatus,setBosonStatus]=useState('Waiting for customer audio'),[suggestions,setSuggestions]=useState<string[]>([]);
 const pc=useRef<RTCPeerConnection|null>(null),local=useRef<MediaStream|null>(null),remote=useRef<MediaStream|null>(null),audio=useRef<HTMLAudioElement|null>(null);
 const boson=useRef<WebSocket|null>(null),audioContext=useRef<AudioContext|null>(null),processor=useRef<ScriptProcessorNode|null>(null),source=useRef<MediaStreamAudioSourceNode|null>(null);
 const cursor=useRef(0),polling=useRef(false),activeCall=useRef<CallRecord|null>(null),role=useRef(admin?'admin':'client'),pendingIce=useRef<RTCIceCandidateInit[]>([]),offerHandled=useRef(false),bosonText=useRef('');
 const stopMedia=useCallback(()=>{
  setConnected(false);boson.current?.close();boson.current=null;processor.current?.disconnect();processor.current=null;source.current?.disconnect();source.current=null;
  void audioContext.current?.close();audioContext.current=null;
  pc.current?.close();pc.current=null;local.current?.getTracks().forEach(t=>t.stop());local.current=null;remote.current?.getTracks().forEach(t=>t.stop());remote.current=null;
 },[]);
 const loadCalls=useCallback(async()=>{
  if(!admin)return;
  try{const r=await fetch('/api/admin/calls');const d=await json(r);if(r.ok)setCalls(d.calls||[]);}catch{}
 },[admin]);
 const loadClientCall=useCallback(async()=>{
  if(admin)return;
  try{const r=await fetch('/api/portal/calls/current');const d=await json(r);if(r.ok){setCall(d.call||null);activeCall.current=d.call||null;}}catch{}
 },[admin]);
 useEffect(()=>{if(admin){void loadCalls();const t=window.setInterval(()=>void loadCalls(),4000);return()=>window.clearInterval(t);}void loadClientCall();const t=window.setInterval(()=>void loadClientCall(),5000);return()=>window.clearInterval(t);},[admin,loadCalls,loadClientCall]);
 const startBoson=async(stream:MediaStream,id:string)=>{
  if(boson.current||!stream.getAudioTracks().length)return;
  try{
   bosonText.current='';setSuggestions([]);setBosonStatus('Connecting private copilot…');
   const response=await fetch('/api/admin/calls/'+encodeURIComponent(id)+'/boson-secret',{method:'POST'}),data=await json(response);
   if(!response.ok||!data.value)throw new Error(data.message||'Boson credential unavailable');
   const socket=new WebSocket('wss://api.boson.ai/v1/realtime?model=higgs-realtime',['realtime','bai-client-secret.'+data.value]);boson.current=socket;
   socket.onopen=()=>{
    socket.send(JSON.stringify({type:'session.update',session:{type:'realtime',model:'higgs-realtime',output_modalities:['text'],instructions:'You are a real-time private copilot for the agency operator, not the customer. Listen to the live customer conversation and respond quickly with concise, context-specific guidance. Never greet or introduce yourself, never say “How can I assist you today?”, and never produce generic filler. Do not speak to the customer. Give the operator a natural suggested reply or one useful follow-up question based on what the customer actually said. Wait if the customer is still speaking or context is insufficient. Keep responses brief and actionable. Never claim an action was completed and never generate audio.',audio:{input:{format:{type:'audio/pcm',rate:24000},turn_detection:{type:'server_vad',threshold:0.55,prefix_padding_ms:250,silence_duration_ms:400,create_response:true,interrupt_response:true}}}}}));
    const context=new AudioContext();audioContext.current=context;
    const mediaSource=context.createMediaStreamSource(stream),node=context.createScriptProcessor(4096,1,1),silent=context.createGain();silent.gain.value=0;source.current=mediaSource;processor.current=node;
    node.onaudioprocess=event=>{
     if(socket.readyState!==WebSocket.OPEN)return;
     const input=event.inputBuffer.getChannelData(0),ratio=context.sampleRate/24000,outLength=Math.floor(input.length/ratio),pcm=new Int16Array(outLength);
     for(let i=0;i<outLength;i++){const start=Math.floor(i*ratio),end=Math.min(input.length,Math.max(start+1,Math.floor((i+1)*ratio)));let sum=0;for(let j=start;j<end;j++)sum+=input[j];pcm[i]=Math.max(-1,Math.min(1,sum/(end-start)))*32767;}
     const bytes=new Uint8Array(pcm.buffer);let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
     socket.send(JSON.stringify({type:'input_audio_buffer.append',audio:btoa(binary)}));
    };
    mediaSource.connect(node);node.connect(silent);silent.connect(context.destination);setBosonStatus('Listening to customer audio · private');
   };
   socket.onmessage=event=>{let message:any;try{message=JSON.parse(event.data);}catch{return;}\n    if(message.type==='response.created'){bosonText.current='';}\n    else if((message.type==='response.output_text.delta'||message.type==='response.text.delta')&&typeof message.delta==='string'){bosonText.current+=message.delta;const live='Boson: '+bosonText.current;setSuggestions(v=>[...v.filter(item=>!item.startsWith('Boson: ')).slice(-4),live]);}\n    else if((message.type==='response.output_text.done'||message.type==='response.text.done')&&typeof message.text==='string'){bosonText.current=message.text;const finalText='Boson: '+message.text;setSuggestions(v=>[...v.filter(item=>!item.startsWith('Boson: ')).slice(-4),finalText]);}\n    else if(message.type==='conversation.item.input_audio_transcription.completed'&&message.transcript)setSuggestions(v=>[...v.slice(-5),'Customer: '+message.transcript]);\n    else if(message.type==='error')setBosonStatus('Boson error: '+(message.error?.message||'protocol error'));};
   socket.onerror=()=>setBosonStatus('Boson connection error');socket.onclose=()=>setBosonStatus('Copilot disconnected');
  }catch(e:any){setBosonStatus(e.message||'Boson unavailable');}
 };
 const scoped=(path:string)=>path+(path.includes('?')?'&':'?')+'scope='+(admin?'admin':'client');
 const sendSignal=async(id:string,type:string,payload:any)=>{
  const r=await fetch(scoped('/api/calls/'+encodeURIComponent(id)+'/signals'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type,payload})});
  if(!r.ok){const d=await json(r);throw new Error(d.message||'Could not send call signaling message.');}
 };
 const beginMedia=async(target:CallRecord)=>{
  if(pc.current)return;
  const id=target.id;activeCall.current=target;cursor.current=0;pendingIce.current=[];offerHandled.current=false;role.current=admin?'admin':'client';setError('');setStatus('Requesting microphone permission…');
  try{
   const ice=await fetch(scoped('/api/calls/ice-servers'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({call_id:id})}),iceData=await json(ice);
   if(!ice.ok)throw new Error(iceData.message||'Could not load ICE server settings.');
   setTurnReady(Boolean(iceData.turnConfigured));
   const peer=new RTCPeerConnection({iceServers:iceData.iceServers||[]});pc.current=peer;
   local.current=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   local.current.getTracks().forEach(track=>peer.addTrack(track,local.current!));
   peer.ontrack=event=>{remote.current=event.streams[0]||new MediaStream([event.track]);if(audio.current&&remote.current)audio.current.srcObject=remote.current;if(admin&&remote.current)void startBoson(remote.current,id);};
   peer.onicecandidate=event=>{if(event.candidate)void sendSignal(id,'ice',event.candidate.toJSON()).catch(e=>setError(e.message));};
   peer.onconnectionstatechange=()=>{setStatus('Call '+peer.connectionState);if(peer.connectionState==='failed')setError('Connection failed. Check the TURN server configuration and network permissions.');};
   setConnected(true);setStatus('Microphone ready · connecting to agency');
   const processSignals=async()=>{
    if(polling.current)return;polling.current=true;
    try{
     const response=await fetch(scoped('/api/calls/'+encodeURIComponent(id)+'/signals?after='+cursor.current)),data=await json(response);
     if(!response.ok)throw new Error(data.message||'Signaling connection lost.');
     for(const signal of data.signals||[]){
      cursor.current=Math.max(cursor.current,Number(signal.id)||0);
      if(signal.from===role.current)continue;
      if(signal.type==='offer'&&admin&&!offerHandled.current){
       offerHandled.current=true;await peer.setRemoteDescription(signal.payload);
       for(const candidate of pendingIce.current.splice(0))await peer.addIceCandidate(candidate);
       const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await sendSignal(id,'answer',peer.localDescription);
      }else if(signal.type==='answer'&&!admin&&peer.signalingState==='have-local-offer'){
       await peer.setRemoteDescription(signal.payload);for(const candidate of pendingIce.current.splice(0))await peer.addIceCandidate(candidate);
      }else if(signal.type==='ice'&&signal.payload){
       if(peer.remoteDescription)await peer.addIceCandidate(signal.payload);else pendingIce.current.push(signal.payload);
      }
     }
    }catch(e:any){setError(e.message||'Signaling error');}finally{polling.current=false;}
   };
   const poll=async()=>{if(!pc.current||pc.current!==peer)return;await processSignals();if(pc.current===peer)window.setTimeout(poll,350);};void poll();
   if(!admin){const offer=await peer.createOffer();await peer.setLocalDescription(offer);await sendSignal(id,'offer',peer.localDescription);setStatus('Calling agency · waiting for operator');}
  }catch(e:any){stopMedia();setError(e.message||'Unable to start call');setStatus('Could not start');}
 };
 const requestCall=async()=>{
  setError('');const r=await fetch('/api/portal/calls',{method:'POST'}),d=await json(r);
  if(!r.ok){setError(d.message||'Unable to request a call.');return;}
  setCall(d.call);activeCall.current=d.call;setStatus('Waiting for an agency operator');await loadClientCall();
  await beginMedia(d.call);
 };
 const joinCall=async(item:CallRecord)=>{
  setError('');const r=await fetch('/api/admin/calls/'+encodeURIComponent(item.id)+'/join',{method:'POST'}),d=await json(r);
  if(!r.ok){setError(d.message||'Unable to join this call.');return;}
  setCall(item);activeCall.current=item;await beginMedia(item);
 };
 const endCall=async()=>{
  const target=activeCall.current||call;
  if(target)await fetch(scoped('/api/calls/'+encodeURIComponent(target.id)+'/end'),{method:'POST'}).catch(()=>{});
  stopMedia();setCall(null);activeCall.current=null;setSuggestions([]);setStatus('Call ended');setBosonStatus('Stopped');if(admin)void loadCalls();else void loadClientCall();
 };
 useEffect(()=>()=>stopMedia(),[stopMedia]);
 const active=Boolean(pc.current);
 return <section className={admin?'space-y-4':'mb-6 space-y-3'} aria-label="Live calling">
  <div className={admin?'rounded-2xl border border-slate-800 bg-slate-900 p-5 text-white':'rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm'}>
   <div className="flex flex-wrap items-center justify-between gap-3"><div><p className={'text-[10px] font-bold uppercase tracking-widest '+(admin?'text-emerald-300':'text-emerald-700')}>{admin?'Agency calling desk':'Live support'}</p><h2 className="mt-1 text-xl font-bold">{admin?'Incoming client calls':'Call your agency'}</h2><p className={'mt-1 text-xs '+(admin?'text-slate-400':'text-slate-500')}>{admin?'Join a client call from the queue. No separate call links.':'Talk directly with your agency from your existing signed-in portal.'}</p></div>{!admin&&!call&&<button onClick={()=>void requestCall()} className="rounded-lg bg-emerald-700 px-5 py-3 text-sm font-semibold text-white">Call agency</button>}</div>
   {!admin&&call&&<div className="mt-4 rounded-xl bg-slate-50 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold">Call {call.status==='invited'?'requested':'in progress'}</p><p className="mt-1 text-xs text-slate-500">{status}</p></div><span className="text-xs text-slate-500">{turnReady?'TURN relay configured':'Direct ICE / TURN pending configuration'}</span></div>{error&&<p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}<div className="mt-3 flex flex-wrap gap-2">{!connected&&<button onClick={()=>void beginMedia(call)} className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">Join / resume audio</button>}<button onClick={()=>void endCall()} className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white">End call</button></div></div>}
   {admin&&<div className="mt-4 space-y-3">{calls.length===0?<p className="rounded-xl bg-slate-800 p-4 text-sm text-slate-400">No active call requests.</p>:calls.map(item=><article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-800 p-4"><div><p className="text-sm font-semibold">{item.client_company||item.client_name||'Client'}</p><p className="mt-1 text-xs text-slate-400">{item.contact_email} · {item.status} · {new Date(item.created_at).toLocaleString()}</p></div><button onClick={()=>void joinCall(item)} disabled={Boolean(call)} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">{item.status==='active'?'Join call':'Accept & join'}</button></article>)}</div>}
   <audio ref={audio} autoPlay playsInline/>
   {admin&&call&&<div className="mt-4 rounded-xl border border-violet-800 bg-violet-950/40 p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-violet-300">Private · agency operator only</p><h3 className="mt-1 text-sm font-semibold">Boson copilot · {bosonStatus}</h3><div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{suggestions.map((item,i)=><p key={i} className="rounded-lg bg-violet-900/40 p-3 text-sm text-violet-100">{item}</p>)}</div><p className="mt-2 text-[10px] text-slate-400">Only the agency operator can see these suggestions. They are never sent to the client.</p></div>}
   {admin&&call&&<div className="mt-3 flex items-center justify-between gap-3"><p className="text-xs text-slate-400">{status} · {turnReady?'ExpressTURN configured':'TURN credentials not configured yet'}</p><button onClick={()=>void endCall()} className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white">End call</button></div>}
   {admin&&error&&<p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </div>
 </section>;
};
