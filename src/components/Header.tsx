import React from 'react';
import {Shield,Layout,LogOut,Sun,Moon,Lock,UserRound} from 'lucide-react';

interface HeaderProps {currentPath:string;navigate:(path:string)=>void;user:any|null;onLogout:()=>void;isDark:boolean;toggleDark:()=>void;}
export const Header:React.FC<HeaderProps>=({currentPath,navigate,user,onLogout,isDark,toggleDark})=>{
 const isClient=user?.role==='client';
 const isAdmin=user?.role==='admin';
 return <header className="sticky top-0 z-40 w-full border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
  <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
   <button type="button" onClick={()=>navigate(isClient?'/portal':'/')} className="flex min-w-0 items-center gap-3 text-left" aria-label="Novel Web Agency home">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">N</span>
    <span className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-white sm:text-lg">Novel Web <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600">Agency</span></span>
   </button>
   <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm font-medium md:flex">
    {!user&&<><button onClick={()=>navigate('/')} className="hover:text-indigo-600">Home</button><button onClick={()=>navigate('/client-login')} className="hover:text-indigo-600">Client portal</button><button onClick={()=>navigate('/admin-login')} className="hover:text-indigo-600">Administrator</button></>}
    {isClient&&<button onClick={()=>navigate('/portal')} className={`flex items-center gap-2 hover:text-indigo-600 ${currentPath==='/portal'?'text-indigo-600':''}`}><Layout size={16}/>My workspace</button>}
    {isAdmin&&<><button onClick={()=>navigate('/admin')} className="flex items-center gap-2 hover:text-indigo-600"><Shield size={16}/>Admin dashboard</button><button onClick={()=>navigate('/contracts')} className="hover:text-indigo-600">Contracts</button></>}
   </nav>
   <div className="flex shrink-0 items-center gap-2">
    <button type="button" onClick={toggleDark} aria-label={isDark?'Switch to light theme':'Switch to dark theme'} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">{isDark?<Sun size={17}/>:<Moon size={17}/>}</button>
    {user?<><span className="hidden max-w-[150px] truncate text-xs font-medium text-slate-600 dark:text-slate-300 sm:inline">{isClient?(user.name||'Client'): 'Agency administrator'}</span><button onClick={onLogout} className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200" aria-label="Sign out"><LogOut size={14}/><span className="hidden sm:inline">Sign out</span></button></>:<button onClick={()=>navigate('/client-login')} className="flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"><UserRound size={14}/>Client sign in</button>}
   </div>
  </div>
  {!user&&<div className="border-t border-slate-100 px-4 py-2 md:hidden dark:border-slate-800"><nav aria-label="Mobile navigation" className="mx-auto flex max-w-7xl items-center justify-between text-xs font-medium"><button onClick={()=>navigate('/')} className="py-1">Home</button><button onClick={()=>navigate('/client-login')} className="py-1">Client portal</button><button onClick={()=>navigate('/admin-login')} className="py-1">Administrator</button></nav></div>}
 </header>;
};
