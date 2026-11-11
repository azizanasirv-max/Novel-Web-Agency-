import React,{useEffect,useState} from 'react';
import { BrandLoader } from '../components/BrandLoader';

type OnboardingData={client:any};
const stages=['portfolio','business_info','payment','onboarding','complete'];
const titles=['Portfolio','Business information','Payment','Onboarding','Workspace'];
export const ClientCoordinatorPage:React.FC<{navigate:(path:string)=>void;user:any}> = ({navigate,user})=>{
 const [data,setData]=useState<OnboardingData|null>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [checkout,setCheckout]=useState<any>(null);
 const [checkoutLoader,setCheckoutLoader]=useState<'idle'|'loading'|'ready'|'error'>('idle');
 const [checkoutRetry,setCheckoutRetry]=useState(0);
 const [diagnostics,setDiagnostics]=useState<any[]>(()=>{try{return JSON.parse(sessionStorage.getItem('nwa_checkout_diagnostics')||'[]');}catch{return [];}});
 const addDiagnostic=(event:string,details:Record<string,any>={})=>setDiagnostics(prev=>[...prev,{time:new Date().toISOString(),event,details}].slice(-150));
 const copyDiagnostics=async()=>{const report={generated_at:new Date().toISOString(),app:'Novel Web Agency client checkout',user_agent:navigator.userAgent,entries:diagnostics};try{await navigator.clipboard.writeText(JSON.stringify(report,null,2));setMessage('Checkout diagnostic log copied. Paste it into your support conversation.');}catch{setError('Clipboard unavailable. Copy the visible log manually.');}};
 useEffect(()=>{try{sessionStorage.setItem('nwa_checkout_diagnostics',JSON.stringify(diagnostics));}catch{}},[diagnostics]);
 useEffect(()=>{const onError=(e:ErrorEvent)=>addDiagnostic('browser_error',{message:e.message,source:e.filename?new URL(e.filename,location.href).pathname:'',line:e.lineno||null});const onReject=(e:PromiseRejectionEvent)=>addDiagnostic('unhandled_promise_rejection',{reason:String(e.reason?.message||e.reason||'unknown').slice(0,500)});window.addEventListener('error',onError);window.addEventListener('unhandledrejection',onReject);return()=>{window.removeEventListener('error',onError);window.removeEventListener('unhandledrejection',onReject);};},[]);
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
  addDiagnostic('checkout_start_requested',{plan_key:planKey});
  setBusy(true);setError('');setCheckout(null);setCheckoutLoader('loading');
  const controller=new AbortController();const timeout=window.setTimeout(()=>controller.abort(),15000);
  try{
   const r=await fetch('/api/portal/onboarding/checkout-intent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan_key:planKey}),signal:controller.signal});
   const d=await r.json().catch(()=>({}));
   addDiagnostic('checkout_intent_response',{http_status:r.status,ok:r.ok,error:d.message||d.error||null,plan_id:d.plan_id||null,intent_id_present:!!d.intent_id,expires_at:d.expires_at||null});
   if(!r.ok)throw new Error(d.message||'Checkout could not be prepared. Please retry.');
   if(!d.plan_id||!d.intent_id)throw new Error('Checkout configuration is incomplete. Please retry or contact the agency.');
   setCheckout(d);
  }catch(e:any){addDiagnostic('checkout_intent_exception',{name:e.name||'Error',message:String(e.message||e).slice(0,500)});setCheckoutLoader('error');setError(e.name==='AbortError'?'Checkout setup timed out. Your account was not charged. Please retry.':e.message||'Could not prepare secure checkout.');}
  finally{window.clearTimeout(timeout);setBusy(false);}
 };
 useEffect(()=>{
  if(!checkout?.plan_id)return;
  let active=true;
  let timer:number|undefined;
  const existing=document.querySelector<HTMLScriptElement>('script[data-whop-checkout-loader]');
  const markReady=()=>{if(active){setCheckoutLoader('ready');if(timer)window.clearTimeout(timer);}};
  const markError=()=>{if(active){setCheckoutLoader('error');if(timer)window.clearTimeout(timer);}};
  if(existing?.dataset.loaded==='true'){addDiagnostic('whop_loader_already_loaded');markReady();return()=>{active=false;};}
  setCheckoutLoader('loading');
  let script=existing;
  if(!script){
   script=document.createElement('script');
   script.src='https://js.whop.com/static/checkout/loader.js';
   script.async=true;script.defer=true;script.dataset.whopCheckoutLoader='true';
   document.head.appendChild(script);
  }
  addDiagnostic('whop_loader_requested',{src:new URL(script.src).origin+new URL(script.src).pathname,existing:!!existing});
  script.addEventListener('load',()=>{script!.dataset.loaded='true';addDiagnostic('whop_loader_loaded');markReady();},{once:true});
  script.addEventListener('error',()=>{addDiagnostic('whop_loader_script_error');markError();},{once:true});
  timer=window.setTimeout(()=>{if(active&&script?.dataset.loaded!=='true'){addDiagnostic('whop_loader_timeout',{timeout_ms:18000});markError();}},18000);
  return()=>{active=false;if(timer)window.clearTimeout(timer);};
 },[checkout?.plan_id,checkoutRetry]);
 useEffect(()=>{
  if(!checkout?.intent_id)return;
  let active=true;
  const poll=async()=>{
   try{const r=await fetch('/api/portal/onboarding/payment-status');const d=await r.json();if(!r.ok)addDiagnostic('payment_status_http_error',{http_status:r.status,error:d.message||d.error||null});if(active&&r.ok&&d.paid){addDiagnostic('payment_status_paid');setCheckout(null);setMessage('Payment verified by Whop. Your onboarding workspace is ready.');await load();}}
   catch(e:any){addDiagnostic('payment_status_network_error',{message:String(e.message||e).slice(0,300)});}
  };
  void poll();
  const timer=window.setInterval(()=>{void poll();},4000);
  return()=>{active=false;window.clearInterval(timer);};
 },[checkout?.intent_id]);
 const stage=data?.client?.onboarding_stage||'invited';
 const step=stage==='invited'?0:Math.max(0,stages.indexOf(stage));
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
 return <main className="min-h-screen bg-white text-slate-950">
  <header className="border-b border-slate-100"><div className="max-w-5xl mx-auto px-5 py-5 flex justify-between items-center"><div className="font-bold tracking-tight">NOVEL WEB AGENCY</div><div className="text-xs text-slate-500">Private client onboarding</div></div></header>
  <div className={'max-w-4xl px-5'+' mx-auto py-6 sm:py-10'}>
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
   {stage==='payment'?<section className="space-y-6"><div><p className="text-xs uppercase tracking-wider text-slate-500">Step 3 · Secure payment</p><h1 className="text-3xl font-semibold mt-2">Choose your website plan</h1><p className="text-sm text-slate-600 mt-2 max-w-2xl">Select one fixed-price option. Checkout is securely embedded below; your workspace advances only after Whop confirms the payment on the server.</p><div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="font-semibold text-amber-950">Temporary testing option</p><p className="mt-1 text-sm text-amber-900">Skip payment to test the remaining onboarding and workspace. This records a test skip, not a payment. Payment will be required when testing is finished.</p>{String(user?.email||data.client.contact_email||'').trim().toLowerCase()==='novelwebagency@gmail.com'&&<button type="button" disabled={busy} onClick={()=>void skipPaymentForTest()} className="mt-3 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-50">{busy?'Please wait…':'Skip payment for testing only'}</button>}</div></div>
    {!checkout?<div className="grid md:grid-cols-3 gap-4">
     {[{key:'setup',name:'Website Launch',price:'$499.99',period:'one-time',description:'Website design, development and launch setup.',items:['Website design and development','Publishing and launch setup','Initial project handover']},{key:'essential',name:'Essential Website Care',price:'$99.99',period:'per month',description:'Ongoing website care for your business.',items:['Routine website updates','Reasonable content corrections','Basic troubleshooting']},{key:'growth',name:'Growth Website Care',price:'$149.99',period:'per month',description:'Expanded ongoing website care.',items:['Ongoing website maintenance','Content corrections and support','Troubleshooting and upkeep']}].map(plan=><article key={plan.key} className="rounded-2xl border border-slate-200 p-5 flex flex-col"><p className="text-sm font-semibold">{plan.name}</p><div className="mt-4"><span className="text-3xl font-semibold">{plan.price}</span><span className="text-sm text-slate-500 ml-2">{plan.period}</span></div><p className="text-sm text-slate-600 mt-3 min-h-10">{plan.description}</p><ul className="space-y-2 mt-5 text-sm text-slate-700 flex-1">{plan.items.map(item=><li key={item}>✓ {item}</li>)}</ul><button disabled={busy} onClick={()=>void startCheckout(plan.key)} className="mt-6 w-full rounded-lg bg-slate-950 text-white px-4 py-3 text-sm font-semibold">{busy?'Preparing…':'Continue to secure checkout'}</button></article>)}
    </div>:<div className="mx-auto w-full max-w-3xl space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"><div className="flex items-center justify-between gap-3"><div><p className="font-semibold">Secure Whop checkout</p><p className="text-xs text-slate-500">This checkout is linked to your client account and selected plan.</p></div><button onClick={()=>setCheckout(null)} className="text-sm underline">Change plan</button></div><div className="min-h-[560px]">
      {checkoutLoader==='loading'&&<div className="py-6"><BrandLoader label="Loading secure Whop checkout"/></div>}
      {checkoutLoader==='error'&&<div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Checkout could not load</p><p className="mt-1">Your account has not been charged. You can retry loading the checkout.</p><button type="button" onClick={()=>{const script=document.querySelector<HTMLScriptElement>('script[data-whop-checkout-loader]');if(script&&!script.dataset.loaded)script.remove();setCheckoutLoader('loading');setCheckoutRetry(v=>v+1);}} className="mt-3 rounded-lg bg-amber-900 px-4 py-2 font-semibold text-white">Retry checkout</button></div>}
      <div key={checkout.plan_id} ref={(node)=>{if(!node||node.dataset.diagnosticObserved===checkout.plan_id)return;node.dataset.diagnosticObserved=checkout.plan_id;addDiagnostic("whop_embed_mounted",{plan_id:checkout.plan_id,intent_id_present:!!checkout.intent_id});const observer=new MutationObserver(()=>{const origins=Array.from(node.querySelectorAll("iframe")).map((frame:any)=>{try{return new URL(frame.src).origin;}catch{return "unavailable";}});const visible=(node.innerText||"").trim().replace(/\s+/g," ").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[email redacted]").replace(/\b(?:\+?\d[\d\s().-]{7,}\d)\b/g,"[number redacted]").replace(/\b\d{12,19}\b/g,"[card-like number redacted]").slice(0,350);const sig=JSON.stringify({iframe_origins:origins,visible_text:visible,child_count:node.childElementCount});if(node.dataset.lastDiagnosticSignature!==sig){node.dataset.lastDiagnosticSignature=sig;addDiagnostic("whop_embed_dom_update",{iframe_origins:origins,visible_text:visible,child_count:node.childElementCount});}});observer.observe(node,{childList:true,subtree:true,attributes:true,characterData:true});}} className="whop-checkout-embed min-h-[560px] w-full" data-whop-checkout-plan-id={checkout.plan_id} data-whop-checkout-theme="light" data-whop-checkout-prefill-email={checkout.customer?.email||user?.email} data-whop-checkout-prefill-name={checkout.customer?.name||user?.name}/>
     </div><p className="text-xs text-slate-500">After paying, keep this page open. It will update automatically when Whop verifies the transaction. Checkout intent expires at {new Date(checkout.expires_at).toLocaleTimeString()}.</p></div>}
    <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
     <summary className="cursor-pointer text-sm font-semibold">Checkout diagnostics · {diagnostics.length} events</summary>
     <p className="mt-2 text-xs leading-5 text-slate-600">Log includes checkout API responses, Whop loader events, embedded checkout DOM changes and payment-status errors. It excludes login tokens, cookies and card data.</p>
     <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={()=>void copyDiagnostics()} className="rounded-lg bg-slate-950 px-4 py-2 text-xs font-semibold text-white">Copy diagnostic log</button><button type="button" onClick={()=>{setDiagnostics([]);try{sessionStorage.removeItem("nwa_checkout_diagnostics");}catch{}}} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs">Clear log</button></div>
     <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-3 text-[10px] leading-4 text-slate-700">{JSON.stringify(diagnostics,null,2)}</pre>
    </details>
   </section>:null}
   {stage==='onboarding'?<section className="space-y-5"><p className="text-xs uppercase tracking-wider text-slate-500">Step 4 · Project onboarding</p><h1 className="text-3xl font-semibold">Prepare your website materials</h1><p className="text-sm text-slate-600">Share any available brand assets and the main outcome you want from your website. You can update these later.</p><form onSubmit={complete} className="space-y-4 max-w-2xl">
    {[['logo_url','Logo or brand file URL'],['brand_assets','Brand colours, photos or other assets'],['website_goals','What should the website help you achieve?'],['additional_notes','Anything else we should know?']].map(([k,l])=><label key={k} className="block text-sm font-medium">{l}<textarea rows={2} value={(extra as any)[k]} onChange={e=>setExtra(v=>({...v,[k]:e.target.value}))} className="mt-2 w-full border border-slate-200 rounded-lg p-3 text-sm font-normal"/></label>)}
    <button disabled={busy} className="bg-slate-950 text-white rounded-lg px-6 py-3 text-sm font-semibold">{busy?'Saving…':'Finish onboarding and open dashboard →'}</button></form></section>:null}
  </div>
 </main>;
};
