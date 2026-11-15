import { executeConfiguredIntegrationAction } from './integrations';

export async function notifyWebsiteOwner(db:any,env:any,clientId:string,websiteId:string,subject:string,message:string):Promise<void>{
 const [owner,site]=await Promise.all([
  db.queryFirst('SELECT contact_email FROM clients WHERE id=?',[clientId]),
  db.queryFirst('SELECT config_json FROM websites WHERE id=? AND client_id=?',[websiteId,clientId])
 ]);
 let config:any={};try{config=JSON.parse(site?.config_json||'{}')}catch{}
 const recipient=String(config.notification_email||config.contact_email||owner?.contact_email||'').trim().toLowerCase();
 if(!/^\S+@\S+\.\S+$/.test(recipient))return;
 const configured=await db.queryFirst("SELECT mode,status FROM website_integrations WHERE client_id=? AND website_id=? AND feature='email' LIMIT 1",[clientId,websiteId]);
 if(configured?.mode==='external'){
  if(configured.status!=='connected')return;
  const result=await executeConfiguredIntegrationAction(db,env,websiteId,'email','send_email',{to:recipient,subject,text:message,from:env?.RESEND_FROM_EMAIL||env?.EMAIL_FROM||''});
  if(!result.ok)console.warn('[WEBSITE_EMAIL_PROVIDER_FAILED]',result.httpStatus||0,result.message);
  return;
 }
 const apiKey=String(env?.RESEND_API_KEY||''),from=String(env?.RESEND_FROM_EMAIL||env?.EMAIL_FROM||'').trim();if(!apiKey||!from)return;
 try{const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[recipient],subject,text:message}),signal:AbortSignal.timeout(12000)});
 if(!response.ok)console.warn('[WEBSITE_NOTIFICATION_FAILED]',response.status,(await response.text()).slice(0,300));}
 catch(error){console.warn('[WEBSITE_NOTIFICATION_FAILED]',String(error).slice(0,180));}
}


export async function notifyEnquiryCustomer(db:any,env:any,websiteId:string,recipient:string,businessName:string):Promise<boolean>{
 const email=String(recipient||'').trim().toLowerCase();if(!/^\\S+@\\S+\\.\\S+$/.test(email))return false;
 const text='Thank you for contacting '+(businessName||'us')+'. We have received your enquiry and will get back to you as soon as possible.';
 const result=await executeConfiguredIntegrationAction(db,env,websiteId,'email','send_email',{to:email,subject:'We received your enquiry',text});
 if(!result.ok)console.warn('[WEBSITE_CUSTOMER_CONFIRMATION_FAILED]',result.httpStatus||0,result.message);
 return result.ok;
}

export async function notifyWebsiteOwnerSms(db:any,env:any,clientId:string,websiteId:string,message:string):Promise<void>{
 const configured=await db.queryFirst("SELECT mode,status FROM website_integrations WHERE client_id=? AND website_id=? AND feature='sms' LIMIT 1",[clientId,websiteId]);
 if(configured?.mode!=='external'||configured.status!=='connected')return;
 const website=await db.queryFirst('SELECT config_json FROM websites WHERE id=? AND client_id=?',[websiteId,clientId]);
 let config:any={};try{config=JSON.parse(website?.config_json||'{}')}catch{}
 const to=typeof config.notification_phone==='string'?config.notification_phone:typeof config.phone==='string'?config.phone:'';
 if(!/^\\+[1-9]\\d{7,14}$/.test(to))return;
 const result=await executeConfiguredIntegrationAction(db,env,websiteId,'sms','send_sms',{to,message});
 if(!result.ok)console.warn('[WEBSITE_SMS_PROVIDER_FAILED]',result.httpStatus||0);
}
