import React from 'react';
import { Shield, Layout, LogOut, Sun, Moon, UserRound, ArrowUpRight } from 'lucide-react';

interface HeaderProps {currentPath:string;navigate:(path:string)=>void;user:any|null;onLogout:()=>void;isDark:boolean;toggleDark:()=>void;}
export const Header:React.FC<HeaderProps>=({currentPath,navigate,user,onLogout,isDark,toggleDark})=>{
 const isClient=user?.role==='client';
 const isAdmin=user?.role==='admin';
 return <header className="nwa-site-header">
  <div className="nwa-header-inner">
   <button type="button" onClick={()=>navigate(isClient?'/portal':'/')} className="nwa-header-brand" aria-label="Novel Web Agency home">
    <span className="nwa-header-mark">N</span><span className="nwa-header-name">NOVEL WEB <b>AGENCY</b><small>WEBSITES & DIGITAL SERVICES</small></span>
   </button>
   <nav aria-label="Main navigation" className="nwa-header-nav">
    {!user&&<><button onClick={()=>navigate('/')} className={currentPath==='/'?'is-active':''}>Home</button><a href="#services">Services</a><button onClick={()=>navigate('/client-login')}>Client portal</button><button onClick={()=>navigate('/admin-login')} className={currentPath==='/admin-login'?'is-active':''}><Shield size={14}/> Admin</button></>}
    {isClient&&<button onClick={()=>navigate('/portal')} className="nwa-header-nav-link"><Layout size={15}/> My workspace</button>}
    {isAdmin&&<button onClick={()=>navigate('/admin')} className="nwa-header-nav-link"><Shield size={15}/> Admin dashboard</button>}
   </nav>
   <div className="nwa-header-actions">
    <button type="button" onClick={toggleDark} aria-label={isDark?'Switch to light theme':'Switch to dark theme'} className="nwa-header-theme">{isDark?<Sun size={17}/>:<Moon size={17}/>}</button>
    {user?<><span className="nwa-header-user">{isClient?(user.name||'Client'):'Agency administrator'}</span><button onClick={onLogout} className="nwa-header-login"><LogOut size={14}/> Sign out</button></>:<button onClick={()=>navigate('/client-login')} className="nwa-header-login">Client sign in <ArrowUpRight size={14}/></button>}
   </div>
  </div>
 </header>;
};
