import { getClientIntegrationSecret } from './integrations';

export async function notifyWebsiteOwner(db:any,env:any,clientId:string,websiteId:string,subject:string,message:string):Promise<void>{
  const owner=await db.queryFirst<any>('SELECT contact_email,company FROM clients WHERE id=?',[clientId]);
  if(!owner?.contact_email)return;
  const configured=await db.queryFirst<any>(`SELECT i.provider,i.credential_id,c.encrypted_value,c.iv,c.revoked_at,c.provider AS credential_provider,c.label
    FROM website_integrations i LEFT JOIN client_integration_credentials c ON c.id=i.credential_id
    WHERE i.client_id=? AND i.website_id=? AND i.feature='email' LIMIT 1`,[clientId,websiteId]);
  let apiKey=String(env?.RESEND_API_KEY||'');
  if(configured?.mode==='external'){
    const provider=String(configured.provider||'').toLowerCase();
    if(!provider.includes('resend')||!configured.credential_id||configured.revoked_at)return;
    const secret=await getClientIntegrationSecret(db,env,clientId,configured.credential_provider||'other',websiteId);
    if(!secret)return;
    apiKey=secret;
  }
  if(!apiKey)return;
  const from=String(env?.RESEND_FROM_EMAIL||env?.EMAIL_FROM||'').trim();
  if(!from)return;
  try{
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[owner.contact_email],subject, text:message})});
    if(!response.ok)console.warn('[WEBSITE_NOTIFICATION_FAILED]',response.status);
  }catch(error){console.warn('[WEBSITE_NOTIFICATION_FAILED]',String(error).slice(0,180));}
}
