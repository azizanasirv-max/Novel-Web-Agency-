import React from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';

export const Footer: React.FC = () => <footer className="nwa-site-footer">
 <div className="nwa-footer-main">
  <div className="nwa-footer-brand"><span className="nwa-header-mark">N</span><div><b>NOVEL WEB AGENCY</b><small>WEBSITES & DIGITAL SERVICES</small></div><p>Professional websites and clear digital support for businesses ready to build a stronger online presence.</p></div>
  <div className="nwa-footer-links"><b>EXPLORE</b><a href="#services">Our services <ArrowUpRight size={12}/></a><a href="#services">How we work <ArrowUpRight size={12}/></a></div>
  <div className="nwa-footer-links"><b>CLIENTS</b><a href="/client-login">Client sign in <ArrowUpRight size={12}/></a><a href="/admin-login">Administrator <ArrowUpRight size={12}/></a></div>
  <div className="nwa-footer-secure"><ShieldCheck size={18}/><b>Private client workspace</b><span>Project details and communication stay in your secure account.</span></div>
 </div>
 <div className="nwa-footer-bottom"><span>© {new Date().getFullYear()} Novel Web Agency. All rights reserved.</span><span>Thoughtful design. Clear delivery.</span></div>
</footer>;
