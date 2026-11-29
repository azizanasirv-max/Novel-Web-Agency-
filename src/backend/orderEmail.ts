import type { Env } from './middleware/authMiddleware';

function escapeEmailHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch] || ch));
}

export async function sendAgreementCopy(_env: Env['Bindings'] | undefined,_input: { email:string; signer:string; snapshot:any; acceptanceId:string }):Promise<{status:'pending_configuration'|'sent'|'failed';email_id?:string;error:string|null}>{
 return {status:'pending_configuration',error:'Email delivery is paused while the agency replaces its email provider. The accepted agreement remains available in the client portal.'};
}
