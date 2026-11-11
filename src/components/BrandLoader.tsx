import React from 'react';

export const BrandLoader:React.FC<{label?:string;fullScreen?:boolean}> = ({label='Preparing your workspace',fullScreen=false})=>(
 <div role="status" aria-live="polite" aria-label={label} className={`flex flex-col items-center justify-center gap-4 ${fullScreen?'min-h-[60vh]':'min-h-[220px]'}`}>
  <div className="relative flex h-14 w-14 items-center justify-center">
   <span className="absolute inset-0 rounded-2xl border-2 border-indigo-200 motion-safe:animate-ping opacity-50" aria-hidden="true"/>
   <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-xl font-bold text-white shadow-lg shadow-indigo-600/20">N</span>
  </div>
  <div className="text-center">
   <p className="text-sm font-semibold tracking-tight text-slate-800 dark:text-slate-100">NOVEL WEB AGENCY</p>
   <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{label}<span className="inline-block w-5 text-left animate-pulse">…</span></p>
  </div>
 </div>
);
