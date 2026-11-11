import React,{useEffect,useState} from 'react';
import { SignWellSigningEmbed } from '../components/SignWellSigningEmbed';
import { BrandLoader } from '../components/BrandLoader';

type OnboardingData={client:any;contract:any};
const stages=['portfolio','business_info','contract','payment','onboarding','complete'];
const titles=['Portfolio','Business information','Agreement','Payment','Onboarding','Workspace'];
export const ClientCoordinatorPage:React.FC<{navigate:(path:string)=>void;user:any}> = ({navigate,user})=>{
 const [data,setData]=useState<OnboardingData|null>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [checkout,setCheckout]=useState<any>(null);
 const [checkoutLoader,setCheckoutLoader]=useState<'idle'|'loading'|'ready'|'error'>('idle');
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
  setBusy(true);setError('');setCheckout(null);setCheckoutLoader('loading');
  const controller=new AbortController();const timeout=window.setTimeout(()=>controller.abort(),15000);
  try{
   const r=await fetch('/api/portal/onboarding/checkout-intent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan_key:planKey}),signal:controller.signal});
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(d.message||'Checkout could not be prepared. Please retry.');
   if(!d.plan_id||!d.intent_id)throw new Error('Checkout configuration is incomplete. Please retry or contact the agency.');
   setCheckout(d);
  }catch(e:any){setCheckoutLoader('error');setError(e.name==='AbortError'?'Checkout setup timed out. Your account was not charged. Please retry.':e.message||'Could not prepare secure checkout.');}
  finally{window.clearTimeout(timeout);setBusy(false);}
 };
 useEffect(()=>{
  if(!checkout?.plan_id)return;
  let active=true;
  let timer:number|undefined;
  const existing=document.querySelector<HTMLScriptElement>('script[data-whop-checkout-loader]');
  const markReady=()=>{if(active){setCheckoutLoader('ready');if(timer)window.clearTimeout(timer);}};
  const markError=()=>{if(active){setCheckoutLoader('error');if(timer)window.clearTimeout(timer);}};
  if(existing?.dataset.loaded==='true'){markReady();return()=>{active=false;};}
  setCheckoutLoader('loading');
  let script=existing;
  if(!script){
   script=document.createElement('script');
   script.src='https://js.whop.com/static/checkout/loader.js';
   script.async=true;script.defer=true;script.dataset.whopCheckoutLoader='true';
   document.head.appendChild(script);
  }
  script.addEventListener('load',()=>{script!.dataset.loaded='true';markReady();},{once:true});
  script.addEventListener('error',markError,{once:true});
  timer=window.setTimeout(()=>{if(active&&script?.dataset.loaded!=='true')markError();},18000);
  return()=>{active=false;if(timer)window.clearTimeout(timer);};
 },[checkout?.plan_id]);
 useEffect(()=>{
  if(!checkout?.intent_id)return;
  let active=true;
  const poll=async()=>{
   try{const r=await fetch('/api/portal/onboarding/payment-status');const d=await r.json();if(active&&r.ok&&d.paid){setCheckout(null);setMessage('Payment verified by Whop. Your onboarding workspace is ready.');await load();}}
   catch{}
  };
  void poll();
  const timer=window.setInterval(()=>{void poll();},4000);
  return()=>{active=false;window.clearInterval(timer);};
 },[checkout?.intent_id]);
 const stage=data?.client?.onboarding_stage||'invited';
 const step=stage==='invited'?0:Math.max(0,stages.indexOf(stage));
 const saveProfile=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/business-profile',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not save business information.');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const createContract=async()=>{setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/contract',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not prepare the agreement.');setMessage('Your agreement is ready. Review it below and sign.');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const refreshContract=async()=>{if(!data?.contract?.id)return;setBusy(true);setError('');try{const r=await fetch('/api/contracts/'+encodeURIComponent(data.contract.id)+'/refresh',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not refresh signature status.');await load();if(d.status==='completed')setMessage('Both signatures are complete. Continue to the payment step.');}catch(e:any){setError(e.message);}finally{setBusy(false);}};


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
 return <main className="min-h-screen bg-white text-slate-950">
  <header className="border-b border-slate-100"><div className="max-w-5xl mx-auto px-5 py-5 flex justify-between items-center"><div className="font-bold tracking-tight">NOVEL WEB AGENCY</div><div className="text-xs text-slate-500">Private client onboarding</div></div></header>
  <div className={(stage==='contract'?'w-full max-w-[1500px] px-3 sm:px-5 lg:px-8':'max-w-4xl px-5')+' mx-auto py-6 sm:py-10'}>
   <div className="flex items-center justify-between text-xs text-slate-500 mb-3"><span>YOUR PROJECT SETUP</span><span>Step {Math.min(step+1,6)} of 6</span></div>
   <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mb-8"><div className="h-full bg-slate-900 transition-all" style={{width:((step+1)/6*100)+'%'}}/></div>
   <nav className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-10">{titles.map((t,i)=><div key={t} className={'text-[11px] border-b-2 pb-2 '+(i<=step?'border-slate-900 text-slate-950':'border-slate-100 text-slate-400')}>{i+1}. {t}</div>)}</nav>
   {error&&<div role="alert" className="mb-5 border border-red-200 bg-red-50 text-red-700 rounded-lg p-3 text-sm">{error}</div>}
   {message&&<div role="status" className="mb-5 border border-slate-200 bg-slate-50 rounded-lg p-3 text-sm">{message}</div>}
   {stage==='invited'||stage==='portfolio'?<section className="space-y-7">
    <div className="space-y-3"><p className="text-xs uppercase tracking-[.2em] text-slate-500">Welcome to Novel Web Agency</p><h1 className="text-4xl sm:text-5xl font-semibold tracking-tight max-w-3xl">A clear, professional website starts with a clear process.</h1><p className="text-slate-600 leading-7 max-w-2xl">We work with you through business discovery, agreement, payment, website production and your final review. This private space keeps each step and decision in one place.</p></div>
    <div className="grid sm:grid-cols-3 gap-4">{[['01','Discover','Tell us about your business and what the website needs to achieve.'],['02','Agree','Review the service agreement and sign electronically.'],['03','Build and review','We prepare your website, share a preview, and publish after your approval.']].map(x=><article key={x[0]} className="border border-slate-200 rounded-xl p-5"><div className="text-xs text-slate-400">{x[0]}</div><h2 className="font-semibold mt-3">{x[1]}</h2><p className="text-sm text-slate-600 mt-2 leading-6">{x[2]}</p></article>)}</div>
    <div className="pt-3"><button onClick={async()=>{setBusy(true);setError('');try{const r=await fetch('/api/portal/onboarding/portfolio-continue',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not continue.');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}} disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">Continue <span aria-hidden="true">→</span></button></div>
    </section>:null}
   {stage==='business_info'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 2 · Business discovery</p><h1 className="text-3xl font-semibold mt-2">Tell us about your business</h1><p className="text-sm text-slate-600 mt-2">This information will be used to prepare your agreement and plan the website.</p></div>
    <form onSubmit={saveProfile} className="grid sm:grid-cols-2 gap-4">
     {[['contact_name','Your full name'],['company','Business name'],['category','Business category'],['phone','Business phone'],['email','Business email'],['address','Business address'],['website','Current website (optional)']].map(([k,label])=><label key={k} className="text-sm font-medium">{label}<input required={!['website'].includes(k)} value={(profile as any)[k]} onChange={e=>setProfile(v=>({...v,[k]:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal outline-none focus:border-slate-500"/></label>)}
     <label className="sm:col-span-2 text-sm font-medium">Describe your business<textarea required minLength={20} rows={4} value={profile.about} onChange={e=>setProfile(v=>({...v,about:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>
     <label className="sm:col-span-2 text-sm font-medium">Main services or products (optional)<textarea rows={3} value={profile.services} onChange={e=>setProfile(v=>({...v,services:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>
     <div className="sm:col-span-2 pt-2"><button disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Saving…':'Save and continue →'}</button></div>
    </form></section>:null}
   {stage==='contract'?<section className="w-full min-w-0 space-y-5"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 3 · Service agreement</p><h1 className="text-3xl font-semibold mt-2">Review and sign your agreement</h1><p className="text-sm text-slate-600 mt-2">The agreement includes your submitted business details. Both you and Novel Web Agency must sign before continuing.</p></div>
    {!data.contract?<button disabled={busy} onClick={()=>void createContract()} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Preparing…':'Prepare agreement'}</button>:<div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">{data.contract.title}</h2><p className="text-xs text-slate-500">Status: {data.contract.status}</p></div><button disabled={busy} onClick={()=>void refreshContract()} className="border border-slate-200 rounded-lg px-4 py-2 text-sm">Refresh signature status</button></div>{data.contract.status==='completed'?<div className="rounded-xl bg-slate-50 border p-5"><p className="font-semibold">Agreement fully signed</p><p className="text-sm text-slate-600 mt-1">Both parties have completed the electronic agreement.</p><button disabled={busy} onClick={()=>void refreshContract()} className="mt-4 bg-slate-950 text-white rounded-lg px-5 py-3 text-sm font-semibold">{busy?'Checking…':'Continue to payment →'}</button></div>:data.contract.status==='partially_signed'?<div className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-2"><p className="font-semibold text-amber-950">Your signature has been recorded</p><p className="text-sm text-amber-900">The agency signature is still pending. You do not need to sign again. The agency must open its signing session from Admin → Contracts → Sign as agency. Once both signatures are complete, refresh the status here to continue.</p><button disabled={busy} onClick={()=>void refreshContract()} className="mt-2 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950">{busy?'Checking…':'Check signature status'}</button></div>:data.contract.client_signing_url?<SignWellSigningEmbed url={data.contract.client_signing_url} onCompleted={()=>{setMessage('Your signature was submitted. Checking the agreement status…');void refreshContract();}}/>:<p className="text-sm text-amber-700 border border-amber-200 rounded-lg p-4">SignWell did not return an embedded signing link. Contact the agency so the signing link can be checked.</p>}</div>}
   </section>:null}
   {stage==='payment'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 4 · Secure payment</p><h1 className="text-3xl font-semibold mt-2">Choose your website plan</h1><p className="text-sm text-slate-600 mt-2 max-w-2xl">Select one fixed-price option. Checkout is securely embedded below; your workspace advances only after Whop confirms the payment on the server.</p><div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="font-semibold text-amber-950">Temporary testing option</p><p className="mt-1 text-sm text-amber-900">Skip payment to test the remaining onboarding and workspace. This records a test skip, not a payment. Payment will be required when testing is finished.</p>{String(user?.email||data.client.contact_email||'').trim().toLowerCase()==='novelwebagency@gmail.com'&&<button type="button" disabled={busy} onClick={()=>void skipPaymentForTest()} className="mt-3 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-50">{busy?'Please wait…':'Skip payment for testing only'}</button>}</div></div>
    {!checkout?<div className="grid md:grid-cols-3 gap-4">
     {[{key:'setup',name:'Website Launch',price:'$499.99',period:'one-time',description:'Website design, development and launch setup.',items:['Website design and development','Publishing and launch setup','Initial project handover']},{key:'essential',name:'Essential Website Care',price:'$99.99',period:'per month',description:'Ongoing website care for your business.',items:['Routine website updates','Reasonable content corrections','Basic troubleshooting']},{key:'growth',name:'Growth Website Care',price:'$149.99',period:'per month',description:'Expanded ongoing website care.',items:['Ongoing website maintenance','Content corrections and support','Troubleshooting and upkeep']}].map(plan=><article key={plan.key} className="rounded-2xl border border-slate-200 p-5 flex flex-col"><p className="text-sm font-semibold">{plan.name}</p><div className="mt-4"><span className="text-3xl font-semibold">{plan.price}</span><span className="text-sm text-slate-500 ml-2">{plan.period}</span></div><p className="text-sm text-slate-600 mt-3 min-h-10">{plan.description}</p><ul className="space-y-2 mt-5 text-sm text-slate-700 flex-1">{plan.items.map(item=><li key={item}>✓ {item}</li>)}</ul><button disabled={busy} onClick={()=>void startCheckout(plan.key)} className="mt-6 w-full rounded-lg bg-slate-950 text-white px-4 py-3 text-sm font-semibold">{busy?'Preparing…':'Continue to secure checkout'}</button></article>)}
    </div>:<div className="mx-auto w-full max-w-3xl space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"><div className="flex items-center justify-between gap-3"><div><p className="font-semibold">Secure Whop checkout</p><p className="text-xs text-slate-500">This checkout is linked to your client account and selected plan.</p></div><button onClick={()=>setCheckout(null)} className="text-sm underline">Change plan</button></div><div className="min-h-[560px]">
      {checkoutLoader==='loading'&&<div className="py-6"><BrandLoader label="Loading secure Whop checkout"/></div>}
      {checkoutLoader==='error'&&<div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Checkout could not load</p><p className="mt-1">Your account has not been charged. You can retry loading the checkout.</p><button type="button" onClick={()=>{const script=document.querySelector<HTMLScriptElement>('script[data-whop-checkout-loader]');if(script&&!script.dataset.loaded)script.remove();setCheckoutLoader('loading');const retry=document.createElement('script');retry.src='https://js.whop.com/static/checkout/loader.js';retry.async=true;retry.defer=true;retry.dataset.whopCheckoutLoader='true';retry.addEventListener('load',()=>{retry.dataset.loaded='true';setCheckoutLoader('ready');},{once:true});retry.addEventListener('error',()=>setCheckoutLoader('error'),{once:true});document.head.appendChild(retry);}} className="mt-3 rounded-lg bg-amber-900 px-4 py-2 font-semibold text-white">Retry checkout</button></div>}
      <div key={checkout.plan_id} className="whop-checkout-embed min-h-[560px] w-full" data-whop-checkout-plan-id={checkout.plan_id} data-whop-checkout-theme="light" data-whop-checkout-prefill-email={checkout.customer?.email||user?.email} data-whop-checkout-prefill-name={checkout.customer?.name||user?.name}/>
     </div><p className="text-xs text-slate-500">After paying, keep this page open. It will update automatically when Whop verifies the transaction. Checkout intent expires at {new Date(checkout.expires_at).toLocaleTimeString()}.</p></div>}
   </section>:null}
   {stage==='onboarding'?<section className="space-y-5"><p className="text-xs uppercase tracking-wider text-slate-500">Step 5 · Project onboarding</p><h1 className="text-3xl font-semibold">Prepare your website materials</h1><p className="text-sm text-slate-600">Share any available brand assets and the main outcome you want from your website. You can update these later.</p><form onSubmit={complete} className="space-y-4 max-w-2xl">
    {[['logo_url','Logo or brand file URL'],['brand_assets','Brand colours, photos or other assets'],['website_goals','What should the website help you achieve?'],['additional_notes','Anything else we should know?']].map(([k,l])=><label key={k} className="block text-sm font-medium">{l}<textarea rows={2} value={(extra as any)[k]} onChange={e=>setExtra(v=>({...v,[k]:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>)}
    <button disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Saving…':'Finish onboarding and open dashboard →'}</button></form></section>:null}
  </div>
 </main>;
};
