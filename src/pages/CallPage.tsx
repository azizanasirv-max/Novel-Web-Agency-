import { BOSON_SYSTEM_PROMPT } from '../shared/bosonSystemPrompt';
import React,{useCallback,useEffect,useRef,useState} from 'react';

type Props={user:any};
type CallRecord={id:string;status:string;created_at:string;expires_at:string;client_id?:string;client_name?:string;client_company?:string;contact_email?:string};
const json=async(response:Response)=>response.json().catch(()=>({}));
export const CallPage:React.FC<Props>=({user})=>{
 const admin=user?.role==='admin';
 const [calls,setCalls]=useState<CallRecord[]>([]),[call,setCall]=useState<CallRecord|null>(null),[status,setStatus]=useState('Ready'),[error,setError]=useState(''),[turnReady,setTurnReady]=useState(false),[connected,setConnected]=useState(false),[bosonStatus,setBosonStatus]=useState('Waiting for customer audio'),[suggestions,setSuggestions]=useState<string[]>([]),[bosonLatency,setBosonLatency]=useState<number|null>(null);
 const pc=useRef<RTCPeerConnection|null>(null),local=useRef<MediaStream|null>(null),remote=useRef<MediaStream|null>(null),audio=useRef<HTMLAudioElement|null>(null);
 const boson=useRef<WebSocket|null>(null),audioContext=useRef<AudioContext|null>(null),processor=useRef<AudioWorkletNode|null>(null),source=useRef<MediaStreamAudioSourceNode|null>(null);
 const cursor=useRef(0),polling=useRef(false),activeCall=useRef<CallRecord|null>(null),role=useRef(admin?'admin':'client'),pendingIce=useRef<RTCIceCandidateInit[]>([]),offerHandled=useRef(false),bosonText=useRef(''),bosonCaptureStarted=useRef(false),speechStartedAt=useRef(0),speechStoppedAt=useRef(0),firstTokenReported=useRef(false),activeBosonResponse=useRef<string|null>(null),bosonTurn=useRef(0),bosonResponseTurn=useRef(0),completedBosonResponses=useRef<Set<string>>(new Set()),lastCustomerTranscript=useRef('');
 const stopMedia=useCallback(()=>{
  setConnected(false);boson.current?.close();boson.current=null;activeBosonResponse.current=null;completedBosonResponses.current.clear();lastCustomerTranscript.current='';if(processor.current){processor.current.port.onmessage=null;processor.current.disconnect();}processor.current=null;source.current?.disconnect();source.current=null;bosonCaptureStarted.current=false;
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
   bosonText.current='';setSuggestions([]);setBosonLatency(null);bosonCaptureStarted.current=false;speechStartedAt.current=0;speechStoppedAt.current=0;firstTokenReported.current=false;setBosonStatus('Connecting private copilot…');
   const response=await fetch('/api/admin/calls/'+encodeURIComponent(id)+'/boson-secret',{method:'POST'}),data=await json(response);
   if(!response.ok||!data.value)throw new Error(data.message||'Boson credential unavailable');
   const socket=new WebSocket('wss://api.boson.ai/v1/realtime?model=higgs-realtime',['realtime','bai-client-secret.'+data.value]);boson.current=socket;
   socket.onopen=()=>{
    socket.send(JSON.stringify({type:'session.update',session:{type:'realtime',model:'higgs-realtime',output_modalities:['text'],instructions:BOSON_SYSTEM_PROMPT,max_output_tokens:120,audio:{input:{format:{type:'audio/pcm',rate:24000},turn_detection:{type:'server_vad',threshold:0.5,prefix_padding_ms:250,silence_duration_ms:300,create_response:true,interrupt_response:true}}}}}));
   };
   socket.onmessage=event=>{let message:any;try{message=JSON.parse(event.data);}catch{return;}
    if((message.type==='session.updated'||message.type==='session.created')&&!bosonCaptureStarted.current){
     bosonCaptureStarted.current=true;
     void (async()=>{
      try{
       const context=new AudioContext();audioContext.current=context;
       await context.audioWorklet.addModule('/audio/boson-pcm-capture.js');
       await context.resume();
       const mediaSource=context.createMediaStreamSource(stream);
       const node=new AudioWorkletNode(context,'boson-pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit',processorOptions:{targetRate:24000,chunkMs:50}});
       const silent=context.createGain();silent.gain.value=0;source.current=mediaSource;processor.current=node;
       node.port.onmessage=event=>{
        if(socket.readyState!==WebSocket.OPEN||socket.bufferedAmount>262144)return;
        const samples=event.data?.samples as Float32Array|undefined;if(!samples?.length)return;
        const pcm=new Int16Array(samples.length);
        for(let i=0;i<samples.length;i++){const value=Math.max(-1,Math.min(1,samples[i]));pcm[i]=value<0?value*32768:value*32767;}
        const bytes=new Uint8Array(pcm.buffer);let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
        socket.send(JSON.stringify({type:'input_audio_buffer.append',audio:btoa(binary)}));
       };
       mediaSource.connect(node);node.connect(silent);silent.connect(context.destination);
       setBosonStatus('Listening to customer audio · private');
      }catch(e:any){setBosonStatus('Boson audio capture error: '+(e.message||'AudioWorklet unavailable'));}
     })();
    }
    else if(message.type==='input_audio_buffer.speech_started'){
     speechStartedAt.current=performance.now();speechStoppedAt.current=0;firstTokenReported.current=false;bosonTurn.current+=1;
     const staleResponse=activeBosonResponse.current;if(staleResponse&&socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'response.cancel'}));
     activeBosonResponse.current=null;bosonText.current='';setSuggestions(v=>v.filter(item=>!item.startsWith('Boson: ')));
    }
    else if(message.type==='input_audio_buffer.speech_stopped'){speechStoppedAt.current=performance.now();}
    else if(message.type==='response.created'){
     const responseId=String(message.response?.id||message.response_id||'');
     if(!responseId)return;
     activeBosonResponse.current=responseId;bosonResponseTurn.current=bosonTurn.current;bosonText.current='';
    }
    else if((message.type==='response.output_text.delta'||message.type==='response.text.delta')&&typeof message.delta==='string'){
     const responseId=String(message.response_id||message.response?.id||'');
     if(!activeBosonResponse.current||!responseId||responseId!==activeBosonResponse.current||bosonResponseTurn.current!==bosonTurn.current||completedBosonResponses.current.has(responseId))return;
     if(!firstTokenReported.current){firstTokenReported.current=true;const origin=speechStoppedAt.current||speechStartedAt.current;if(origin)setBosonLatency(Math.max(0,Math.round(performance.now()-origin)));}
     bosonText.current+=message.delta;const live='Boson: '+bosonText.current;setSuggestions(v=>[...v.filter(item=>!item.startsWith('Boson: ')).slice(-4),live]);
    }
    else if((message.type==='response.output_text.done'||message.type==='response.text.done')&&typeof message.text==='string'){
     const responseId=String(message.response_id||message.response?.id||'');
     if(!activeBosonResponse.current||!responseId||responseId!==activeBosonResponse.current||bosonResponseTurn.current!==bosonTurn.current||completedBosonResponses.current.has(responseId))return;
     bosonText.current=message.text;const finalText='Boson: '+message.text;setSuggestions(v=>[...v.filter(item=>!item.startsWith('Boson: ')).slice(-4),finalText]);
    }
    else if(message.type==='response.done'){
     const responseId=String(message.response?.id||message.response_id||'');
     if(responseId&&responseId===activeBosonResponse.current){completedBosonResponses.current.add(responseId);activeBosonResponse.current=null;}
    }
    else if(message.type==='conversation.item.input_audio_transcription.completed'&&message.transcript){
     const transcript=String(message.transcript).trim();if(transcript&&transcript!==lastCustomerTranscript.current){lastCustomerTranscript.current=transcript;setSuggestions(v=>[...v.slice(-5),'Customer: '+transcript]);}
    }
    else if(message.type==='error')setBosonStatus('Boson error: '+(message.error?.message||'protocol error'));};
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
   {admin&&call&&<div className="mt-4 rounded-xl border border-violet-800 bg-violet-950/40 p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-violet-300">Private · agency operator only</p><h3 className="mt-1 text-sm font-semibold">Boson copilot · {bosonStatus}{bosonLatency!==null?' · first reply '+bosonLatency+' ms':''}</h3><div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{suggestions.map((item,i)=><p key={i} className="rounded-lg bg-violet-900/40 p-3 text-sm text-violet-100">{item}</p>)}</div><p className="mt-2 text-[10px] text-slate-400">Only the agency operator can see these suggestions. They are never sent to the client.</p></div>}
   {admin&&call&&<div className="mt-3 flex items-center justify-between gap-3"><p className="text-xs text-slate-400">{status} · {turnReady?'ExpressTURN configured':'TURN credentials not configured yet'}</p><button onClick={()=>void endCall()} className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white">End call</button></div>}
   {admin&&error&&<p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </div>
 </section>;
};
