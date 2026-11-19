import React,{useEffect,useState} from 'react';
import {ArrowRight,Mail,ShieldCheck,AlertCircle,RefreshCw} from 'lucide-react';
import {BrandLoader} from '../components/BrandLoader';

export const ClientLoginPage:React.FC<{navigate:(path:string)=>void;onLoginSuccess:(user:any)=>void}> = ({navigate,onLoginSuccess})=>{
 const [token,setToken]=useState('');
 const [verifying,setVerifying]=useState(false);
 const [error,setError]=useState('');
 const [verified,setVerified]=useState(false);

 useEffect(()=>{
  const query=new URLSearchParams(window.location.search);
  const fragment=new URLSearchParams(window.location.hash.replace(/^#/,'')); 
  const invitation=query.get('token')||fragment.get('token');
  if(invitation){
   // Keep the bearer token in component memory only. Remove it from browser
   // history immediately, but do not redeem it during page load: email
   // security scanners commonly follow links and execute page JavaScript.
   setToken(invitation);
   window.history.replaceState({},'','/client-login');
  }
 },[]);

 const verify=async()=>{
  if(!token||verifying||verified)return;
  setVerifying(true);setError('');
  try{
   const response=await fetch('/api/auth/verify-invitation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.message||data.error||'This client portal link is invalid or has been revoked.');
   if(data.user?.role!=='client')throw new Error('This invitation is not a client access link.');
   setVerified(true);
   onLoginSuccess(data.user);
   let destination='/portal';
   try{const onboarding=await fetch('/api/portal/onboarding');const state=onboarding.ok?await onboarding.json():null;const stage=state?.client?.onboarding_stage||'existing';if(stage!=='existing'&&stage!=='complete')destination='/welcome';}catch{}
   navigate(destination);
  }catch(e:any){setError(e.message||'Unable to verify your invitation.');}
  finally{setVerifying(false);}
 };

 if(verifying)return <BrandLoader label="Verifying your client portal access" fullScreen/>;
 return <main className="mx-auto flex min-h-[65vh] max-w-xl items-center px-4 py-12">
  <section className="w-full rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
   <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white"><ShieldCheck size={23}/></div>
   <h1 className="mt-5 text-center text-2xl font-semibold tracking-tight text-slate-950">Client portal sign-in</h1>
   <p className="mt-2 text-center text-sm leading-6 text-slate-600">Use your secure client portal link to sign in to your private workspace.</p>
   {error&&<div role="alert" className="mt-5 flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0"/>{error}</div>}
   {token?<button type="button" onClick={()=>void verify()} disabled={verifying||verified} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">{verifying?<RefreshCw size={16} className="animate-spin"/>:<>Continue securely <ArrowRight size={16}/></>}</button>:<div className="mt-6 rounded-xl bg-slate-50 p-4 text-sm text-slate-600"><Mail size={17} className="mb-2 text-slate-500"/><p className="font-medium text-slate-800">No invitation token found</p><p className="mt-1">Open the reusable client portal link sent by Novel Web Agency. It remains active until the agency replaces or revokes it.</p></div>}
   <button type="button" onClick={()=>navigate('/')} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Return to website</button>
  </section>
 </main>;
};
