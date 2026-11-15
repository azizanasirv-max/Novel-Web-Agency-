import { sendGmailSmtp } from './gmailSmtp';
type ProviderResult={ok:boolean;provider:string;message:string;httpStatus?:number;data?:any};
const text=(v:any,max=500)=>typeof v==='string'?v.trim().slice(0,max):'';
const secretObject=(raw:string):Record<string,any>=>{try{const v=JSON.parse(raw);return v&&typeof v==='object'&&!Array.isArray(v)?v:{apiKey:raw}}catch{return{apiKey:raw}}};
function safeEndpoint(raw:string):URL|null{
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return null;
  const h=u.hostname.toLowerCase();
  if(h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||h==='metadata.google.internal'||h==='169.254.169.254'||/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/i.test(h))return null;
  return u;
 }catch{return null}
}
async function callApi(url:URL,init:RequestInit){const response=await fetch(url.toString(),{...init,redirect:'manual',signal:AbortSignal.timeout(12000)});const raw=await response.text();let data:any={};try{data=raw?JSON.parse(raw):{}}catch{data={message:raw.slice(0,500)}}return{response,data};}
function configuredHeaders(secret:Record<string,any>,settings:any):Record<string,string>{
 const headers:Record<string,string>={'Accept':'application/json'};
 const token=text(secret.apiKey||secret.api_key||secret.token||secret.access_token,2000);
 const auth=text(settings.auth_scheme||'Bearer',30);
 if(token)headers[String(settings.auth_header||'Authorization')]=auth.toLowerCase()==='none'?token:auth+' '+token;
 const extra=settings.headers&&typeof settings.headers==='object'&&!Array.isArray(settings.headers)?settings.headers:{};
 for(const [k,v] of Object.entries(extra))if(/^[A-Za-z0-9-]{1,60}$/.test(k)&&typeof v==='string'&&!/authorization|cookie|host|key|token|secret|credential|signature|auth/i.test(k))headers[k]=v.slice(0,500);
 return headers;
}
export async function verifyProviderConnection(feature:string,providerName:string,secret:string,settings:any={}):Promise<ProviderResult>{
 const base=safeEndpoint(text(settings.base_url,1000)),path=text(settings.verify_path||settings.actions?.verify?.path,500);
 if(!base)return{ok:false,provider:providerName,message:'Configure a valid HTTPS API base_url in provider settings.'};
 if(!path.startsWith('/')||path.startsWith('//'))return{ok:false,provider:providerName,message:'Configure verify_path as an absolute API path beginning with one slash.'};
 base.pathname=base.pathname.replace(/\/$/,'')+path;
 const method=text(settings.verify_method||'GET',10).toUpperCase();
 if(!['GET','POST'].includes(method))return{ok:false,provider:providerName,message:'Connection verification supports GET or POST.'};
 try{const x=await callApi(base,{method,headers:configuredHeaders(secretObject(secret),settings)});return{ok:x.response.ok,provider:providerName,httpStatus:x.response.status,message:x.response.ok?'Provider API connection verified.':'Provider API rejected the connection test.'};}
 catch{return{ok:false,provider:providerName,message:'Provider API request failed or timed out.'};}
}
export async function executeProviderAction(input:{feature:string;provider:string;secret:string;action:string;payload:any;settings?:any}):Promise<ProviderResult>{


 const {feature,provider,secret,action,payload,settings={}}=input;
 if(provider==='gmail_smtp'&&feature==='email'&&action==='send_email'){
  const result=await sendGmailSmtp(secret,{to:Array.isArray(payload?.to)?String(payload.to[0]||''):String(payload?.to||''),subject:text(payload?.subject,180),text:text(payload?.text,10000),replyTo:text(payload?.reply_to,180)});
  return{ok:result.ok,provider,httpStatus:result.ok?250:502,message:result.message};
 }
 // Resend's native email action: no client-authored endpoint JSON is required.
 // The API key remains server-side and is never returned to the browser.
 if((provider==='messaging'||provider==='resend')&&feature==='email'&&action==='send_email'){
  const key=text(secretObject(secret).apiKey||secretObject(secret).api_key,2000);
  const to=Array.isArray(payload?.to)?payload.to.filter((v:any)=>typeof v==='string').slice(0,10):[text(payload?.to,180)];
  const from=text(payload?.from||settings.from||'onboarding@resend.dev',240);
  const subject=text(payload?.subject,200),body=text(payload?.text,10000);
  if(!key||!to.length||to.some((v:string)=>!/^\S+@\S+\.\S+$/.test(v))||!/^\S+@\S+\.\S+$/.test(from)||!subject||!body){
   return{ok:false,provider,message:'Email action requires a valid recipient, sender, subject and message.'};
  }
  try{
   const response=await fetch('https://api.resend.com/emails',{
    method:'POST',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Accept':'application/json'},
    body:JSON.stringify({from,to,subject,text:body,...(payload?.reply_to?{reply_to:text(payload.reply_to,240)}:{})}),
    redirect:'manual',
    signal:AbortSignal.timeout(12000)
   });
   const raw=await response.text();let data:any={};try{data=raw?JSON.parse(raw):{}}catch{}
   return{ok:response.ok,provider,httpStatus:response.status,message:response.ok?'Email accepted by Resend.':text(data?.message||data?.name||'Resend rejected the email request.',300),data:response.ok?{id:data?.id}:undefined};
  }catch{return{ok:false,provider,message:'Resend email request failed or timed out.'};}
 }
 const actionConfig=settings.actions?.[action];
 if(!actionConfig||typeof actionConfig!=='object')return{ok:false,provider,message:'This action is not configured for the selected provider.'};
 const method=text(actionConfig.method||'POST',10).toUpperCase(),path=text(actionConfig.path,500);
 if(!['GET','POST','PUT','PATCH','DELETE'].includes(method)||!path.startsWith('/')||path.startsWith('//'))return{ok:false,provider,message:'Provider action requires a valid HTTP method and absolute API path.'};
 const base=safeEndpoint(text(settings.base_url,1000));if(!base)return{ok:false,provider,message:'Provider base_url must be a valid public HTTPS endpoint.'};
 base.pathname=base.pathname.replace(/\/$/,'')+path;
 if(method==='GET'&&payload&&typeof payload==='object')for(const [k,v] of Object.entries(payload))if(/^[A-Za-z0-9_.-]{1,80}$/.test(k)&&['string','number','boolean'].includes(typeof v))base.searchParams.set(k,String(v));
 const headers=configuredHeaders(secretObject(secret),settings);headers['Content-Type']='application/json';
 try{const x=await callApi(base,{method,headers,body:method==='GET'||method==='DELETE'?undefined:JSON.stringify(payload??{})});return{ok:x.response.ok,provider,httpStatus:x.response.status,message:x.response.ok?'Provider action completed.':'Provider returned an unsuccessful response.',data:x.response.ok?x.data:undefined};}
 catch{return{ok:false,provider,message:'Provider API request failed or timed out.'};}
}
