import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ClipboardCopy, ExternalLink, FilePlus2, RefreshCw, Save, Send, ShieldCheck, Clock3 } from 'lucide-react';

type Client = { id: string; company: string; name?: string };
type Website = { id: string; client_id: string; name: string; slug: string; status: string };
type Prompt = { id: string; title: string; latest_version_id: string; latest_version: number; latest_content_hash: string };
type Version = { id: string; prompt_id: string; version_number: number; content_hash: string; created_at: string };
type ProductionRequest = { id: string; website_id: string; client_id: string; prompt_title: string; prompt_version: number; status: string; deployment_url?: string; github_repository?: string; website_name: string; client_company: string; created_at: string; build_job_id?: string; build_job_status?: string; build_preview_url?: string; build_error_message?: string };

export const ProductionWorkspacePage: React.FC<{ user: any; navigate: (path: string) => void; onLogout?: () => void }> = ({ user, navigate, onLogout }) => {
  const [clients,setClients]=useState<Client[]>([]);
  const [websites,setWebsites]=useState<Website[]>([]);
  const [clientId,setClientId]=useState('');
  const [websiteId,setWebsiteId]=useState('');
  const [prompts,setPrompts]=useState<Prompt[]>([]);
  const [versions,setVersions]=useState<Version[]>([]);
  const [promptId,setPromptId]=useState('');
  const [versionId,setVersionId]=useState('');
  const [title,setTitle]=useState('');
  const [promptText,setPromptText]=useState('');
  const [editingPromptId,setEditingPromptId]=useState('');
  const [requests,setRequests]=useState<ProductionRequest[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [handoffUrl,setHandoffUrl]=useState('');
  const [handoffExpiry,setHandoffExpiry]=useState('');

  const call=async(url:string,init?:RequestInit)=>{const res=await fetch(url,init);const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.message||data.error||'Request failed');return data;};
  const selectedWebsite=useMemo(()=>websites.find(w=>w.id===websiteId)||null,[websites,websiteId]);
  const selectedPrompt=useMemo(()=>prompts.find(p=>p.id===promptId)||null,[prompts,promptId]);
  const selectedVersion=useMemo(()=>versions.find(v=>v.id===versionId)||null,[versions,versionId]);

  const refreshBase=async()=>{setBusy(true);setMessage('');try{const [c,w]=await Promise.all([call('/api/admin/clients'),call('/api/admin/websites')]);setClients(c.clients||[]);setWebsites(w.websites||[]);if(!clientId&&c.clients?.[0])setClientId(c.clients[0].id);if(!websiteId&&w.websites?.[0]){setWebsiteId(w.websites[0].id);setClientId(w.websites[0].client_id);}}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const loadWebsite=async(id:string)=>{if(!id)return;setBusy(true);setMessage('');setHandoffUrl('');try{const [p,r]=await Promise.all([call('/api/admin/websites/'+encodeURIComponent(id)+'/prompts'),call('/api/admin/production-requests?website_id='+encodeURIComponent(id))]);setPrompts(p.prompts||[]);setVersions(p.versions||[]);setRequests(r.requests||[]);setPromptId(p.prompts?.[0]?.id||'');setVersionId(p.prompts?.[0]?.latest_version_id||'');if(p.prompts?.[0]){setTitle(p.prompts[0].title);const v=await call('/api/admin/website-prompts/'+p.prompts[0].id+'/versions/'+p.prompts[0].latest_version_id);setPromptText(v.version.prompt_text);setEditingPromptId(p.prompts[0].id);}else{setTitle('');setPromptText('');setEditingPromptId('');}}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  useEffect(()=>{void refreshBase()},[]);
  useEffect(()=>{if(websiteId)void loadWebsite(websiteId)},[websiteId]);
  useEffect(()=>{if(selectedPrompt&&selectedPrompt.latest_version_id!==versionId){setVersionId(selectedPrompt.latest_version_id)}},[promptId]);

  const selectPrompt=async(id:string)=>{setPromptId(id);setHandoffUrl('');const p=prompts.find(x=>x.id===id);if(!p){setTitle('');setPromptText('');setEditingPromptId('');return;}setTitle(p.title);setEditingPromptId(id);try{const d=await call('/api/admin/website-prompts/'+id+'/versions/'+p.latest_version_id);setPromptText(d.version.prompt_text);setVersionId(p.latest_version_id);}catch(e:any){setMessage(e.message)}};
  const selectVersion=async(id:string)=>{setVersionId(id);setHandoffUrl('');if(!id||!promptId)return;try{const d=await call('/api/admin/website-prompts/'+promptId+'/versions/'+id);setPromptText(d.version.prompt_text);setTitle(d.version.title||title);}catch(e:any){setMessage(e.message)}};
  const savePrompt=async()=>{if(!websiteId)return;setBusy(true);setMessage('');setHandoffUrl('');try{const d=await call('/api/admin/websites/'+encodeURIComponent(websiteId)+'/prompts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt_id:editingPromptId||undefined,title,prompt_text:promptText})});setMessage('Saved immutable prompt version '+d.prompt.version_number+'.');await loadWebsite(websiteId);setPromptId(d.prompt.id);setVersionId(d.prompt.version_id);}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const createRequest=async()=>{if(!versionId)return;setBusy(true);setMessage('');try{const d=await call('/api/admin/production-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt_version_id:versionId})});setMessage('Production request created and frozen to prompt version '+d.request.prompt_version+'.');await loadWebsite(websiteId);}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const startAiBuild=async(id:string)=>{setBusy(true);setMessage('Dispatching AI website build to GitHub Actions…');try{const d=await call('/api/admin/production-requests/'+encodeURIComponent(id)+'/build',{method:'POST'});setMessage('GitHub accepted the website build. Job '+d.job.id+'. Refresh in a moment to follow progress.');await loadWebsite(websiteId);}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const createHandoff=async(id:string)=>{setBusy(true);setMessage('');setHandoffUrl('');try{const d=await call('/api/admin/production-requests/'+encodeURIComponent(id)+'/handoff',{method:'POST'});setHandoffUrl(d.handoff_url);setHandoffExpiry(d.expires_at);setMessage('One-time ChatGPT handoff created. Copy the URL and paste it into the conversation where the website will be built.');}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const copyHandoff=async()=>{try{await navigator.clipboard.writeText(handoffUrl);setMessage('Handoff URL copied. Paste it into the ChatGPT conversation.');}catch{setMessage('Clipboard access blocked. Select and copy the handoff URL manually.')}};
  const saveRequest=async(req:ProductionRequest,patch:Record<string,any>)=>{setBusy(true);try{await call('/api/admin/production-requests/'+encodeURIComponent(req.id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(patch)});await loadWebsite(websiteId);setMessage('Production record updated.');}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};

  if(user?.role!=='admin')return <div className="mx-auto max-w-3xl p-8 text-center">Admin access required.</div>;
  return <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-6">
      <header className="flex items-center justify-between gap-3">
        <div><button onClick={()=>navigate('/admin')} className="mb-3 inline-flex items-center gap-2 text-sm text-indigo-600"><ArrowLeft size={16}/> Agency workspace</button><p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">NexusWeb / Delivery</p><h1 className="text-2xl sm:text-3xl font-bold">Website Production Workspace</h1><p className="mt-1 text-sm text-slate-500">Save a versioned brief, generate the website through GitHub Actions, and review its isolated Cloudflare preview.</p></div>
        <button onClick={()=>void loadWebsite(websiteId)} disabled={busy} className="rounded-lg border px-3 py-2 text-sm"><RefreshCw size={15}/></button>
      </header>
      {message&&<div role="status" className="rounded-xl border bg-white dark:bg-slate-900 p-3 text-sm">{message}</div>}
      <section className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <aside className="rounded-xl border bg-white dark:bg-slate-900 p-4 space-y-3">
          <h2 className="font-semibold">Client project</h2>
          <label className="block text-xs text-slate-500">Client<select value={clientId} onChange={e=>{setClientId(e.target.value);const w=websites.find(x=>x.client_id===e.target.value);setWebsiteId(w?.id||'')}} className="mt-1 w-full rounded-lg border bg-transparent p-2 text-sm"><option value="">Select client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.company}</option>)}</select></label>
          <label className="block text-xs text-slate-500">Client website<select value={websiteId} onChange={e=>{setWebsiteId(e.target.value);setClientId(websites.find(x=>x.id===e.target.value)?.client_id||clientId)}} className="mt-1 w-full rounded-lg border bg-transparent p-2 text-sm"><option value="">Select website</option>{websites.filter(w=>w.client_id===clientId).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800 p-3 text-xs text-slate-500">Prompts are stored per website and versions are immutable. Each production request records the exact version used.</div>
        </aside>
        <div className="space-y-5">
          <section className="rounded-xl border bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Saved website prompt</h2><p className="text-xs text-slate-500">Write or paste the complete website requirements. Saving and creating a request will let the agency trigger the AI build workflow.</p></div><button onClick={()=>{setPromptId('');setVersionId('');setEditingPromptId('');setTitle('');setPromptText('')}} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"><FilePlus2 size={14}/> New prompt</button></div>
            <label className="block text-xs text-slate-500">Saved prompts<select value={promptId} onChange={e=>void selectPrompt(e.target.value)} className="mt-1 w-full rounded-lg border bg-transparent p-2 text-sm"><option value="">New prompt</option>{prompts.map(p=><option key={p.id} value={p.id}>{p.title} · v{p.latest_version||0}</option>)}</select></label>
            <label className="block text-xs text-slate-500">Prompt title<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={140} className="mt-1 w-full rounded-lg border bg-transparent p-2 text-sm" placeholder="e.g. Complete plumbing company website"/></label>
            <label className="block text-xs text-slate-500">Prompt / requirements<textarea value={promptText} onChange={e=>setPromptText(e.target.value)} rows={16} maxLength={49152} className="mt-1 w-full rounded-lg border bg-transparent p-3 text-sm font-mono" placeholder="Paste the complete website requirements here..."/></label>
            <div className="flex flex-wrap items-center gap-2"><button disabled={busy||!websiteId||title.trim().length<2||promptText.trim().length<30} onClick={()=>void savePrompt()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Save size={15}/> Save prompt version</button><button disabled={busy||!versionId} onClick={()=>void createRequest()} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm disabled:opacity-50"><Send size={15}/> Create production request</button></div>
            {selectedPrompt&&<div className="flex flex-wrap items-center gap-3 border-t pt-3 text-xs text-slate-500"><span>Selected prompt: {selectedPrompt.title}</span><label>Version<select value={versionId} onChange={e=>void selectVersion(e.target.value)} className="ml-2 rounded border bg-transparent p-1">{versions.filter(v=>v.prompt_id===promptId).map(v=><option key={v.id} value={v.id}>v{v.version_number}</option>)}</select></label><span className="inline-flex items-center gap-1"><ShieldCheck size={13}/> Immutable version</span></div>}
          </section>
          {handoffUrl&&<section className="rounded-xl border border-emerald-200 bg-white dark:bg-slate-900 p-4 space-y-2"><h2 className="font-semibold">ChatGPT handoff link</h2><p className="text-xs text-slate-500">Single-use URL, valid for 10 minutes. Anyone holding it can read this frozen production brief once.</p><div className="break-all rounded-lg bg-slate-50 dark:bg-slate-800 p-3 text-xs font-mono select-all">{handoffUrl}</div><div className="flex flex-wrap gap-2"><button onClick={()=>void copyHandoff()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs text-white"><ClipboardCopy size={14}/> Copy handoff URL</button><span className="inline-flex items-center gap-1 text-xs text-slate-500"><Clock3 size={13}/> Expires {new Date(handoffExpiry).toLocaleString()}</span></div></section>}
        </div>
      </section>
      <section className="rounded-xl border bg-white dark:bg-slate-900 p-4 space-y-3">
        <div><h2 className="font-semibold">Production requests</h2><p className="text-xs text-slate-500">Requests are pinned to a saved prompt version. Build progress, isolated preview links, errors and approval handoff are tracked here.</p></div>
        {requests.length===0?<p className="text-sm text-slate-500">No production requests for this website yet.</p>:requests.map(req=><article key={req.id} className="rounded-lg border p-3 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><div className="font-semibold text-sm">{req.prompt_title} · v{req.prompt_version}</div><div className="text-xs text-slate-500">{req.id} · {new Date(req.created_at).toLocaleString()}</div></div><span className="rounded-full border px-2 py-1 text-xs">{req.status.replaceAll('_',' ')}</span></div>
          {req.deployment_url&&<a href={req.deployment_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-indigo-600 underline">Open deployed website <ExternalLink size={13}/></a>}
          <div className="flex flex-wrap items-center gap-2"><button disabled={busy||['queued','dispatched','generating','deploying'].includes(req.build_job_status||'')||['published','cancelled','client_approved'].includes(req.status)} onClick={()=>void startAiBuild(req.id)} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">{req.build_job_status==='queued'||req.build_job_status==='dispatched'||req.build_job_status==='generating'||req.build_job_status==='deploying'?'Retry / restart AI build':'Generate website with AI'}</button><span className="rounded-full border px-2 py-1 text-xs">Build: {(req.build_job_status||'not started').replaceAll('_',' ')}</span><label className="text-xs text-slate-500">Approval status<select value={req.status} onChange={e=>void saveRequest(req,{status:e.target.value})} className="ml-2 rounded border bg-transparent p-2">{['queued','building','preview_ready','internal_approved','client_review','changes_requested','client_approved','published','failed','cancelled'].map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label></div>{req.build_preview_url&&<a href={req.build_preview_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 underline">Open isolated AI preview <ExternalLink size={13}/></a>}{req.build_error_message&&<p className="rounded-lg bg-red-50 p-3 text-xs text-red-700">Build failed: {req.build_error_message}</p>}
          <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs text-slate-500">Deployment URL<input defaultValue={req.deployment_url||''} onBlur={e=>{if(e.target.value!==(req.deployment_url||''))void saveRequest(req,{deployment_url:e.target.value})}} placeholder="https://..." className="mt-1 w-full rounded border bg-transparent p-2 text-xs"/></label><label className="text-xs text-slate-500">GitHub repository<input defaultValue={req.github_repository||''} onBlur={e=>{if(e.target.value!==(req.github_repository||''))void saveRequest(req,{github_repository:e.target.value})}} placeholder="owner/repository" className="mt-1 w-full rounded border bg-transparent p-2 text-xs"/></label></div>
        </article>)}
      </section>
      <footer className="text-xs text-slate-500">AI-generated websites are deployed to isolated, passwordless-but-token-protected Cloudflare preview Workers. Preview links expire after five days. Agency review and client approval are required before the separate domain and production publishing process.</footer>
    </div>
  </div>;
};
