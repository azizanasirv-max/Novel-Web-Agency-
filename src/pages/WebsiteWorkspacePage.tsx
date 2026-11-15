import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Globe, ImagePlus, Save, ExternalLink, RefreshCw, Plus, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import { Website } from '../shared/types';

type Content = {
  business_name: string;
  tagline: string;
  intro: string;
  about: string;
  phone: string;
  email: string;
  address: string;
  hero_asset_id: string | null;
  services: { name: string; description: string; price: string }[];
  primary_color: string;
};

const emptyContent: Content = {
  business_name: '', tagline: '', intro: '', about: '', phone: '', email: '', address: '',
  hero_asset_id: null, services: [], primary_color: '#315f4b'
};

export const WebsiteWorkspacePage: React.FC<{ user: any; navigate: (path: string) => void }> = ({ user, navigate }) => {
  const isAdmin = user?.role === 'admin';
  const [websites, setWebsites] = useState<Website[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [selected, setSelected] = useState(new URLSearchParams(window.location.search).get('website_id') || '');
  const [content, setContent] = useState<Content>(emptyContent);
  const [domains, setDomains] = useState<any[]>([]);
  const [domainInput, setDomainInput] = useState('');
  const [assetUrl, setAssetUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<'content' | 'source' | 'domains' | 'enquiries' | 'integrations'>(new URLSearchParams(window.location.search).get('tab')==='source'&&user?.role==='admin'?'source':'content');
  const [sourceFiles,setSourceFiles]=useState<Record<string,string>>({});
  const [sourceFile,setSourceFile]=useState('index.html');
  const [sourceRuntime,setSourceRuntime]=useState<any>(null);
  const [sourceBuilds,setSourceBuilds]=useState<any[]>([]);
  const [activePreviewUrl,setActivePreviewUrl]=useState('');
  const [sourceSecrets,setSourceSecrets]=useState<Record<string,string>>({});
  const [secretName,setSecretName]=useState(''); const [secretValue,setSecretValue]=useState(''); const [sourceChecks,setSourceChecks]=useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [integrationProvider, setIntegrationProvider] = useState('google_business_profile');
  const [integrationLabel, setIntegrationLabel] = useState('');
  const [integrationKey, setIntegrationKey] = useState('');
  const [gmailEmail,setGmailEmail]=useState(''); const [gmailPassword,setGmailPassword]=useState('');

  const call = async (url: string, init?: RequestInit) => {
    const response = await fetch(url, init);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error:any = new Error(data.message || data.error || 'Request failed'); error.checks=data.checks||[]; throw error; }
    return data;
  };

  const refresh = async () => {
    setBusy(true); setMessage('');
    try {
      if (isAdmin) {
        const [clientData, websiteData] = await Promise.all([
          call('/api/admin/clients'), call('/api/admin/websites')
        ]);
        setClients(clientData.clients || []);
        setWebsites(websiteData.websites || []);
      } else {
        const websiteData = await call('/api/portal/websites');
        setWebsites(websiteData.websites || []);
      }
    } catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  useEffect(() => { void refresh(); }, [user?.id]);

  const current = useMemo(() => websites.find(w => w.id === selected) || websites[0], [websites, selected]);

  const loadCurrent = async (website: Website) => {
    setSelected(website.id);
    setBusy(true); setMessage('');
    try {
      const [detail, domainData, enquiryData, integrationData] = await Promise.all([
        call('/api/portal/websites/' + encodeURIComponent(website.id) + '/content'),
        call('/api/portal/domains?website_id=' + encodeURIComponent(website.id)),
        call('/api/portal/websites/' + encodeURIComponent(website.id) + '/enquiries'),
        call('/api/integrations/credentials?scope='+(isAdmin?'admin':'client')+'&website_id=' + encodeURIComponent(website.id))
      ]);
      const next = { ...emptyContent, ...(detail.content || {}) };
      setContent(next);
      setAssetUrl(next.hero_asset_id ? '/media/' + next.hero_asset_id : '');
      setDomains(domainData.domains || []);
      setEnquiries(enquiryData.enquiries || []);
      setIntegrations(integrationData.credentials || []);
    } catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  useEffect(() => { if (current) { void loadCurrent(current); if (isAdmin) void loadSource(current); } }, [current?.id]);

  const update = (key: keyof Content, value: any) => setContent(old => ({ ...old, [key]: value }));

  const save = async () => {
    if (!current) return;
    setBusy(true); setMessage('');
    try {
      await call('/api/portal/websites/' + encodeURIComponent(current.id) + '/content', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(content)
      });
      setMessage('Website changes saved.');
    } catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    if (!current || !isAdmin) return;
    setBusy(true); setMessage('');
    try {
      await call('/api/admin/websites/' + encodeURIComponent(current.id) + '/publish', { method: 'POST' });
      setMessage('Website published. Public URL: ' + location.origin + '/site/' + current.slug);
      await refresh();
    } catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  const sourceNames=['index.html','styles.css','app.js','backend.js','schema.sql'];
  const loadSource=async(website:Website)=>{setBusy(true);try{const d=await call('/api/admin/websites/'+encodeURIComponent(website.id)+'/source');setSourceFiles(d.files||{});setSourceRuntime(d.runtime||null);setSourceBuilds(d.builds||[]);setActivePreviewUrl('');}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const saveSource=async()=>{if(!current)return;setBusy(true);setMessage('');try{const d=await call('/api/admin/websites/'+encodeURIComponent(current.id)+'/source',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({files:sourceFiles})});setSourceChecks(d.checks||[]);setMessage('Source saved and validation passed.');}catch(e:any){setSourceChecks(e.checks||[]);setMessage(e.message)}finally{setBusy(false)}};
  const buildSource=async()=>{if(!current)return;setBusy(true);setMessage('Saving and validating all five source files…');try{const saved=await call('/api/admin/websites/'+encodeURIComponent(current.id)+'/source',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({files:sourceFiles})});setSourceChecks(saved.checks||[]);setMessage('Source saved. Provisioning isolated preview…');const d=await call('/api/admin/websites/'+encodeURIComponent(current.id)+'/source/build',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secrets:sourceSecrets})});setSourceBuilds(v=>[d.build,...v]);setActivePreviewUrl(d.build.preview_url);setSourceRuntime((v:any)=>({...v,preview_url:d.build.preview_url,database_name:d.build.database_name,preview_worker_name:d.build.worker_name,last_build_status:d.build.status,last_error:null}));setSourceChecks(d.build.checks?.checks||[]);setSourceSecrets({});setMessage('Source code deployed to an isolated Worker preview. Open the link below to test frontend, API and database.');}catch(e:any){setMessage(e.message)}finally{setBusy(false)}};
  const addSecret=()=>{const name=secretName.trim().toUpperCase();if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)||!secretValue||secretValue.length>4096){setMessage('Enter a valid uppercase name and secret value under 4 KB.');return;}setSourceSecrets(v=>({...v,[name]:secretValue}));setSecretName('');setSecretValue('')};
  const provisionDomain = async (id: string) => {
    setBusy(true); setMessage('');
    try {
      const record = domains.find((item: any) => item.id === id);
      const action = record?.cf_custom_hostname_id ? 'verify' : 'provision';
      const result = await call('/api/admin/domains/' + encodeURIComponent(id) + '/' + action, { method: 'POST' });
      setMessage(JSON.stringify(result.instructions || result.domain?.dns_instructions_json || result));
      if (current) {
        const data = await call('/api/portal/domains?website_id=' + encodeURIComponent(current.id));
        setDomains(data.domains || []);
      }
    } catch (e: any) {
      setMessage(e.message);
      if (current) {
        const data = await call('/api/portal/domains?website_id=' + encodeURIComponent(current.id));
        setDomains(data.domains || []);
      }
    } finally { setBusy(false); }
  };

  const upload = async (file?: File) => {
    if (!file || !current) return;
    if (!['image/jpeg','image/png','image/webp','image/avif'].includes(file.type) || file.size > 5*1024*1024) {
      setMessage('Choose a JPG, PNG, WebP or AVIF image under 5 MB.'); return;
    }
    setBusy(true); setMessage('Uploading securely to ImageKit…');
    try {
      const form = new FormData();
      form.append('file',file);
      const result = await call('/api/media/websites/'+encodeURIComponent(current.id)+'/upload',{method:'POST',body:form});
      update('hero_asset_id',result.asset.id);
      setAssetUrl(result.asset.url);
      setMessage('Image uploaded to ImageKit. Save the website to use it.');
    } catch(e:any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  const saveIntegration = async () => {
    if (!current || !integrationLabel.trim() || !integrationKey.trim()) return;
    setBusy(true); setMessage('');
    try {
      await call('/api/integrations/credentials?scope='+(isAdmin?'admin':'client'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({website_id:current.id,provider:integrationProvider,label:integrationLabel.trim(),api_key:integrationKey})});
      setIntegrationKey(''); setIntegrationLabel('');
      const data=await call('/api/integrations/credentials?scope='+(isAdmin?'admin':'client')+'&website_id='+encodeURIComponent(current.id));
      setIntegrations(data.credentials||[]);
      setMessage('Credential encrypted and saved. Its value cannot be viewed again.');
    } catch(e:any) { setMessage(e.message); }
    finally { setBusy(false); }
  };
  const revokeIntegration = async (id:string) => {
    if (!current || !window.confirm('Revoke this integration credential? Connected actions will no longer be able to use it.')) return;
    setBusy(true); setMessage('');
    try {
      await call('/api/integrations/credentials/'+encodeURIComponent(id)+'?scope='+(isAdmin?'admin':'client'),{method:'DELETE'});
      const data=await call('/api/integrations/credentials?scope='+(isAdmin?'admin':'client')+'&website_id='+encodeURIComponent(current.id));
      setIntegrations(data.credentials||[]);
      setMessage('Credential revoked.');
    } catch(e:any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  const addDomain = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current) return;
    setBusy(true); setMessage('');
    try {
      await call('/api/portal/domains', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ website_id: current.id, client_id: isAdmin ? current.client_id : user.client_id, domain_name: domainInput.trim().toLowerCase(), is_primary: true })
      });
      setDomainInput('');
      const data = await call('/api/portal/domains?website_id=' + encodeURIComponent(current.id));
      setDomains(data.domains || []);
      setMessage('Domain request saved. Follow the DNS instructions shown below.');
    } catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  };

  if (!websites.length) return <div className="max-w-5xl mx-auto px-4 py-10"><button onClick={() => navigate(isAdmin ? '/admin' : '/portal')} className="text-sm text-indigo-600">← Back to dashboard</button><div className="mt-8 rounded-2xl border bg-white dark:bg-slate-900 p-8"><h1 className="text-xl font-bold">Website workspace</h1><p className="mt-2 text-sm text-slate-500">No website is assigned yet. The agency will create your website here.</p></div></div>;

  return <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><button onClick={() => navigate(isAdmin ? '/admin' : '/portal')} className="text-sm text-indigo-600 inline-flex items-center gap-1"><ArrowLeft size={15}/> Dashboard</button><h1 className="text-2xl font-bold mt-2">Website workspace</h1><p className="text-sm text-slate-500">Edit your website content and manage its domain.</p></div>
      {current?.status === 'active' && <a className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" target="_blank" rel="noreferrer" href={'/site/' + encodeURIComponent(current.slug)}>View live website <ExternalLink size={15}/></a>}
    </div>
    {isAdmin && <div className="rounded-xl border bg-white dark:bg-slate-900 p-4"><label className="block text-xs font-semibold mb-2">Choose client website</label><select className="w-full rounded-lg border p-2.5 bg-transparent" value={current?.id || ''} onChange={e => { const w = websites.find(x => x.id === e.target.value); if (w) void loadCurrent(w); }}><option value="">Select website</option>{websites.map(w => <option key={w.id} value={w.id}>{w.name} · {w.slug}</option>)}</select></div>}
    <div className="flex gap-2 border-b"><button onClick={() => setTab('content')} className={'px-4 py-3 text-sm '+(tab==='content'?'border-b-2 border-indigo-600 font-semibold':'text-slate-500')}>Website editor</button><button onClick={() => setTab('source')} className={'px-4 py-3 text-sm '+(tab==='source'?'border-b-2 border-indigo-600 font-semibold':'text-slate-500')}>Source code engine</button><button onClick={() => setTab('domains')} className={'px-4 py-3 text-sm '+(tab==='domains'?'border-b-2 border-indigo-600 font-semibold':'text-slate-500')}>Domain</button><button onClick={() => setTab('enquiries')} className={'px-4 py-3 text-sm '+(tab==='enquiries'?'border-b-2 border-indigo-600 font-semibold':'text-slate-500')}>Enquiries ({enquiries.length})</button><button onClick={() => setTab('integrations')} className={'px-4 py-3 text-sm '+(tab==='integrations'?'border-b-2 border-indigo-600 font-semibold':'text-slate-500')}>Integrations & API keys</button></div>
    {message && <div role="status" className="rounded-lg border p-3 text-sm flex items-center gap-2"><AlertCircle size={16}/>{message}</div>}
    {tab==='integrations' && <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-4">
      <div><h2 className="text-lg font-semibold">Business email notifications</h2><p className="mt-1 text-sm text-slate-500">Connect this business's Gmail once. Visitors only enter their contact details; NexusWeb sends the business notification and their confirmation automatically.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Business Gmail address<input type="email" value={gmailEmail} onChange={e=>setGmailEmail(e.target.value)} placeholder="business@gmail.com" className="mt-1 w-full rounded-lg border p-3 bg-transparent"/></label>
        <label className="text-sm font-medium">Google App Password<input type="password" autoComplete="new-password" value={gmailPassword} onChange={e=>setGmailPassword(e.target.value)} placeholder="16-character App Password" className="mt-1 w-full rounded-lg border p-3 bg-transparent"/></label>
      </div>
      <button disabled={busy||!gmailEmail.trim()||!gmailPassword.replace(/\\s/g,'').trim()||!current} onClick={async()=>{setBusy(true);setMessage('');try{const d=await call('/api/integrations/gmail/connect',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({website_id:current.id,client_id:isAdmin?current.client_id:undefined,email:gmailEmail.trim(),app_password:gmailPassword.replace(/\\s/g,'')})});setGmailPassword('');setMessage(d.message||'Gmail connected.');const q=await call('/api/integrations/credentials?scope='+(isAdmin?'admin':'client')+'&website_id='+encodeURIComponent(current.id));setIntegrations(q.credentials||[]);}catch(e:any){setMessage(e.message)}finally{setBusy(false)}}} className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-40">Connect Gmail and send test</button>
      <p className="text-xs text-slate-500">Requires Google 2-Step Verification and an App Password. The password is encrypted and cannot be viewed again.</p>
    </section>}
    {tab==='integrations' && <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-5">
      <div><h2 className="text-lg font-semibold">Client integrations</h2><p className="mt-1 text-sm text-slate-500">Credentials are encrypted server-side, scoped to this website, and never displayed again after saving. Do not enter agency-owned provider keys here.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Provider<select value={integrationProvider} onChange={e=>setIntegrationProvider(e.target.value)} className="mt-1 w-full rounded-lg border p-3 bg-transparent"><option value="google_business_profile">Google Business Profile</option><option value="google_maps">Google Maps</option><option value="google_analytics">Google Analytics</option><option value="meta">Meta</option><option value="stripe">Stripe</option><option value="other">Other provider</option></select></label>
        <label className="text-sm font-medium">Credential label<input value={integrationLabel} onChange={e=>setIntegrationLabel(e.target.value)} maxLength={80} placeholder="e.g. Client Google API" className="mt-1 w-full rounded-lg border p-3 bg-transparent"/></label>
        <label className="text-sm font-medium sm:col-span-2">API key / access token<input type="password" autoComplete="new-password" value={integrationKey} onChange={e=>setIntegrationKey(e.target.value)} maxLength={8192} placeholder="Paste the client-owned credential" className="mt-1 w-full rounded-lg border p-3 bg-transparent"/></label>
      </div>
      <button disabled={busy||!integrationLabel.trim()||!integrationKey.trim()} onClick={()=>void saveIntegration()} className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-40">Encrypt and save credential</button>
      <div className="border-t pt-4"><h3 className="font-semibold">Saved credentials</h3>{integrations.length===0?<p className="mt-2 text-sm text-slate-500">No client credentials stored for this website.</p>:<div className="mt-3 divide-y">{integrations.map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium text-sm">{item.label}</p><p className="text-xs text-slate-500">{item.provider.replaceAll('_',' ')} · {item.last_used_at?'Used '+new Date(item.last_used_at).toLocaleString():'Not used yet'}</p></div><button disabled={busy} onClick={()=>void revokeIntegration(item.id)} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">Revoke</button></div>)}</div>}</div>
    </section>}
    {tab==='content' && <div className="grid lg:grid-cols-[1fr_320px] gap-5">
      <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="font-semibold">Business information</h2>
        {([
          ['business_name','Business name'],['tagline','Main headline'],['intro','Short introduction'],['about','About the business'],['phone','Phone'],['email','Public email'],['address','Address']
        ] as [keyof Content,string][]).map(([key,label]) => <label key={key} className="block text-sm font-medium">{label}{['intro','about'].includes(key) ? <textarea rows={key==='about'?5:3} className="mt-1 w-full rounded-lg border p-3 bg-transparent" value={String(content[key] || '')} onChange={e=>update(key,e.target.value)}/> : <input className="mt-1 w-full rounded-lg border p-3 bg-transparent" value={String(content[key] || '')} onChange={e=>update(key,e.target.value)}/>}</label>)}
        {isAdmin && <div className="flex items-center gap-3"><label className="text-sm font-medium">Brand colour</label><input type="color" value={content.primary_color} onChange={e=>update('primary_color',e.target.value)} className="h-9 w-14"/></div>}
        <div className="flex items-center justify-between"><h2 className="font-semibold">Services and fees</h2><button onClick={()=>update('services',[...content.services,{name:'',description:'',price:''}])} className="inline-flex items-center gap-1 text-sm text-indigo-600"><Plus size={15}/> Add service</button></div>
        {content.services.map((service,index)=><div key={index} className="rounded-xl border p-3 space-y-2"><div className="flex gap-2"><input aria-label="Service name" placeholder="Service name" className="min-w-0 flex-1 rounded-lg border p-2 bg-transparent" value={service.name} onChange={e=>update('services',content.services.map((s,i)=>i===index?{...s,name:e.target.value}:s))}/><button aria-label="Remove service" onClick={()=>update('services',content.services.filter((_,i)=>i!==index))} className="p-2 text-red-500"><Trash2 size={16}/></button></div><input placeholder="Price / fee" className="w-full rounded-lg border p-2 bg-transparent" value={service.price} onChange={e=>update('services',content.services.map((s,i)=>i===index?{...s,price:e.target.value}:s))}/><textarea placeholder="Service description" className="w-full rounded-lg border p-2 bg-transparent" rows={2} value={service.description} onChange={e=>update('services',content.services.map((s,i)=>i===index?{...s,description:e.target.value}:s))}/></div>)}
        <button disabled={busy} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"><Save size={16}/> Save website</button>
      </section>
      <aside className="space-y-4">
        <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><h2 className="font-semibold inline-flex gap-2 items-center"><ImagePlus size={17}/> Website images</h2>{assetUrl && <img src={assetUrl} alt="Website hero" className="w-full rounded-xl object-cover max-h-48"/>}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>void upload(e.target.files?.[0])} className="w-full text-xs"/><p className="text-xs text-slate-500">JPG, PNG or WebP, up to 5 MB.</p></section>
        <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5"><h2 className="font-semibold">Publishing</h2><p className="text-sm text-slate-500 mt-2">Website: {current?.name}</p><p className="text-sm text-slate-500 break-all mt-1">/site/{current?.slug}</p><p className="text-xs text-slate-500 mt-3">Status: {current?.status} · Approval: {current?.approval_status || 'not reviewed'}</p>{isAdmin&&<button disabled={busy} onClick={()=>void publish()} className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">Publish website</button>}</section>
      </aside>
    </div>}
    {tab==='source'&&isAdmin&&<div className="space-y-4">
      <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><div><h2 className="font-semibold">Source-code production workspace</h2><p className="text-sm text-slate-500 mt-1">Edit the actual frontend, backend API and database schema. Each client website receives its own Worker and D1 database.</p></div>
      <div className="flex flex-wrap gap-2">{sourceNames.map(n=><button key={n} onClick={()=>setSourceFile(n)} className={'rounded-lg px-3 py-2 text-xs font-semibold '+(sourceFile===n?'bg-indigo-600 text-white':'border')}>{n}</button>)}</div>
      <textarea aria-label={sourceFile+' source'} spellCheck={false} value={sourceFiles[sourceFile]||''} onChange={e=>setSourceFiles(v=>({...v,[sourceFile]:e.target.value}))} className="w-full min-h-[420px] rounded-xl border bg-slate-950 text-slate-100 p-4 font-mono text-xs leading-6"/>
      <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void saveSource()} className="rounded-lg border px-4 py-2 text-sm">Save & validate</button><button disabled={busy} onClick={()=>void buildSource()} className="rounded-lg bg-indigo-600 text-white px-4 py-2 text-sm font-semibold">{busy?'Working…':'Build & deploy isolated preview'}</button></div>
      <p className="text-xs text-slate-500">Runtime: Cloudflare Workers JavaScript + D1 + HTML/CSS/JS. Backend must define async function handleApi(request, env, ctx). No Containers or R2 required.</p></section>
      <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><h3 className="font-semibold">Third-party API secrets</h3><p className="text-xs text-slate-500">Secrets are sent directly to Cloudflare Worker secret bindings and are not saved in NexusWeb or source files. Use sandbox credentials for preview.</p><div className="grid sm:grid-cols-3 gap-2"><input value={secretName} onChange={e=>setSecretName(e.target.value.toUpperCase())} placeholder="API_SECRET_NAME" className="rounded-lg border p-2 bg-transparent text-xs"/><input type="password" value={secretValue} onChange={e=>setSecretValue(e.target.value)} placeholder="Secret value" className="rounded-lg border p-2 bg-transparent text-xs"/><button onClick={addSecret} className="rounded-lg border px-3 py-2 text-xs">Add secret</button></div>{Object.keys(sourceSecrets).map(n=><div key={n} className="flex justify-between border rounded p-2 text-xs"><span>{n} · value hidden</span><button onClick={()=>setSourceSecrets(v=>{const x={...v};delete x[n];return x})} className="text-red-600">Remove</button></div>)}</section>
      <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><h3 className="font-semibold">Deployment and tests</h3><div className="grid sm:grid-cols-2 gap-2 text-xs"><p>Worker: <b>{sourceRuntime?.preview_worker_name||'Not deployed'}</b></p><p>Database: <b>{sourceRuntime?.database_name||'Not provisioned'}</b></p><p>Build status: <b>{sourceRuntime?.last_build_status||'Not built'}</b></p><p>Error: <b>{sourceRuntime?.last_error||'None'}</b></p></div>{activePreviewUrl&&<a href={activePreviewUrl} target="_blank" rel="noreferrer" className="inline-block text-indigo-600 underline text-sm">Open current preview (private link)</a>}{sourceChecks.map((x:any)=><p key={x.name} className={'text-xs '+(x.passed?'text-emerald-700':'text-red-600')}>{x.passed?'PASS':'FAIL'} · {x.name}</p>)}{sourceBuilds.map(b=><div key={b.id} className="rounded-lg border p-3 flex flex-wrap justify-between gap-2 text-xs"><span>{b.id} · {b.status} · {new Date(b.created_at).toLocaleString()}</span><span className="text-slate-500">Preview link is private and is not stored in the build history.</span></div>)}</section>
    </div>}
    {tab==='source'&&!isAdmin&&<div className="rounded-xl border p-5 text-sm">Source-code editing and deployment are managed by the agency.</div>}
    {tab==='enquiries' && <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><div><h2 className="font-semibold">Website enquiries</h2><p className="text-sm text-slate-500">Messages submitted through this website's contact form.</p></div>{enquiries.length===0?<p className="text-sm text-slate-500 py-5">No enquiries received yet.</p>:enquiries.map(item=><article key={item.id} className="rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-2"><b>{item.name}</b><span className="text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</span></div><p className="text-sm mt-2">{item.message}</p><p className="text-xs text-slate-500 mt-2">{item.phone}{item.email?' · '+item.email:''}{item.service?' · '+item.service:''}</p></article>)}</section>}
    {tab==='domains' && <div className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-4"><div><h2 className="font-semibold">Custom domain</h2><p className="text-sm text-slate-500 mt-1">Connect a domain you own to this website. DNS and certificate status will be tracked here.</p></div>{<form onSubmit={addDomain} className="flex flex-col sm:flex-row gap-2"><input required placeholder="www.example.com" value={domainInput} onChange={e=>setDomainInput(e.target.value)} className="flex-1 rounded-lg border p-3 bg-transparent"/><button disabled={busy} className="rounded-lg bg-indigo-600 text-white px-4 py-3 text-sm">Add domain</button></form>}{domains.length===0?<p className="text-sm text-slate-500">No custom domain connected.</p>:domains.map(d=>{let instructions:any={};try{instructions=JSON.parse(d.dns_instructions_json||'{}')}catch{}return <div key={d.id} className="rounded-xl border p-4"><div className="flex items-center justify-between gap-2"><b>{d.domain_name}</b><span className="text-xs rounded-full bg-amber-100 text-amber-900 px-2 py-1">{d.status}</span></div><p className="text-xs text-slate-500 mt-2">SSL: {d.cf_ssl_status || 'Not provisioned'}</p>{instructions.records?.map((record:any,i:number)=><div key={'record-'+i} className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-800 p-3 text-xs font-mono break-all">{record.type} · {record.name} → {record.content}</div>)}{instructions.ssl_validation?.map((record:any,i:number)=><div key={'ssl-'+i} className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-800 p-3 text-xs font-mono break-all">SSL {record.type || 'validation'} · {record.name || record.txt_name || record.cname} → {record.value || record.txt_value || record.cname_target}</div>)}{instructions.required?.length>0&&<p className="text-xs text-amber-700 mt-2">Cloudflare configuration required: {instructions.required.join(', ')}</p>}{instructions.message&&<p className="text-xs text-slate-500 mt-2">{instructions.message}</p>}{isAdmin&&<button disabled={busy} onClick={()=>void provisionDomain(d.id)} className="mt-3 rounded-lg bg-indigo-600 text-white px-3 py-2 text-xs">Provision / refresh DNS setup</button>}</div>})}</div>}
  </div>;
};
