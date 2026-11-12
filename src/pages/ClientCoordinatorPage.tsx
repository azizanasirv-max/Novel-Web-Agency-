import React,{useEffect,useState} from 'react';
import { BrandLoader } from '../components/BrandLoader';
import { WorkspaceShell } from '../components/WorkspaceShell';
import { ClipboardList, FileText, CreditCard, CheckCircle2, LayoutDashboard } from 'lucide-react';

type OnboardingData={client:any};
const stages=['portfolio','business_info','contract','payment','onboarding','complete'];
const titles=['Portfolio','Business information','Contract','Payment','Onboarding','Workspace'];
export const ClientCoordinatorPage:React.FC<{navigate:(path:string)=>void;user:any;onLogout?:()=>void}> = ({navigate,user,onLogout})=>{
 const [data,setData]=useState<OnboardingData|null>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [checkoutPlanKey,setCheckoutPlanKey]=useState('');
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [profile,setProfile]=useState({contact_name:user?.name||'',company:'',category:'',phone:'',email:user?.email||'',address:'',about:'',services:'',website:''});
 const [extra,setExtra]=useState({logo_url:'',brand_assets:'',website_goals:'',additional_notes:''});
 const load=async()=>{
  setLoading(true);setError('');
  try{const r=await fetch('/api/portal/onboarding');const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not load onboarding.');setData(d);
   const p=d.client.profile||{};setProfile(v=>({...v,contact_name:p.contact_name||d.client.name||v.contact_name,company:p.company||d.client.company||'',category:p.category||'',phone:p.phone||'',email:p.email||d.client.contact_email||v.email,address:p.address||'',about:p.about||'',services:p.services||'',website:p.website||''}));
   setExtra({logo_url:p.logo_url||'',brand_assets:p.brand_assets||'',website_goals:p.website_goals||'',additional_notes:p.additional_notes||''});
  }catch(e:any){setError(e.message);}finally{setLoading(false);}
 };
 useEffect(()=>{void load();},[]);
 const startCheckout=async(planKey:string)=>{
  setBusy(true);setError('');
  const controller=new AbortController();const timeout=window.setTimeout(()=>controller.abort(),15000);
  try{
   const r=await fetch('/api/portal/onboarding/checkout-intent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan_key:planKey}),signal:controller.signal});
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(d.message||'Checkout could not be prepared. Please retry.');
   if(!d.intent_id||!d.checkout_url||!/^https:\/\/whop\.com\/checkout\/(?:plan_|ch_)[A-Za-z0-9]+\/?$/.test(d.checkout_url))throw new Error('The hosted checkout link is not configured correctly. Please contact the agency.');
   window.location.assign(d.checkout_url);
  }catch(e:any){setError(e.name==='AbortError'?'Checkout setup timed out. Your account was not charged. Please retry.':e.message||'Could not prepare secure checkout.');setBusy(false);}
  finally{window.clearTimeout(timeout);}
 };
 useEffect(()=>{
  if(new URLSearchParams(window.location.search).get('payment_return')!=='1')return;
  let active=true;let attempts=0;
  setMessage('You have returned from Whop. We are verifying the payment with the payment provider.');
  const check=async()=>{
   attempts++;
   try{
    const r=await fetch('/api/portal/onboarding/payment-status');const d=await r.json();
    if(!active)return;
    if(r.ok&&d.paid){
     setMessage('Payment verified successfully. Your project onboarding is ready.');
     await load();
     window.history.replaceState({},'', '/welcome');
     active=false;
    }else if(attempts>=20){
     setMessage('Your return was received, but payment verification is still pending. Do not pay again. Refresh this page shortly or contact the agency if the status does not update.');
     window.history.replaceState({},'', '/welcome');
     active=false;
    }
   }catch{
    if(attempts>=20&&active){setMessage('We could not confirm payment yet. Do not pay again; refresh shortly while Whop sends its payment confirmation.');window.history.replaceState({},'', '/welcome');active=false;}
   }
  };
  void check();
  const timer=window.setInterval(()=>{if(active)void check();else window.clearInterval(timer);},3000);
  return()=>{active=false;window.clearInterval(timer);};
 },[]);
 const stage=data?.client?.onboarding_stage||'invited';
 const step=stage==='invited'?0:stage==='contract_hold'?2:Math.max(0,stages.indexOf(stage));

 const openContract=()=>{
  const url=data?.client?.contract?.manual_signing_url;
  if(!url)return;
  window.open(url,'_blank','noopener,noreferrer');
  void fetch('/api/portal/onboarding/contract/open',{method:'POST'}).catch(()=>{});
 };
 const returnFromContract=async()=>{
  setBusy(true);setError('');
  try{const r=await fetch('/api/portal/onboarding/contract/return',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not record your return.');setMessage('Return recorded. You may continue to payment. The agency will review the signed agreement separately.');await load();}
  catch(e:any){setError(e.message||'Could not continue.');}finally{setBusy(false);}
 };
 const saveProfile=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/business-profile',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not save business information.');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}};



 const skipPaymentForTest=async()=>{
  setBusy(true);setError('');
  try{
   const r=await fetch('/api/portal/onboarding/payment-skip',{method:'POST'});
   const d=await r.json();
   if(!r.ok)throw new Error(d.message||'Could not skip payment for this test.');
   setMessage('Payment skipped for testing only. No payment was made.');
   await load();
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 };
 const complete=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(extra)});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not finish onboarding.');navigate('/portal');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 if(loading)return <div className="min-h-screen bg-white"><BrandLoader label="Preparing your private client workspace" fullScreen/></div>;
 if(!data)return <div className="min-h-screen bg-white p-8 text-center"><p>{error||'Unable to load onboarding.'}</p><button onClick={()=>void load()} className="mt-4 underline">Try again</button></div>;
 if(stage==='existing'||stage==='complete'){navigate('/portal');return null;}
 return <WorkspaceShell mode="client" user={user} onLogout={onLogout} activeSection={stage==='invited'?'portfolio':stage==='contract_hold'?'contract':stage} items={[
  {id:'portfolio',label:'Welcome',icon:LayoutDashboard},
  {id:'business_info',label:'Business profile',icon:ClipboardList},
  {id:'contract',label:'Agreement',icon:FileText},
  {id:'payment',label:'Payment',icon:CreditCard},
  {id:'onboarding',label:'Project setup',icon:CheckCircle2}
]} onSelect={(id)=>{if(id!==(stage==='invited'?'portfolio':stage==='contract_hold'?'contract':stage))setMessage('Complete the current onboarding step to unlock the next step.');}}>
  <div className="max-w-4xl mx-auto py-2 sm:py-5">
   <div className="flex items-center justify-between text-xs text-slate-500 mb-3"><span>YOUR PROJECT SETUP</span><span>Step {Math.min(step+1,6)} of 6</span></div>
   <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mb-8"><div className="h-full bg-slate-900 transition-all" style={{width:((step+1)/6*100)+'%'}}/></div>
   <nav className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-10">{titles.map((t,i)=><div key={t} className={'text-[11px] border-b-2 pb-2 '+(i<=step?'border-slate-900 text-slate-950':'border-slate-100 text-slate-400')}>{i+1}. {t}</div>)}</nav>
   {error&&<div role="alert" className="mb-5 border border-red-200 bg-red-50 text-red-700 rounded-lg p-3 text-sm">{error}</div>}
   {message&&<div role="status" className="mb-5 border border-slate-200 bg-slate-50 rounded-lg p-3 text-sm">{message}</div>}
   {stage==='invited'||stage==='portfolio'?<section className="space-y-7">
    <div className="space-y-3"><p className="text-xs uppercase tracking-[.2em] text-slate-500">Welcome to Novel Web Agency</p><h1 className="text-4xl sm:text-5xl font-semibold tracking-tight max-w-3xl">A clear, professional website starts with a clear process.</h1><p className="text-slate-600 leading-7 max-w-2xl">We work with you through business discovery, payment, website production and your final review. This private space keeps each step and decision in one place.</p></div>
    <div className="grid sm:grid-cols-3 gap-4">{[['01','Discover','Tell us about your business and what the website needs to achieve.'],['02','Choose your plan','Select the website service that fits your needs.'],['03','Build and review','We prepare your website, share a preview, and publish after your approval.']].map(x=><article key={x[0]} className="border border-slate-200 rounded-xl p-5"><div className="text-xs text-slate-400">{x[0]}</div><h2 className="font-semibold mt-3">{x[1]}</h2><p className="text-sm text-slate-600 mt-2 leading-6">{x[2]}</p></article>)}</div>
    <div className="pt-3"><button onClick={async()=>{setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/portfolio-continue',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not continue.');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}} disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">Continue <span aria-hidden="true">→</span></button></div>
    </section>:null}
   {stage==='business_info'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 2 · Business discovery</p><h1 className="text-3xl font-semibold mt-2">Tell us about your business</h1><p className="text-sm text-slate-600 mt-2">This information will be used to prepare your website project.</p></div>
    <form onSubmit={saveProfile} className="grid sm:grid-cols-2 gap-4">
     {[['contact_name','Your full name'],['company','Business name'],['category','Business category'],['phone','Business phone'],['email','Business email'],['address','Business address'],['website','Current website (optional)']].map(([k,label])=><label key={k} className="text-sm font-medium">{label}<input required={!['website'].includes(k)} value={(profile as any)[k]} onChange={e=>setProfile(v=>({...v,[k]:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal outline-none focus:border-slate-500"/></label>)}
     <label className="sm:col-span-2 text-sm font-medium">Describe your business<textarea required minLength={20} rows={4} value={profile.about} onChange={e=>setProfile(v=>({...v,about:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>
     <label className="sm:col-span-2 text-sm font-medium">Main services or products (optional)<textarea rows={3} value={profile.services} onChange={e=>setProfile(v=>({...v,services:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>
     <div className="sm:col-span-2 pt-2"><button disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Saving…':'Save and continue →'}</button></div>
    </form></section>:null}

   {stage==='contract'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 3 · Agreement</p><h1 className="text-3xl font-semibold mt-2">Review and sign your agreement</h1><p className="text-sm text-slate-600 mt-2 max-w-2xl">Your agreement opens in a separate browser tab. Complete signing there, then return to this page and select “I've signed — continue”. You can proceed to payment while the agency reviews the completed document.</p></div>
    {data.client.contract?.contract_hold?<div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Your contract is temporarily on hold. Please contact Novel Web Agency.</div>:data.client.contract?.manual_signing_url?<div className="rounded-xl border border-slate-200 p-5 space-y-4"><div><p className="font-semibold">{data.client.contract.title||'Website Services Agreement'}</p><p className="text-xs text-slate-500 mt-1">Private signing link assigned to your account.</p></div><button type="button" onClick={openContract} className="rounded-lg bg-slate-950 px-5 py-3 text-sm font-semibold text-white">Open secure signing page ↗</button><p className="text-xs text-slate-500">Keep this NexusWeb tab open. After signing, return here.</p><button type="button" disabled={busy} onClick={()=>void returnFromContract()} className="rounded-lg border border-slate-300 px-5 py-3 text-sm font-semibold disabled:opacity-50">{busy?'Recording…':"I've signed — continue to payment →"}</button></div>:<div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your individual contract link is not assigned yet. Payment will become available once the agency assigns it.</div>}
   </section>:null}
   {stage==='contract_hold'?<section className="space-y-4"><p className="text-xs uppercase tracking-wider text-rose-600">Contract review required</p><h1 className="text-3xl font-semibold">Your next step is temporarily paused</h1><p className="text-sm text-slate-600">The agency has paused progress while reviewing your agreement. Contact Novel Web Agency if you need to correct or replace your signature.</p></section>:null}
   {stage==='payment'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 3 · Secure payment</p><h1 className="text-3xl font-semibold mt-2">Choose your website plan</h1><p className="text-sm text-slate-600 mt-2 max-w-2xl">Select a service plan. You will complete payment on Whop's secure hosted checkout page and return here afterward. Use the same email address as your client portal account so we can match your payment.</p><div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="font-semibold text-amber-950">Temporary testing option</p><p className="mt-1 text-sm text-amber-900">Skip payment to test the remaining onboarding and workspace. This records a test skip, not a payment. Payment will be required when testing is finished.</p>{String(user?.email||data.client.contact_email||'').trim().toLowerCase()==='novelwebagency@gmail.com'&&<button type="button" disabled={busy} onClick={()=>void skipPaymentForTest()} className="mt-3 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-50">{busy?'Please wait…':'Skip payment for testing only'}</button>}</div></div>
    <div className="grid md:grid-cols-3 gap-4">
     {[{key:'setup',name:'Website Launch',price:'$499.99',period:'one-time',description:'Website design, development and launch setup.',items:['Website design and development','Publishing and launch setup','Initial project handover']},{key:'growth',name:'Growth Website Care',price:'$149.99',period:'per month',description:'Expanded ongoing website care.',items:['Ongoing website maintenance','Content corrections and support','Troubleshooting and upkeep']},{key:'essential',name:'Essential Website Care',price:'$99.99',period:'per month',description:'Ongoing website care for your business.',items:['Routine website updates','Reasonable content corrections','Basic troubleshooting']}].map(plan=><article key={plan.key} className="rounded-2xl border border-slate-200 p-5 flex flex-col"><p className="text-sm font-semibold">{plan.name}</p><div className="mt-4"><span className="text-3xl font-semibold">{plan.price}</span><span className="text-sm text-slate-500 ml-2">{plan.period}</span></div><p className="text-sm text-slate-600 mt-3 min-h-10">{plan.description}</p><ul className="space-y-2 mt-5 text-sm text-slate-700 flex-1">{plan.items.map(item=><li key={item}>✓ {item}</li>)}</ul><button disabled={busy} onClick={()=>void startCheckout(plan.key)} className="mt-6 w-full rounded-lg bg-slate-950 text-white px-4 py-3 text-sm font-semibold">{checkoutPlanKey===plan.key?'Preparing selected plan…':'Continue to secure checkout'}</button></article>)}
    </div>
   </section>:null}
   {stage==='onboarding'?<section className="space-y-5"><p className="text-xs uppercase tracking-wider text-slate-500">Step 4 · Project onboarding</p><h1 className="text-3xl font-semibold">Prepare your website materials</h1><p className="text-sm text-slate-600">Share any available brand assets and the main outcome you want from your website. You can update these later.</p><form onSubmit={complete} className="space-y-4 max-w-2xl">
    {[['logo_url','Logo or brand file URL'],['brand_assets','Brand colours, photos or other assets'],['website_goals','What should the website help you achieve?'],['additional_notes','Anything else we should know?']].map(([k,l])=><label key={k} className="block text-sm font-medium">{l}<textarea rows={2} value={(extra as any)[k]} onChange={e=>setExtra(v=>({...v,[k]:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>)}
    <button disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Saving…':'Finish onboarding and open dashboard →'}</button></form></section>:null}
  </div>
 </WorkspaceShell>;
};
