import React from 'react';

export const BrandLoader:React.FC<{label?:string;fullScreen?:boolean}> = ({label='Preparing your workspace',fullScreen=false})=>(
 <div role="status" aria-live="polite" aria-label={label} className={`nwa-brand-loader ${fullScreen?'min-h-screen':'min-h-[220px]'}`}>
  <span className="nwa-loader-mark" aria-hidden="true">N</span>
  <div className="text-center">
   <p className="nwa-loader-title">NOVEL WEB AGENCY</p>
   <p className="nwa-loader-copy">{label}</p>
   <span className="nwa-loader-track" aria-hidden="true"/>
  </div>
 </div>
);