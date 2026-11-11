import React,{useState} from 'react';
import {Mail,Lock,ArrowRight,AlertCircle,RefreshCw,ShieldCheck} from 'lucide-react';

interface LoginPageProps {navigate:(path:string)=>void;onLoginSuccess:(user:any)=>void;}
export const LoginPage:React.FC<LoginPageProps>=({navigate,onLoginSuccess})=>{
 const [email,setEmail]=useState('');const [password,setPassword]=useState('');const [loading,setLoading]=useState(false);const [error,setError]=useState('');
 const submit=async(event:React.FormEvent)=>{
  event.preventDefault();setLoading(true);setError('');
  try{
   const response=await fetch('/api/auth/admin-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.message||data.error||'Administrator sign-in failed.');
   if(data.user?.role!=='admin')throw new Error('This sign-in is restricted to the agency administrator.');
   onLoginSuccess(data.user);window.history.replaceState({},'','/admin');navigate('/admin');
  }catch(e:any){setError(e.message||'Sign-in failed.');}
  finally{setLoading(false);}
 };
 return <main className="mx-auto flex min-h-[68vh] max-w-xl items-center px-4 py-12">
  <section className="w-full rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
   <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white"><ShieldCheck size={23}/></div>
   <h1 className="mt-5 text-center text-2xl font-semibold tracking-tight text-slate-950">Administrator sign-in</h1>
   <p className="mt-2 text-center text-sm leading-6 text-slate-600">This secure sign-in is reserved for the Novel Web Agency administrator. Client accounts cannot authenticate here.</p>
   {error&&<div role="alert" className="mt-5 flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0"/>{error}</div>}
   <form onSubmit={submit} className="mt-7 space-y-4">
    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700" htmlFor="admin-email">Administrator email<div className="relative mt-2"><Mail className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input id="admin-email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-10 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"/></div></label>
    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700" htmlFor="admin-password">Password<div className="relative mt-2"><Lock className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input id="admin-password" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-10 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"/></div></label>
    <button disabled={loading||!email.trim()||!password} className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{loading?<RefreshCw size={16} className="animate-spin"/>:<>Sign in securely <ArrowRight size={16}/></>}</button>
   </form>
   <div className="mt-6 border-t border-slate-100 pt-5 text-center"><button onClick={()=>navigate('/client-login')} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Client portal sign-in <ArrowRight size={14} className="ml-1 inline"/></button></div>
  </section>
 </main>;
};
