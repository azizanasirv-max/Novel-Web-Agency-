import React,{useEffect,useState} from 'react';
import {FileText,Download,RefreshCw,Clock3,CheckCircle2} from 'lucide-react';
import {BrandLoader} from '../components/BrandLoader';

export const ClientContractsPage:React.FC<{navigate:(path:string)=>void}> = ({navigate})=>{
 const [contracts,setContracts]=useState<any[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const load=async()=>{
  setLoading(true);setError('');
  try{const r=await fetch('/api/contracts?scope=client');const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.message||'Unable to load your agreements.');setContracts(d.contracts||[]);}
  catch(e:any){setError(e.message||'Unable to load agreements.');}finally{setLoading(false);}
 };
 useEffect(()=>{void load();},[]);
 if(loading)return <main className="mx-auto max-w-4xl px-4 py-8"><BrandLoader label="Loading your agreements" fullScreen/></main>;
 return <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:py-10">
  <header><p className="text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">Your documents</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Agreements and signed copies</h1><p className="mt-2 text-sm leading-6 text-slate-500">View the status of your service agreements and download completed copies.</p></header>
  {error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}<button onClick={()=>void load()} className="ml-2 font-semibold underline">Retry</button></div>}
  {!contracts.length&&!error&&<div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">You do not have any agreements yet. Your agreement will appear here during onboarding.</div>}
  <section className="space-y-3" aria-label="Your agreements">{contracts.map(contract=>{
   const complete=String(contract.status||'').toLowerCase()==='completed';
   return <article key={contract.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex min-w-0 items-start gap-3"><span className="rounded-xl bg-indigo-50 p-3 text-indigo-600"><FileText size={19}/></span><div className="min-w-0"><h2 className="truncate font-semibold text-slate-950">{contract.title||'Service agreement'}</h2><p className="mt-1 text-xs text-slate-500">Created {contract.created_at?new Date(contract.created_at).toLocaleDateString():'—'}</p><p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">{complete?<CheckCircle2 size={14} className="text-emerald-600"/>:<Clock3 size={14}/>}Status: {contract.status||'pending'}</p></div></div>
    {complete?<a href={'/api/contracts/'+encodeURIComponent(contract.id)+'/pdf?scope=client'} className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"><Download size={15}/>Download signed PDF</a>:<span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">Awaiting signatures</span>}
   </article>;
  })}</section>
  <button type="button" onClick={()=>navigate('/portal')} className="text-sm font-semibold text-indigo-600 hover:underline">← Back to my workspace</button>
 </main>;
};
