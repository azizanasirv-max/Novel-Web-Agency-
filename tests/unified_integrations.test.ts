import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeUnifiedIntegrationAction } from '../src/backend/integrations';

const {executeProviderAction}=vi.hoisted(()=>({executeProviderAction:vi.fn()}));
vi.mock('../src/backend/providerAdapters',()=>({
  executeProviderAction:(args:any)=>executeProviderAction(args),
  verifyProviderConnection:vi.fn()
}));

const b64=(v:Uint8Array)=>btoa(String.fromCharCode(...v));
async function seal(value:string,root:string){
  const enc=new TextEncoder(),material=await crypto.subtle.importKey('raw',enc.encode(root),'HKDF',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('Novel Web Agency credential vault v1'),info:enc.encode('AES-256-GCM tenant credential encryption')},material,{name:'AES-GCM',length:256},false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(value));
  return{iv:b64(iv),encrypted_value:b64(new Uint8Array(cipher))};
}
const root='test-credential-encryption-key-32-bytes-minimum';
function mockDb(rows:any[]){
  const calls:any[]=[];
  return{
    calls,
    async queryFirst(sql:string){calls.push(['queryFirst',sql]);if(sql.includes('FROM websites'))return{id:'site-1',client_id:'client-1',status:'active'};if(sql.includes('FROM website_integrations'))return{id:'int-1',client_id:'client-1',website_id:'site-1',feature:'sms',provider:'twilio',mode:'external',status:'connected',settings_json:'{}'};if(sql.includes('integration_provider_catalogue'))return null;return null;},
    async query(sql:string){calls.push(['query',sql]);if(sql.includes('client_integration_credentials'))return rows;return[];},
    async execute(sql:string,params:any[]){calls.push(['execute',sql,params]);return{success:true,changes:1};}
  };
}
afterEach(()=>{executeProviderAction.mockReset();});

describe('Novel unified integration resolver',()=>{
  it('prefers a connected client-owned credential over agency credentials',async()=>{
    const client=await seal(JSON.stringify({account_sid:'CLIENT',auth_token:'secret',from_number:'+15551234567'}),root);
    const agency=await seal(JSON.stringify({account_sid:'AGENCY',auth_token:'secret',from_number:'+15551234567'}),root);
    const db=mockDb([
      {id:'client-cred',client_id:'client-1',website_id:'site-1',provider_key:'twilio',provider:'other',credential_owner:'client',connection_status:'connected',...client},
      {id:'agency-cred',client_id:'client-1',website_id:null,provider_key:'twilio',provider:'other',credential_owner:'agency',connection_status:'connected',...agency}
    ]);
    executeProviderAction.mockResolvedValue({ok:true,provider:'twilio',message:'Queued',data:{message_sid:'SM1'}});
    const result=await executeUnifiedIntegrationAction(db,{CREDENTIALS_ENCRYPTION_KEY:root},'site-1','sms','send_sms',{to:'+15557654321',message:'Hello'},'req-test');
    expect(result.ok).toBe(true);
    expect(result.credential_owner).toBe('client');
    expect(executeProviderAction).toHaveBeenCalledWith(expect.objectContaining({provider:'twilio',secret:JSON.stringify({account_sid:'CLIENT',auth_token:'secret',from_number:'+15551234567'})}));
    expect(db.calls.some(x=>x[1]?.includes('integration_usage_events'))).toBe(true);
  });

  it('falls back to an agency-owned credential when no connected client credential exists',async()=>{
    const agency=await seal(JSON.stringify({account_sid:'AGENCY',auth_token:'secret',from_number:'+15551234567'}),root);
    const db=mockDb([{id:'agency-cred',client_id:'client-1',website_id:null,provider_key:'twilio',provider:'other',credential_owner:'agency',connection_status:'connected',...agency}]);
    executeProviderAction.mockResolvedValue({ok:true,provider:'twilio',message:'Queued'});
    const result=await executeUnifiedIntegrationAction(db,{CREDENTIALS_ENCRYPTION_KEY:root},'site-1','sms','send_sms',{to:'+15557654321',message:'Hello'},'req-test');
    expect(result.ok).toBe(true);
    expect(result.credential_owner).toBe('agency');
  });

  it('fails closed when no connected credential is available',async()=>{
    const db=mockDb([]);
    const result=await executeUnifiedIntegrationAction(db,{CREDENTIALS_ENCRYPTION_KEY:root},'site-1','sms','send_sms',{},'req-test');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(executeProviderAction).not.toHaveBeenCalled();
  });

  it('rejects inactive or unknown websites before looking up credentials',async()=>{
    const db=mockDb([]);
    db.queryFirst=async(sql:string)=>sql.includes('FROM websites')?{id:'site-1',client_id:'client-1',status:'suspended'}:null;
    const result=await executeUnifiedIntegrationAction(db,{CREDENTIALS_ENCRYPTION_KEY:root},'site-1','sms','send_sms',{},'req-test');
    expect(result.status).toBe(404);
    expect(executeProviderAction).not.toHaveBeenCalled();
  });
});
