import React,{useEffect,useId,useState} from 'react';

declare global {
  interface Window {
    SignWellEmbed?: new (options: {
      url: string;
      containerId: string;
      events?: {
        iframeLoaded?: () => void;
        documentLoaded?: () => void;
        completed?: (event: unknown) => void;
        error?: (event: unknown) => void;
      };
    }) => { open: () => void };
  }
}

type Props={url:string;onCompleted?:()=>void};

export const SignWellSigningEmbed:React.FC<Props>=({url,onCompleted})=>{
  const rawId=useId();
  const containerId='signwell-'+rawId.replace(/[^a-zA-Z0-9_-]/g,'');
  const [state,setState]=useState<'loading'|'ready'|'error'|'completed'>('loading');
  const [attempt,setAttempt]=useState(0);

  useEffect(()=>{
    let active=true;
    let instance:{open:()=>void}|undefined;
    const container=document.getElementById(containerId);
    if(container)container.replaceChildren();
    setState('loading');

    const mount=()=>{
      if(!active)return;
      if(!window.SignWellEmbed){setState('error');return;}
      try{
        instance=new window.SignWellEmbed({
          url,
          containerId,
          events:{
            iframeLoaded:()=>{if(active)setState('ready');},
            documentLoaded:()=>{if(active)setState('ready');},
            completed:()=>{if(active){setState('completed');onCompleted?.();}},
            error:()=>{if(active)setState('error');}
          }
        });
        instance.open();
      }catch{
        if(active)setState('error');
      }
    };

    let script=document.querySelector<HTMLScriptElement>('script[data-signwell-embedded]');
    if(window.SignWellEmbed)mount();
    else if(script){
      script.addEventListener('load',mount);
      script.addEventListener('error',()=>{if(active)setState('error');},{once:true});
    }else{
      script=document.createElement('script');
      script.src='https://static.signwell.com/assets/embedded.js';
      script.async=true;
      script.dataset.signwellEmbedded='true';
      script.addEventListener('load',mount,{once:true});
      script.addEventListener('error',()=>{if(active)setState('error');},{once:true});
      document.head.appendChild(script);
    }

    return ()=>{
      active=false;
      if(script)script.removeEventListener('load',mount);
      const node=document.getElementById(containerId);
      if(node)node.replaceChildren();
    };
  },[url,containerId,attempt]);

  return <section className="space-y-3">
    {state==='loading'&&<p className="text-sm text-slate-500" role="status">Loading your secure signing session…</p>}
    {state==='error'&&<div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2"><p>SignWell could not load the embedded document. Your agreement has not been marked as signed.</p><button type="button" onClick={()=>setAttempt(v=>v+1)} className="underline font-semibold">Retry loading document</button></div>}
    {state==='completed'&&<p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">Signature submitted. Checking the agreement status…</p>}
    <div id={containerId} className="w-full min-h-[760px] rounded-xl border border-slate-200 bg-white overflow-hidden"/>
    <p className="text-xs text-slate-500">The agreement is complete only after both the agency and client have signed.</p>
  </section>;
};
