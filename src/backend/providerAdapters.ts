type ProviderResult={ok:boolean;provider:string;message:string;httpStatus?:number;data?:any};
const jsonSecret=(secret:string):any=>{try{return JSON.parse(secret)}catch{return {apiKey:secret}}};
const safeText=(v:any,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
async function request(url:string,init:RequestInit):Promise<{response:Response;data:any}>{const response=await fetch(url,{...init,signal:AbortSignal.timeout(12000)});const data=await response.json().catch(()=>({}));return{response,data};}
export async function verifyProviderConnection(feature:string,providerName:string,secret:string):Promise<ProviderResult>{
 const p=providerName.toLowerCase(),v=jsonSecret(secret);
 try{
  if(p.includes('stripe')){const key=safeText(v.access_token||v.apiKey||v.secretKey||secret,500);const x=await request('https://api.stripe.com/v1/account',{headers:{Authorization:'Bearer '+key}});return{ok:x.response.ok,provider:'stripe',httpStatus:x.response.status,message:x.response.ok?'Stripe account authentication succeeded.':safeText(x.data.error?.message)||'Stripe rejected the credential.'};}
  if(p.includes('resend')||feature==='email'){const key=safeText(v.apiKey||v.api_key||secret,500);const x=await request('https://api.resend.com/domains',{headers:{Authorization:'Bearer '+key}});return{ok:x.response.ok,provider:'resend',httpStatus:x.response.status,message:x.response.ok?'Resend API authentication succeeded.':safeText(x.data.message)||'Resend rejected the API key.'};}
  if(p.includes('twilio')||feature==='sms'){const sid=safeText(v.accountSid||v.account_sid),token=safeText(v.authToken||v.auth_token||v.apiKey);if(!sid||!token)return{ok:false,provider:'twilio',message:'Twilio credentials must be JSON containing accountSid and authToken.'};const x=await request('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'.json',{headers:{Authorization:'Basic '+btoa(sid+':'+token)}});return{ok:x.response.ok,provider:'twilio',httpStatus:x.response.status,message:x.response.ok?'Twilio account authentication succeeded.':safeText(x.data.message)||'Twilio rejected the credentials.'};}
  if(p.includes('cal.com')||p.includes('calcom')||feature==='booking'){const key=safeText(v.apiKey||v.api_key||secret,500);const x=await request('https://api.cal.com/v2/event-types?take=1',{headers:{Authorization:'Bearer '+key,'cal-api-version':'2024-08-13'}});return{ok:x.response.ok,provider:'cal.com',httpStatus:x.response.status,message:x.response.ok?'Cal.com API authentication succeeded.':safeText(x.data.message)||'Cal.com rejected the API key.'};}
  return{ok:false,provider:p||'unknown',message:'No live verification adapter is available for this provider yet.'};
 }catch{return{ok:false,provider:p||'unknown',message:'Provider API request failed or timed out.'};}
}
export async function executeProviderAction(input:{feature:string;provider:string;secret:string;action:string;payload:any;settings?:any}):Promise<ProviderResult>{
 const {feature,provider,secret,action,payload,settings={}}=input,p=provider.toLowerCase(),v=jsonSecret(secret);
 try{
  if(feature==='payments'&&p.includes('stripe')&&action==='create_checkout'){
   const key=safeText(v.access_token||v.apiKey||v.secretKey||secret,500),amount=Number(payload.amount),currency=safeText(payload.currency||'usd',3).toLowerCase(),name=safeText(payload.name||'Website order'),success=safeText(payload.success_url,1000),cancel=safeText(payload.cancel_url,1000);
   if(!Number.isInteger(amount)||amount<50||amount>100000000||!/^[a-z]{3}$/.test(currency)||!/^https:\/\//.test(success)||!/^https:\/\//.test(cancel))return{ok:false,provider:'stripe',message:'Provide a valid amount in minor currency units, currency, and HTTPS success/cancel URLs.'};
   const form=new URLSearchParams({'mode':'payment','success_url':success,'cancel_url':cancel,'line_items[0][price_data][currency]':currency,'line_items[0][price_data][unit_amount]':String(amount),'line_items[0][price_data][product_data][name]':name,'line_items[0][quantity]':'1'});
   const x=await request('https://api.stripe.com/v1/checkout/sessions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/x-www-form-urlencoded'},body:form.toString()});
   return{ok:x.response.ok,provider:'stripe',httpStatus:x.response.status,message:x.response.ok?'Stripe Checkout session created.':safeText(x.data.error?.message)||'Stripe could not create checkout.',data:x.response.ok?{checkout_url:x.data.url,session_id:x.data.id}:undefined};
  }
  if(feature==='sms'&&p.includes('twilio')&&action==='send_sms'){
   const sid=safeText(v.accountSid||v.account_sid),token=safeText(v.authToken||v.auth_token||v.apiKey),from=safeText(v.from||v.fromNumber||settings.from),to=safeText(payload.to,30),body=safeText(payload.message,1500);
   if(!sid||!token||!from||!/^\+[1-9]\d{7,14}$/.test(to)||!body)return{ok:false,provider:'twilio',message:'Twilio requires accountSid, authToken, a verified From number, an E.164 destination and message.'};
   const form=new URLSearchParams({From:from,To:to,Body:body});const x=await request('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'/Messages.json',{method:'POST',headers:{Authorization:'Basic '+btoa(sid+':'+token),'Content-Type':'application/x-www-form-urlencoded'},body:form.toString()});
   return{ok:x.response.ok,provider:'twilio',httpStatus:x.response.status,message:x.response.ok?'SMS accepted by Twilio.':safeText(x.data.message)||'Twilio could not send the SMS.',data:x.response.ok?{message_sid:x.data.sid,status:x.data.status}:undefined};
  }
  if(feature==='booking'&&(p.includes('cal.com')||p.includes('calcom'))&&action==='create_booking'){
   const key=safeText(v.apiKey||v.api_key||secret,500),eventTypeId=Number(payload.event_type_id||settings.event_type_id),start=safeText(payload.start,40),name=safeText(payload.name,100),email=safeText(payload.email,180),timeZone=safeText(payload.time_zone||'UTC',80);
   if(!Number.isInteger(eventTypeId)||!start||!name||!/^\S+@\S+\.\S+$/.test(email))return{ok:false,provider:'cal.com',message:'Cal.com booking requires event_type_id, start, attendee name and valid email.'};
   const x=await request('https://api.cal.com/v2/bookings',{method:'POST',headers:{Authorization:'Bearer '+key,'cal-api-version':'2024-08-13','Content-Type':'application/json'},body:JSON.stringify({eventTypeId,start,attendee:{name,email,timeZone,language:'en'}})});
   return{ok:x.response.ok,provider:'cal.com',httpStatus:x.response.status,message:x.response.ok?'Booking created with Cal.com.':safeText(x.data.message)||'Cal.com could not create the booking.',data:x.response.ok?{booking_id:x.data.data?.id||x.data.id,status:x.data.status}:undefined};
  }
  if(feature==='email'&&p.includes('resend')&&action==='send_email'){
   const key=safeText(v.apiKey||v.api_key||secret,500),from=safeText(v.from||settings.from||payload.from),to=safeText(payload.to,180),subject=safeText(payload.subject,180),text=safeText(payload.text,5000);
   if(!from||!/^\S+@\S+\.\S+$/.test(to)||!subject||!text)return{ok:false,provider:'resend',message:'Resend requires a verified from address, recipient, subject and message.'};
   const x=await request('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({from,to:[to],subject,text})});
   return{ok:x.response.ok,provider:'resend',httpStatus:x.response.status,message:x.response.ok?'Email accepted by Resend.':safeText(x.data.message)||'Resend could not send the email.',data:x.response.ok?{email_id:x.data.id}:undefined};
  }
  return{ok:false,provider,message:'This action is not supported by the selected provider.'};
 }catch{return{ok:false,provider,message:'Provider API request failed or timed out.'};}
}
