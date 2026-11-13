import React, { useEffect, useState } from 'react';
import { Globe, ExternalLink, Pencil, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { Client, Website, Domain } from '../shared/types';

interface PortalPageProps { navigate: (path: string) => void; user: any | null; }

export const PortalPage: React.FC<PortalPageProps> = ({ navigate, user }) => {
  const [client, setClient] = useState<Client | null>(null);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [builds, setBuilds] = useState<Record<string, any[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try {
      const [clientRes, websiteRes, domainRes] = await Promise.all([
        fetch('/api/portal/my-client'), fetch('/api/portal/websites'), fetch('/api/portal/domains')
      ]);
      for (const response of [clientRes, websiteRes, domainRes]) {
        if (!response.ok) throw new Error('Your workspace could not be loaded. Please sign in again.');
      }
      const [clientData, websiteData, domainData] = await Promise.all([clientRes.json(), websiteRes.json(), domainRes.json()]);
      setClient(clientData.client || null);
      const websiteList = websiteData.websites || [];
      setWebsites(websiteList);
      const buildEntries = await Promise.all(websiteList.map(async (site: Website) => {
        const response = await fetch('/api/portal/websites/' + encodeURIComponent(site.id) + '/builds');
        if (!response.ok) return [site.id, []] as const;
        const payload = await response.json();
        return [site.id, payload.builds || []] as const;
      }));
      setBuilds(Object.fromEntries(buildEntries));
      setDomains(domainData.domains || []);
    } catch (e: any) { setError(e.message || 'Unable to load your dashboard.'); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (user) void load(); }, [user?.id]);

  const approve = async (website: Website, buildId: string) => {
    setError('');
    try {
      const response = await fetch('/api/portal/websites/' + encodeURIComponent(website.id) + '/builds/' + encodeURIComponent(buildId) + '/client-approve', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Approval failed.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  if (loading) return <div className="max-w-5xl mx-auto px-4 py-16 text-sm text-slate-500 flex items-center gap-2"><RefreshCw size={16} className="animate-spin"/> Loading your workspace…</div>;

  return <main className="max-w-5xl mx-auto px-4 py-10 space-y-6">
    <header className="flex flex-wrap justify-between items-end gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">Client workspace</p><h1 className="text-3xl font-bold mt-1">{client?.company || client?.name || 'Your business'}</h1><p className="text-sm text-slate-500 mt-1">Your website, domain and project status in one place.</p></div><div className="flex gap-2"><button onClick={()=>navigate('/contracts')} className="rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm">Contracts</button><button onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><RefreshCw size={15}/> Refresh</button></div></header>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 text-red-700 p-3 text-sm flex gap-2"><AlertCircle size={16}/>{error}</div>}
    <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5"><div className="flex items-center gap-2"><Globe size={18}/><h2 className="font-semibold">Your websites</h2></div>
      {websites.length===0?<p className="text-sm text-slate-500 mt-3">Your agency is preparing your website. It will appear here when assigned.</p>:<div className="mt-4 space-y-4">{websites.map(w=><article key={w.id} className="rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{w.name}</h3><p className="text-xs text-slate-500 mt-1">Status: {w.status} · Review: {w.approval_status || 'not started'}</p></div><span className="text-xs rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1 h-fit">{w.status}</span></div>
      <p className="text-xs text-slate-500 mt-3 break-all">Website URL: {w.status==='active' ? window.location.origin + '/site/' + w.slug : (w.preview_url || 'Not published yet')}</p>
      <div className="flex flex-wrap gap-2 mt-4"><button onClick={()=>navigate('/website-editor')} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm"><Pencil size={15}/> Edit website</button>{w.status==='active'&&<a href={'/site/'+encodeURIComponent(w.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">View website <ExternalLink size={14}/></a>}{w.preview_url&&<a href={w.preview_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">Review preview <ExternalLink size={14}/></a>}</div>
      {(builds[w.id]||[]).slice(0,1).map((build:any)=><div key={build.id} className="mt-4 rounded-lg border p-3"><p className="text-sm font-semibold">Build #{build.build_number} · {build.status.replace('_',' ')}</p>{build.status==='client_review'&&<div className="mt-2"><p className="text-sm text-slate-600 dark:text-slate-300">Your agency has completed its internal review. Open the preview link sent by the agency, then approve this exact build.</p><button onClick={()=>void approve(w,build.id)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-emerald-600 text-white px-3 py-2 text-sm"><CheckCircle2 size={15}/> Approve this build</button></div>}{build.status==='approved'&&<p className="text-xs text-emerald-700 mt-1">Your approval is recorded. The agency will handle production publishing.</p>}</div>)}
      </article>)}</div>}
    </section>
    <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5"><h2 className="font-semibold">Domain connection</h2>{domains.length===0?<p className="text-sm text-slate-500 mt-2">No custom domain request yet. Open the website editor to add a domain.</p>:<div className="mt-3 space-y-2">{domains.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b last:border-0 py-2"><div><b className="text-sm">{d.domain_name}</b><p className="text-xs text-slate-500">SSL: {d.cf_ssl_status || 'Waiting for setup'}</p></div><span className="text-xs rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1">{d.status}</span></div>)}</div>}<button onClick={()=>navigate('/website-editor')} className="mt-3 text-sm font-semibold text-indigo-600">Manage website and domain →</button></section>
    <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5"><h2 className="font-semibold">Need a change?</h2><p className="text-sm text-slate-500 mt-1">Edit business text, contact information, services and fees directly. Ask the agency for design or image changes.</p><button onClick={()=>navigate('/website-editor')} className="mt-3 rounded-lg border px-4 py-2 text-sm">Open website editor</button></section>
  </main>;
};
