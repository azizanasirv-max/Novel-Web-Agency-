import { sendGmailSmtp } from './gmailSmtp';

type ProviderResult={ok:boolean;provider:string;message:string;httpStatus?:number;data?:any};
type JsonObject=Record<string,any>;
const text=(v:any,max=500)=>typeof v==='string'?v.trim().slice(0,max):'';
const object=(v:any):JsonObject=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
const secretObject=(raw:string):JsonObject=>{try{const v=JSON.parse(raw);return v&&typeof v==='object'&&!Array.isArray(v)?v:{apiKey:raw}}catch{return{apiKey:raw}}};
const result=(provider:string,ok:boolean,message:string,httpStatus?:number,data?:any):ProviderResult=>({ok,provider,message,...(httpStatus===undefined?{}:{httpStatus}),...(data===undefined?{}:{data})});
function safeEndpoint(raw:string):URL|null{
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return null;
  const h=u.hostname.toLowerCase();
  if(h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||h==='metadata.google.internal'||h==='169.254.169.254'||/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/i.test(h))return null;
  return u;
 }catch{return null}
}
async function request(url:string,init:RequestInit={}){
 const response=await fetch(url,{...init,redirect:'manual',signal:AbortSignal.timeout(15000)});
 const raw=await response.text();let data:any={};
 try{data=raw?JSON.parse(raw):{}}catch{data={message:raw.slice(0,500)}}
 return{response,data};
}
function apiKey(s:JsonObject){return text(s.api_key||s.apiKey||s.api_token||s.apiToken||s.token,4000);}
function basicAuth(user:string,password:string){return 'Basic '+btoa(user+':'+password);}
function chatwootBase(s:JsonObject,settings:JsonObject):URL|null{
 const raw=text(s.api_base_url||settings.api_base_url||'https://app.chatwoot.com',500);
 const u=safeEndpoint(raw);if(!u)return null;
 if(u.pathname==='/'||u.pathname==='')u.pathname='';
 return u;
}
function cleanError(data:any,fallback:string){return text(data?.message||data?.error?.message||data?.error||data?.description||data?.errors?.[0]?.message||fallback,300);}

async function verifyTwilio(s:JsonObject):Promise<ProviderResult>{
 const sid=text(s.account_sid,100),token=text(s.auth_token,200);
 if(!/^AC[0-9a-f]{32}$/i.test(sid)||!token)return result('twilio',false,'Enter a valid Twilio Account SID and Auth Token.');
 try{const x=await request('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'.json',{headers:{Authorization:basicAuth(sid,token),Accept:'application/json'}});
 return result('twilio',x.response.ok,x.response.ok?'Twilio credentials verified.':cleanError(x.data,'Twilio rejected the credentials.'),x.response.status);}
 catch{return result('twilio',false,'Twilio API request failed or timed out.');}
}
async function verifyTelnyx(s:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s);
 if(!key)return result('telnyx',false,'Enter the Telnyx API v2 Key.');
 try{const x=await request('https://api.telnyx.com/v2/messaging_profiles?page[size]=1',{headers:{Authorization:'Bearer '+key,Accept:'application/json'}});
 return result('telnyx',x.response.ok,x.response.ok?'Telnyx API key verified.':cleanError(x.data,'Telnyx rejected the API key.'),x.response.status);}
 catch{return result('telnyx',false,'Telnyx API request failed or timed out.');}
}
async function verifyGeoapify(s:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s);if(!key)return result('geoapify',false,'Enter a Geoapify API Key.');
 try{const u=new URL('https://api.geoapify.com/v1/geocode/search');u.searchParams.set('text','New York');u.searchParams.set('limit','1');u.searchParams.set('apiKey',key);
 const x=await request(u.toString());return result('geoapify',x.response.ok,x.response.ok?'Geoapify API key verified.':cleanError(x.data,'Geoapify rejected the API key.'),x.response.status);}
 catch{return result('geoapify',false,'Geoapify API request failed or timed out.');}
}
async function verifyLocationIq(s:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s);if(!key)return result('locationiq',false,'Enter a LocationIQ API Token.');
 try{const u=new URL('https://us1.locationiq.com/v1/search');u.searchParams.set('key',key);u.searchParams.set('q','New York');u.searchParams.set('format','json');u.searchParams.set('limit','1');
 const x=await request(u.toString());return result('locationiq',x.response.ok,x.response.ok?'LocationIQ API token verified.':cleanError(x.data,'LocationIQ rejected the token.'),x.response.status);}
 catch{return result('locationiq',false,'LocationIQ API request failed or timed out.');}
}
async function verifyGooglePlaces(s:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s);if(!key)return result('google_places',false,'Enter a Google Maps API Key.');
 try{const x=await request('https://places.googleapis.com/v1/places:searchText',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':key,'X-Goog-FieldMask':'places.id'},body:JSON.stringify({textQuery:'New York'})});
 return result('google_places',x.response.ok,x.response.ok?'Google Places API key verified. This test performs a billable Text Search request.':cleanError(x.data,'Google Places rejected the API key.'),x.response.status);}
 catch{return result('google_places',false,'Google Places API request failed or timed out.');}
}
async function verifyPosthog(s:JsonObject):Promise<ProviderResult>{
 const key=text(s.project_api_key||s.api_key,4000),host=safeEndpoint(text(s.api_host||'https://us.i.posthog.com',300));
 if(!key)return result('posthog',false,'Enter a PostHog Project API Key.');
 if(!host)return result('posthog',false,'PostHog API Host must be a public HTTPS origin.');
 try{const x=await request(new URL('/capture/',host).toString(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:key,event:'novel_integration_connection_test',distinct_id:'novel-integration-test',properties:{source:'Novel Web Agency connection test'}})});
 return result('posthog',x.response.ok,x.response.ok?'PostHog accepted a test event. A test event was sent to the project.':cleanError(x.data,'PostHog rejected the project key.'),x.response.status);}
 catch{return result('posthog',false,'PostHog API request failed or timed out.');}
}
async function verifyChatwoot(s:JsonObject,settings:JsonObject):Promise<ProviderResult>{
 const base=chatwootBase(s,settings),token=text(s.api_access_token||s.access_token,4000);
 if(!base||!token)return result('chatwoot',false,'Enter a valid HTTPS Chatwoot API URL and API Access Token.');
 try{const x=await request(new URL('/api/v1/profile',base).toString(),{headers:{api_access_token:token,Accept:'application/json'}});
 return result('chatwoot',x.response.ok,x.response.ok?'Chatwoot API token verified.':cleanError(x.data,'Chatwoot rejected the API token.'),x.response.status);}
 catch{return result('chatwoot',false,'Chatwoot API request failed or timed out.');}
}
async function googleAccessToken(s:JsonObject):Promise<string>{
 const direct=text(s.oauth_access_token,4000);if(direct)return direct;
 const refresh=text(s.oauth_refresh_token,4000),client=text(s.oauth_client_id,500),secret=text(s.oauth_client_secret,1000);
 if(!refresh||!client||!secret)return '';
 const x=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:client,client_secret:secret,refresh_token:refresh,grant_type:'refresh_token'}).toString()});
 return x.response.ok?text(x.data?.access_token,4000):'';
}
async function verifyWhatsAppCloud(s:JsonObject):Promise<ProviderResult>{
 const token=text(s.access_token,4000),id=text(s.phone_number_id,100);
 if(!token||!/^[0-9]{5,30}$/.test(id))return result('whatsapp_cloud',false,'Enter an access token and valid WhatsApp Phone Number ID.');
 try{const x=await request('https://graph.facebook.com/v21.0/'+encodeURIComponent(id)+'?fields=id,display_phone_number,verified_name',{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
 return result('whatsapp_cloud',x.response.ok,x.response.ok?'WhatsApp Business phone number verified.':cleanError(x.data,'WhatsApp credentials rejected.'),x.response.status,x.response.ok?{display_phone_number:x.data.display_phone_number,verified_name:x.data.verified_name}:undefined);
 }catch{return result('whatsapp_cloud',false,'WhatsApp API request failed or timed out.');}
}
async function sendWhatsAppCloud(s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const token=text(s.access_token,4000),id=text(s.phone_number_id,100),to=text(p.to,30).replace(/\D/g,''),template=text(p.template_name,100),language=text(p.language||'en',12);
 if(!token||!/^[0-9]{5,30}$/.test(id)||!/^[0-9]{8,15}$/.test(to)||!template)return result('whatsapp_cloud',false,'Provide a token, Phone Number ID, international recipient number and approved template name.');
 const components=Array.isArray(p.components)?p.components.slice(0,10):[];
 try{const x=await request('https://graph.facebook.com/v21.0/'+encodeURIComponent(id)+'/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to,type:'template',template:{name:template,language:{code:language},...(components.length?{components}:{})}})});
 return result('whatsapp_cloud',x.response.ok,x.response.ok?'WhatsApp template accepted by Meta; delivery is asynchronous.':cleanError(x.data,'WhatsApp message rejected.'),x.response.status,x.response.ok?{message_id:x.data?.messages?.[0]?.id}:undefined);
 }catch{return result('whatsapp_cloud',false,'WhatsApp send request failed or timed out.');}
}
export async function verifyProviderConnection(feature:string,providerName:string,secret:string,settings:any={}):Promise<ProviderResult>{
 const s=secretObject(secret),cfg=object(settings);
 if(providerName==='whatsapp_cloud')return verifyWhatsAppCloud(s);
 
 
 
 if(providerName==='google_places')return verifyGooglePlaces(s);
 
 
 if(providerName==='google_business_profile'){
  const token=await googleAccessToken(s),account=text(s.account_id,180),location=text(s.location_id,180);
  if(!token||!account||!location)return result(providerName,false,'GBP requires a valid OAuth access token (or refresh token, client ID and client secret), account ID and location ID.');
  try{const x=await request('https://mybusiness.googleapis.com/v4/accounts/'+encodeURIComponent(account)+'/locations/'+encodeURIComponent(location)+'/reviews?pageSize=1',{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
   return result(providerName,x.response.ok,x.response.ok?'Google Business Profile access verified.':cleanError(x.data,'Google Business Profile rejected the credentials.'),x.response.status);}
  catch{return result(providerName,false,'Google Business Profile API request failed or timed out.');}
 }
 return result(providerName,false,'No provider-specific connection test is implemented for this provider yet.');
}

async function sendTwilioSms(s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const sid=text(s.account_sid,100),token=text(s.auth_token,200),from=text(s.from_number,40),to=text(p.to,40),body=text(p.message||p.body,1500);
 if(!/^AC[0-9a-f]{32}$/i.test(sid)||!token||!/^\+[1-9]\d{7,14}$/.test(from)||!/^\+[1-9]\d{7,14}$/.test(to)||!body)return result('twilio',false,'send_sms requires Account SID, Auth Token, an E.164 sender and recipient, and a message.');
 try{const form=new URLSearchParams({From:from,To:to,Body:body});
 const x=await request('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'/Messages.json',{method:'POST',headers:{Authorization:basicAuth(sid,token),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:form.toString()});
 return result('twilio',x.response.ok,x.response.ok?'SMS accepted by Twilio.':cleanError(x.data,'Twilio could not send the SMS.'),x.response.status,x.response.ok?{message_sid:x.data?.sid,status:x.data?.status}:undefined);}
 catch{return result('twilio',false,'Twilio SMS request failed or timed out.');}
}
async function sendTelnyxSms(s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s),from=text(s.from_number,40),to=text(p.to,40),body=text(p.message||p.body,1500);
 if(!key||!/^\+[1-9]\d{7,14}$/.test(from)||!/^\+[1-9]\d{7,14}$/.test(to)||!body)return result('telnyx',false,'send_sms requires Telnyx API v2 Key, SMS-enabled E.164 sender and recipient, and a message.');
 try{const x=await request('https://api.telnyx.com/v2/messages',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({from,to,text:body})});
 return result('telnyx',x.response.ok,x.response.ok?'SMS accepted by Telnyx.':cleanError(x.data,'Telnyx could not send the SMS.'),x.response.status,x.response.ok?{message_id:x.data?.data?.id,status:x.data?.data?.to?.[0]?.status}:undefined);}
 catch{return result('telnyx',false,'Telnyx SMS request failed or timed out.');}
}
async function geocode(provider:string,s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const query=text(p.address||p.query,500);if(!query)return result(provider,false,'geocode requires an address or query.');
 try{
  if(provider==='geoapify'){
   const key=apiKey(s);if(!key)return result(provider,false,'Geoapify API Key is missing.');
   const u=new URL('https://api.geoapify.com/v1/geocode/search');u.searchParams.set('text',query);u.searchParams.set('limit',String(Math.min(10,Math.max(1,Number(p.limit)||5))));u.searchParams.set('format','json');u.searchParams.set('apiKey',key);
   const x=await request(u.toString());return result(provider,x.response.ok,x.response.ok?'Geocoding completed.':cleanError(x.data,'Geoapify geocoding failed.'),x.response.status,x.response.ok?{results:(x.data?.results||[]).map((v:any)=>({formatted:v.formatted,lat:v.lat,lon:v.lon,place_id:v.place_id,confidence:v.rank?.confidence}))}:undefined);
  }
  const key=apiKey(s);if(!key)return result(provider,false,'LocationIQ API Token is missing.');
  const u=new URL('https://us1.locationiq.com/v1/search');u.searchParams.set('key',key);u.searchParams.set('q',query);u.searchParams.set('format','json');u.searchParams.set('limit',String(Math.min(10,Math.max(1,Number(p.limit)||5))));
  const x=await request(u.toString());return result(provider,x.response.ok,x.response.ok?'Geocoding completed.':cleanError(x.data,'LocationIQ geocoding failed.'),x.response.status,x.response.ok?{results:(Array.isArray(x.data)?x.data:[]).map((v:any)=>({formatted:v.display_name,lat:Number(v.lat),lon:Number(v.lon),place_id:v.place_id,type:v.type}))}:undefined);
 }catch{return result(provider,false,'Geocoding request failed or timed out.');}
}
async function routeMap(provider:string,s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const points=Array.isArray(p.waypoints)?p.waypoints.slice(0,10):[];
 if(points.length<2)return result(provider,false,'route requires at least two waypoints, each with numeric lat and lon.');
 const normalized=points.map((v:any)=>({lat:Number(v?.lat),lon:Number(v?.lon)}));
 if(normalized.some(v=>!Number.isFinite(v.lat)||!Number.isFinite(v.lon)||v.lat < -90||v.lat > 90||v.lon < -180||v.lon > 180))return result(provider,false,'Every route waypoint must contain valid latitude and longitude values.');
 const mode=text(p.mode||'drive',30),allowed=['drive','walk','bicycle','truck','scooter','motorcycle'];
 if(!allowed.includes(mode))return result(provider,false,'Supported route modes: drive, walk, bicycle, truck, scooter, motorcycle.');
 try{
  if(provider==='geoapify'){
   const key=apiKey(s);if(!key)return result(provider,false,'Geoapify API Key is missing.');
   const u=new URL('https://api.geoapify.com/v1/routing');
   u.searchParams.set('waypoints',normalized.map(v=>v.lat+','+v.lon).join('|'));
   u.searchParams.set('mode',mode==='walk'?'walk':mode==='truck'?'truck':mode==='bicycle'?'bicycle':mode==='scooter'?'scooter':mode==='motorcycle'?'motorcycle':'drive');
   u.searchParams.set('format','geojson');u.searchParams.set('apiKey',key);
   const x=await request(u.toString());return result(provider,x.response.ok,x.response.ok?'Route calculated.':cleanError(x.data,'Geoapify routing failed.'),x.response.status,x.response.ok?x.data:undefined);
  }
  const key=apiKey(s);if(!key)return result(provider,false,'LocationIQ API Token is missing.');
  const profile=mode==='walk'?'walking':mode==='bicycle'?'cycling':'driving';
  const coords=normalized.map(v=>v.lon+','+v.lat).join(';');
  const u=new URL('https://us1.locationiq.com/v1/directions/'+profile+'/'+coords);
  u.searchParams.set('key',key);u.searchParams.set('overview','full');u.searchParams.set('geometries','geojson');u.searchParams.set('steps',String(p.steps===true));
  const x=await request(u.toString());return result(provider,x.response.ok,x.response.ok?'Route calculated.':cleanError(x.data,'LocationIQ routing failed.'),x.response.status,x.response.ok?x.data:undefined);
 }catch{return result(provider,false,'Routing request failed or timed out.');}
}
async function lookupGoogleReviews(s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const key=apiKey(s),business=text(p.business_name||p.query,240),address=text(p.address,300);
 if(!key||!business)return result('google_places',false,'lookup_reviews requires the Google API Key and business_name. Include address to improve matching.');
 const query=[business,address].filter(Boolean).join(', ');
 try{const x=await request('https://places.googleapis.com/v1/places:searchText',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':key,'X-Goog-FieldMask':'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.reviews,places.googleMapsUri'},body:JSON.stringify({textQuery:query,pageSize:3})});
 if(!x.response.ok)return result('google_places',false,cleanError(x.data,'Google Places review lookup failed.'),x.response.status);
 const places=(x.data?.places||[]).map((v:any)=>({place_id:v.id,name:v.displayName?.text,address:v.formattedAddress,rating:v.rating,review_count:v.userRatingCount,reviews:(v.reviews||[]).map((r:any)=>({rating:r.rating,text:r.text?.text||r.originalText?.text||'',author:r.authorAttribution?.displayName,publish_time:r.publishTime,google_maps_uri:r.googleMapsUri})),google_maps_uri:v.googleMapsUri}));
 return result('google_places',true,'Google Places lookup completed. Google returns only a limited selection of reviews; verify the matched business before displaying results.',x.response.status,{places});
 }catch{return result('google_places',false,'Google Places review request failed or timed out.');}
}
async function trackPosthog(s:JsonObject,p:JsonObject):Promise<ProviderResult>{
 const key=text(s.project_api_key||s.api_key,4000),event=text(p.event,200),distinct=text(p.distinct_id,200);
 if(!key||!event||!distinct)return result('posthog',false,'track_event requires Project API Key, event and a unique distinct_id.');
 const host=text(s.api_host||p.api_host||'https://us.i.posthog.com',300),u=safeEndpoint(host);
 if(!u)return result('posthog',false,'PostHog API host must be a public HTTPS URL.');
 try{const x=await request(new URL('/capture/',u).toString(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:key,event,distinct_id:distinct,properties:object(p.properties)})});
 return result('posthog',x.response.ok,x.response.ok?'Event accepted by PostHog.':cleanError(x.data,'PostHog rejected the event.'),x.response.status,x.response.ok?{status:x.data?.status}:undefined);}
 catch{return result('posthog',false,'PostHog event request failed or timed out.');}
}
async function chatwootAction(s:JsonObject,settings:JsonObject,action:string,p:JsonObject):Promise<ProviderResult>{
 const base=chatwootBase(s,settings),token=text(s.api_access_token||s.access_token,4000),account=text(s.account_id||settings.account_id,100),inbox=text(s.inbox_id||settings.inbox_id,100);
 if(!base||!token||!account||!inbox)return result('chatwoot',false,'Chatwoot requires a valid API URL, access token, account ID and API inbox ID.');
 const root='/api/v1/accounts/'+encodeURIComponent(account);
 let path='',method='GET',body:any=undefined;
 if(action==='create_contact'){path=root+'/contacts';method='POST';body={inbox_id:Number(inbox),name:text(p.name,160),...(text(p.email,180)?{email:text(p.email,180)}:{}),...(text(p.phone_number,40)?{phone_number:text(p.phone_number,40)}:{})};if(!body.name||(!body.email&&!body.phone_number))return result('chatwoot',false,'create_contact requires name and either email or phone_number.');}
 else if(action==='create_conversation'){path=root+'/conversations';method='POST';body={inbox_id:Number(inbox),contact_id:Number(p.contact_id),...(text(p.source_id,180)?{source_id:text(p.source_id,180)}:{}),...(text(p.status,20)?{status:text(p.status,20)}:{})};if(!Number.isInteger(body.contact_id)||body.contact_id<=0)return result('chatwoot',false,'create_conversation requires a valid Chatwoot contact_id.');}
 else if(action==='send_message'){const id=text(p.conversation_id,80),content=text(p.content||p.message,5000);if(!/^\d+$/.test(id)||!content)return result('chatwoot',false,'send_message requires conversation_id and content.');path=root+'/conversations/'+encodeURIComponent(id)+'/messages';method='POST';body={content,message_type:p.message_type==='incoming'?'incoming':'outgoing',private:p.private===true};}
 else if(action==='list_conversations'){path=root+'/conversations';method='GET';}
 else return result('chatwoot',false,'Supported Chatwoot actions: create_contact, create_conversation, send_message, list_conversations.');
 try{const x=await request(new URL(path,base).toString(),{method,headers:{api_access_token:token,Accept:'application/json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 return result('chatwoot',x.response.ok,x.response.ok?'Chatwoot action completed.':cleanError(x.data,'Chatwoot rejected the request.'),x.response.status,x.response.ok?x.data:undefined);}
 catch{return result('chatwoot',false,'Chatwoot API request failed or timed out.');}
}
async function googleBusinessProfileAction(s:JsonObject,action:string,p:JsonObject):Promise<ProviderResult>{
 const token=await googleAccessToken(s),account=text(s.account_id,180),location=text(s.location_id,180);
 if(!token||!account||!location)return result('google_business_profile',false,'GBP OAuth credentials and account/location IDs are required.');
 const parent='accounts/'+encodeURIComponent(account)+'/locations/'+encodeURIComponent(location);
 let path='https://mybusiness.googleapis.com/v4/'+parent+'/reviews',method='GET',body:any=undefined;
 if(action==='list_reviews'){const u=new URL(path);u.searchParams.set('pageSize',String(Math.min(50,Math.max(1,Number(p.page_size)||20))));if(text(p.page_token,500))u.searchParams.set('pageToken',text(p.page_token,500));}
 else if(action==='reply_to_review'){const reviewId=text(p.review_id,200),comment=text(p.comment,4000);if(!reviewId||!comment)return result('google_business_profile',false,'reply_to_review requires review_id and comment.');path+='/'+encodeURIComponent(reviewId)+'/reply';method='PUT';body={comment};}
 else return result('google_business_profile',false,'Supported Google Business Profile actions: list_reviews, reply_to_review.');
 try{const u=new URL(path);if(action==='list_reviews'){u.searchParams.set('pageSize',String(Math.min(50,Math.max(1,Number(p.page_size)||20))));if(text(p.page_token,500))u.searchParams.set('pageToken',text(p.page_token,500));}
 const x=await request(u.toString(),{method,headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 return result('google_business_profile',x.response.ok,x.response.ok?'Google Business Profile action completed.':cleanError(x.data,'Google Business Profile rejected the request.'),x.response.status,x.response.ok?x.data:undefined);}
 catch{return result('google_business_profile',false,'Google Business Profile request failed or timed out.');}
}

export async function executeProviderAction(input:{feature:string;provider:string;secret:string;action:string;payload:any;settings?:any}):Promise<ProviderResult>{
 const {feature,provider,secret,action,payload,settings={}}=input,s=secretObject(secret),p=object(payload),cfg=object(settings);
 if(provider==='gmail_smtp'&&feature==='email'&&action==='send_email'){
  const r=await sendGmailSmtp(secret,{to:Array.isArray(p.to)?String(p.to[0]||''):String(p.to||''),subject:text(p.subject,180),text:text(p.text,10000),replyTo:text(p.reply_to,180)});
  return result(provider,r.ok,r.message,r.ok?250:502);
 }
 if((provider==='messaging'||provider==='resend')&&feature==='email'&&action==='send_email'){
  const key=text(s.apiKey||s.api_key,2000),to=Array.isArray(p.to)?p.to.filter((v:any)=>typeof v==='string').slice(0,10):[text(p.to,180)],from=text(p.from||cfg.from||'onboarding@resend.dev',240),subject=text(p.subject,200),body=text(p.text,10000);
  if(!key||!to.length||to.some((v:string)=>!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)||!subject||!body)return result(provider,false,'Email action requires a valid recipient, sender, subject and message.');
  try{const x=await request('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({from,to,subject,text:body,...(p.reply_to?{reply_to:text(p.reply_to,240)}:{})})});
   return result(provider,x.response.ok,x.response.ok?'Email accepted by Resend.':cleanError(x.data,'Resend rejected the email request.'),x.response.status,x.response.ok?{id:x.data?.id}:undefined);}
  catch{return result(provider,false,'Resend email request failed or timed out.');}
 }
 if(feature==='chat'&&provider==='whatsapp_cloud'&&action==='send_template')return sendWhatsAppCloud(s,p);
 
 
 if(feature==='reviews'&&provider==='google_places'&&action==='lookup_reviews')return lookupGoogleReviews(s,p);
 
 
 if(feature==='reviews'&&provider==='google_business_profile')return googleBusinessProfileAction(s,action,p);
 return result(provider,false,'This provider does not support the requested feature/action combination.');
}
