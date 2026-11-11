import React,{useEffect,useState} from 'react';
import {Globe,ArrowUpRight,RefreshCw,CheckCircle2,Briefcase,MessageCircle,FileText} from 'lucide-react';
import {BrandLoader} from '../components/BrandLoader';

export const ClientDashboardPage:React.FC<{navigate:(path:string)=>void;user:any}> = ({navigate,user})=>{
 const [client,setClient]=useState<any>(null),[websites,setWebsites]=useState<any[]>([]),[services,setServices]=useState<any[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const load=async()=>{
  setLoading(true);setError('');
  try{
   const [c,w,s]=await Promise.all([fetch('/api/portal/my-client'),fetch('/api/portal/websites'),fetch('/api/portal/my-services')]);
   for(const r of [c,w,s])if(!r.ok)throw new Error('Unable to load your client workspace. Please try again.');
   const [cd,wd,sd]=await Promise.all([c.json(),w.json(),s.json()]);
   setClient(cd.client);setWebsites(wd.websites||[]);setServices(sd.client_services||[]);
  }catch(e:any){setError(e.message);}finally{setLoading(false);}
 };
 useEffect(()=>{void load();},[]);
 if(loading)return <main className="mx-auto max-w-6xl px-4 py-8"><BrandLoader label="Loading your private workspace" fullScreen/></main>;
 return <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:py-10">
  <header className="flex flex-wrap items-end justify-between gap-4">
   <div><p className="text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">Your private workspace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Welcome, {client?.name||user?.name}</h1><p className="mt-2 text-sm text-slate-500">{client?.company||'Your business'} · Project overview</p></div>
   <button type="button" onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw size={15}/>Refresh</button>
  </header>
  {error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
  <section aria-label="Project summary" className="grid gap-4 sm:grid-cols-3">
   {[{title:'Project status',value:websites.length?'Website in preparation':'Awaiting website setup',icon:Briefcase,desc:'Progress from preparation to launch.'},{title:'Websites',value:String(websites.length),icon:Globe,desc:'Your website previews and published sites.'},{title:'Included services',value:String(services.length),icon:CheckCircle2,desc:'Services assigned to your project.'}].map(x=><article key={x.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><x.icon size={19} className="text-indigo-600"/><p className="mt-4 text-sm text-slate-500">{x.title}</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{x.value}</h2><p className="mt-2 text-xs leading-5 text-slate-500">{x.desc}</p></article>)}
  </section>
  <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
   <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Your project</p><h2 className="mt-1 text-xl font-semibold text-slate-950">Website workspace</h2></div><button type="button" onClick={()=>navigate('/website-editor')} className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-600 hover:text-indigo-700">Open workspace <ArrowUpRight size={15}/></button></div>
    {websites.length===0?<div className="mt-5 rounded-xl bg-slate-50 p-5"><p className="text-sm font-medium text-slate-800">Your website is not assigned yet</p><p className="mt-1 text-sm leading-6 text-slate-500">Your agency will add your website preview here when the project is ready for review.</p></div>:websites.map(w=><div key={w.id} className="mt-4 rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{w.name}</h3><p className="mt-1 text-xs text-slate-500">Website status: {w.status} · Review: {w.approval_status||'not started'}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">{w.status}</span></div><div className="mt-3 flex flex-wrap gap-4">{w.preview_url&&<a href={w.preview_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-indigo-600 hover:underline">Review website preview <ArrowUpRight size={14} className="inline"/></a>}{w.status==='active'&&<a href={'/site/'+w.slug} target="_blank" rel="noreferrer" className="text-sm font-medium text-indigo-600 hover:underline">View published website <ArrowUpRight size={14} className="inline"/></a>}</div></div>)}
   </article>
   <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold text-slate-950">Account & support</h2><button type="button" onClick={()=>navigate('/client-contracts')} className="mt-4 flex w-full items-center gap-2 rounded-xl border border-slate-200 p-3 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"><FileText size={16} className="text-indigo-600"/>Agreements and signed copies</button><h3 className="mt-5 font-semibold text-slate-950">Need assistance?</h3><p className="mt-2 text-sm leading-6 text-slate-500">For project questions or updates, contact the Novel Web Agency team using your registered email.</p><div className="mt-5 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><MessageCircle size={15} className="mt-0.5 shrink-0 text-indigo-600"/>Project updates and review requests will appear in this workspace.</div></aside>
  </section>
 </main>;
};
