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
    let timeout:number|undefined;
    let instance:{open:()=>void}|undefined;
    let observer:MutationObserver|undefined;
    const container=document.getElementById(containerId);
    if(container)container.replaceChildren();
    setState('loading');

    const applyFrameLayout=()=>{
      if(!container)return;
      const frame=container.querySelector('iframe');
      if(!frame)return;
      frame.setAttribute('title','Review and sign your service agreement');
      frame.setAttribute('scrolling','yes');
      frame.style.setProperty('display','block','important');
      frame.style.setProperty('width','100%','important');
      frame.style.setProperty('height','100%','important');
      frame.style.setProperty('min-height','min(82vh, 900px)','important');
      frame.style.setProperty('border','0','important');
    };

    const mount=()=>{
      if(!active)return;
      if(!window.SignWellEmbed){setState('error');return;}
      try{
        instance=new window.SignWellEmbed({
          url,
          containerId,
          events:{
            iframeLoaded:()=>{if(active){applyFrameLayout();setState('ready');}},
            documentLoaded:()=>{if(active){applyFrameLayout();setState('ready');}},
            completed:()=>{if(active){setState('completed');onCompleted?.();}},
            error:()=>{if(active)setState('error');}
          }
        });
        instance.open();
        if(container){
          observer=new MutationObserver(()=>applyFrameLayout());
          observer.observe(container,{childList:true,subtree:true});
          applyFrameLayout();
        }
        timeout=window.setTimeout(()=>{if(active&&container&&!container.querySelector('iframe'))setState('error');},18000);
      }catch{
        if(active)setState('error');
      }
    };

    const handleLoad=()=>{if(active){if(window.SignWellEmbed)mount();else setState('error');}};
    const handleError=()=>{if(active)setState('error');};
    let script=document.querySelector<HTMLScriptElement>('script[data-signwell-embedded]');
    if(window.SignWellEmbed)mount();
    else if(script){
      script.addEventListener('load',handleLoad,{once:true});
      script.addEventListener('error',handleError,{once:true});
    }else{
      script=document.createElement('script');
      script.src='https://static.signwell.com/assets/embedded.js';
      script.async=true;
      script.dataset.signwellEmbedded='true';
      script.addEventListener('load',handleLoad,{once:true});
      script.addEventListener('error',handleError,{once:true});
      document.head.appendChild(script);
    }

    return ()=>{
      active=false;
      if(timeout)window.clearTimeout(timeout);
      observer?.disconnect();
      if(script){script.removeEventListener('load',handleLoad);script.removeEventListener('error',handleError);}
      const node=document.getElementById(containerId);
      if(node)node.replaceChildren();
    };
  },[url,containerId,attempt]);

  return <section className="w-full min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-slate-600">Read the entire agreement in the document below. Scroll inside the document to review every page before signing.</p>
      {state==='ready'&&<span className="text-xs text-emerald-700">Signing document loaded</span>}
    </div>
    {state==='loading'&&<p className="text-sm text-slate-500" role="status">Opening secure signing document…</p>}
    {state==='error'&&<div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2"><p>SignWell did not finish loading the embedded document. Your agreement has not been marked as signed.</p><button type="button" onClick={()=>setAttempt(v=>v+1)} className="underline font-semibold">Retry loading document</button></div>}
    {state==='completed'&&<p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">Signature submitted. Checking the agreement status…</p>}
    <div id={containerId} className="signwell-document-frame h-[82vh] min-h-[620px] max-h-[1100px] w-full min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white"/>
    <p className="text-xs text-slate-500">The agreement is complete only after both the agency and client have signed.</p>
  </section>;
};
