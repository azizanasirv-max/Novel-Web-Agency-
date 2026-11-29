import React,{useCallback,useEffect,useRef,useState} from 'react';
import {MessageCircle,Send,Search,CheckCheck,RefreshCw,Building2,UserRound} from 'lucide-react';

type Message={id:string;client_id:string;sender_user_id:string;sender_role:'admin'|'client';body:string;created_at:string};
type Conversation={client_id:string;company:string;name:string;last_message?:string;last_sender_role?:string;last_message_at?:string;unread_count:number};

export const DirectMessages:React.FC<{mode:'admin'|'client'}>=({mode})=>{
 const [conversations,setConversations]=useState<Conversation[]>([]);
 const [activeClientId,setActiveClientId]=useState('');
 const [activeClient,setActiveClient]=useState<any>(null);
 const [messages,setMessages]=useState<Message[]>([]);
 const [draft,setDraft]=useState('');
 const [loading,setLoading]=useState(true);
 const [sending,setSending]=useState(false);
 const [error,setError]=useState('');
 const [filter,setFilter]=useState('');
 const bottomRef=useRef<HTMLDivElement>(null);
 const requestSequence=useRef(0);
 const apiFetch=async(url:string,init?:RequestInit)=>{try{const response=await fetch(url,{...init,credentials:'same-origin',cache:'no-store'});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.message||payload.error||('Request failed with HTTP '+response.status+'.'));return payload;}catch(error:any){if(error instanceof TypeError||error?.message==='Failed to fetch')throw new Error('Could not reach the agency server. Check your connection and refresh.');throw error;}};
 const admin=mode==='admin';
 const loadConversations=useCallback(async()=>{
  if(!admin)return;
  try{const d=await apiFetch('/api/admin/messages');setConversations(d.conversations||[]);setActiveClientId(current=>current||d.conversations?.[0]?.client_id||'');}
  catch(e:any){setError(e.message||'Unable to load conversations.');}
 },[admin]);
 const loadMessages=useCallback(async(id:string)=>{
  if(admin&&!id)return;
  const sequence=++requestSequence.current;
  try{
   const d=await apiFetch(admin?'/api/admin/messages/'+encodeURIComponent(id):'/api/portal/messages');
   if(sequence!==requestSequence.current)return;
   setMessages(d.messages||[]);if(d.client)setActiveClient(d.client);
   if(admin)await loadConversations();
   setError('');
  }catch(e:any){if(sequence===requestSequence.current)setError(e.message||'Unable to load messages.');}
  finally{if(sequence===requestSequence.current)setLoading(false);}
 },[admin,loadConversations]);
 useEffect(()=>{setLoading(true);if(admin){void loadConversations();}else{void loadMessages('');}},[admin,loadConversations,loadMessages]);
 useEffect(()=>{if(admin&&activeClientId){setLoading(true);void loadMessages(activeClientId);}},[admin,activeClientId,loadMessages]);
 useEffect(()=>{const timer=window.setInterval(()=>{if(admin){void loadConversations();if(activeClientId)void loadMessages(activeClientId);}else void loadMessages('');},7000);return()=>window.clearInterval(timer);},[admin,activeClientId,loadConversations,loadMessages]);
 useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:'smooth',block:'end'});},[messages.length]);
 const send=async()=>{
  const body=draft.trim();if(!body||sending|| (admin&&!activeClientId))return;
  setSending(true);setError('');
  try{
   const d=await apiFetch(admin?'/api/admin/messages/'+encodeURIComponent(activeClientId):'/api/portal/messages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:body})});
   setDraft('');setMessages(old=>[...old,d.message]);if(admin)void loadConversations();
  }catch(e:any){setError(e.message||'Message could not be sent.');}
  finally{setSending(false);}
 };
 const visible=conversations.filter(c=>(c.company+' '+c.name).toLowerCase().includes(filter.toLowerCase()));
 const selected=conversations.find(c=>c.client_id===activeClientId);
 return <section className="dm-shell">
  <div className="dm-heading"><div><span className="dm-eyebrow">PRIVATE CLIENT CHANNEL</span><h2>{admin?'Messages':'Chat with your agency'}</h2><p>{admin?'One direct conversation with each client. No separate requests or tickets.':'Talk directly with the Novel Web Agency team. Ask questions, share updates and get replies here.'}</p></div><span className="dm-secure"><span/>Private</span></div>
  <div className={'dm-layout '+(!admin?'dm-client-layout':'')}>
   {admin&&<aside className="dm-people"><div className="dm-search"><Search size={15}/><input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Find a client"/></div><div className="dm-people-list">{visible.length?visible.map(c=><button key={c.client_id} onClick={()=>setActiveClientId(c.client_id)} className={'dm-person '+(activeClientId===c.client_id?'is-active':'')}><span className="dm-person-avatar"><Building2 size={16}/></span><span className="dm-person-info"><b>{c.company||c.name}</b><small>{c.last_message||'Start a conversation'}</small></span>{c.unread_count>0&&<i className="dm-unread">{c.unread_count}</i>}</button>):<div className="dm-empty-list"><MessageCircle size={22}/><p>No conversations yet</p><small>Choose a client with an active account to start a new chat.</small></div>}</div></aside>}
   <div className="dm-chat">
    <header className="dm-chat-head"><span className="dm-chat-avatar">{admin?<Building2 size={18}/>:<UserRound size={18}/>}</span><div><b>{admin?(activeClient?.company||selected?.company||'Select a client'):'Novel Web Agency'}</b><small>{admin?(activeClient?.name||selected?.name||'Client conversation'):'Agency support · Direct conversation'}</small></div><button type="button" onClick={()=>void loadMessages(admin?activeClientId:'')} aria-label="Refresh messages"><RefreshCw size={15}/></button></header>
    <div className="dm-stream">
     {!admin&&!messages.length&&!loading&&<div className="dm-welcome"><span><MessageCircle size={24}/></span><h3>Start a conversation</h3><p>Send your first message. Our agency will reply in this same chat.</p></div>}
     {admin&&!activeClientId&&!loading&&<div className="dm-welcome"><span><MessageCircle size={24}/></span><h3>Choose a client</h3><p>Select a conversation on the left, or send a message from a client's profile to begin.</p></div>}
     {messages.map(m=><div key={m.id} className={'dm-message-row '+(m.sender_role===(admin?'admin':'client')?'dm-outgoing':'dm-incoming')}><div className="dm-bubble"><p>{m.body}</p><small>{m.sender_role==='admin'?'Agency':'Client'} · {new Date(m.created_at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}{m.sender_role===(admin?'admin':'client')&&<CheckCheck size={12}/>}</small></div></div>)}
     {loading&&<div className="dm-loading"><span/><span/><span/></div>}<div ref={bottomRef}/>
    </div>
    {error&&<p className="dm-error" role="alert">{error}</p>}
    <form className="dm-compose" onSubmit={e=>{e.preventDefault();void send();}}><textarea value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}}} maxLength={4000} rows={2} placeholder="Write a message… (Enter to send, Shift + Enter for a new line)" disabled={admin&&!activeClientId}/><button type="submit" disabled={!draft.trim()||sending||(admin&&!activeClientId)}><Send size={16}/><span>{sending?'Sending':'Send'}</span></button></form>
   </div>
  </div>
 </section>;
};
