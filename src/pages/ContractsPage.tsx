import React, { useEffect, useState } from 'react';

const initialAgreement = `WEBSITE DESIGN, DEVELOPMENT & MAINTENANCE AGREEMENT

1. PARTIES
Service Provider: Novel Web Agency
Legal name: [AGENCY LEGAL NAME]
Address: [AGENCY ADDRESS]
Email: [AGENCY EMAIL]

Client legal name: [CLIENT FULL NAME]
Business name: [CLIENT BUSINESS NAME]
Address: [CLIENT ADDRESS]
Email: [CLIENT EMAIL]

Effective date: [DATE]

2. SERVICES AND SCOPE
The Service Provider will provide the website design, development, publishing and maintenance services listed in the Project Scope below. Only expressly listed services are included.

3. FEES AND PAYMENT
The Client will select one fixed-price option at checkout: Website Launch at USD $499.99 one-time; Essential Website Care at USD $99.99 per month; or Growth Website Care at USD $149.99 per month. The selected Whop plan and its payment receipt form the fee schedule for this Agreement. The applicable selected-plan charge must be successfully paid before development begins. Monthly subscriptions renew every 30 days and may be cancelled before the next billing period under the terms below. Additional work requires written approval and may incur additional fees.

4. PROJECT TIMELINE
Work begins after this Agreement is signed, payment for the selected plan is confirmed, and the Client supplies required materials. Estimated delivery: [ESTIMATED DELIVERY DATE]. Delays caused by missing information, late approvals or third-party services may extend this estimate.

5. CLIENT RESPONSIBILITIES
The Client will provide accurate business information, lawful images and content, timely feedback, and access reasonably required to deliver the agreed services.

6. REVISIONS AND APPROVAL
Included revision rounds: [NUMBER]. Revisions cover reasonable changes within the agreed scope. New features or substantial scope changes require a separate written agreement. The Client will review and approve the website before publication.

7. OWNERSHIP AND HANDOVER
After all amounts due are paid, the Client owns the final custom website materials specifically created and paid for under this Agreement, excluding third-party materials, pre-existing tools, reusable components and software. The Client retains ownership of its supplied content, logos and images. Domain ownership should remain with the Client wherever practicable. The Service Provider will provide the agreed handover and access details after completion and payment.

8. HOSTING AND MAINTENANCE
Maintenance includes routine updates, reasonable content corrections and basic troubleshooting as specified in the scope. Domain registration, premium licenses, third-party services and external costs are excluded unless expressly listed. Continuous uninterrupted availability is not guaranteed.

9. THIRD-PARTY SERVICES AND RESULTS
Third-party platforms remain subject to their own terms and availability. No search ranking, traffic, lead, sales or revenue outcome is guaranteed unless expressly agreed in writing.

10. CONFIDENTIALITY
Each Party will take reasonable care to protect confidential information received during this engagement and use it only for purposes related to this Agreement.

11. CANCELLATION AND REFUNDS
Either Party may request termination by written notice. The Client remains responsible for services already performed and approved expenses. Refunds will be assessed according to work completed, applicable law and mandatory consumer rights. Monthly maintenance may be cancelled before the next billing period; outstanding amounts remain payable.

12. LIMITATION OF LIABILITY
To the extent permitted by law, neither Party is liable for indirect or consequential losses. Nothing excludes liability that cannot legally be excluded, including fraud or intentional misconduct.

13. GOVERNING LAW AND DISPUTES
The Parties will first attempt to resolve disputes in good faith. Governing law and venue: [COUNTRY / STATE / JURISDICTION].

14. ELECTRONIC SIGNATURES
The Parties agree to sign electronically. The electronic signatures and associated signing record are intended to evidence acceptance, subject to applicable law. This Agreement takes effect when both required signers have completed signing.

15. ENTIRE AGREEMENT
This Agreement and the Project Scope below form the entire agreement concerning the services. Changes must be recorded in writing and accepted by both Parties.

PROJECT SCOPE
Project name: [PROJECT NAME]
Website type: [WEBSITE TYPE]
Included deliverables: [DELIVERABLES]
Excluded services: [EXCLUSIONS]
Estimated start: [START DATE]
Estimated delivery: [DELIVERY DATE]
Revision rounds: [NUMBER]
Setup fee: [SETUP FEE]
Monthly maintenance: [MONTHLY FEE]
Additional terms: [ADDITIONAL TERMS]

SIGNATURES

SERVICE PROVIDER — Novel Web Agency
Authorized representative: [AGENCY REPRESENTATIVE]
Both parties sign on the SignWell signature page attached to this agreement.

CLIENT
Full legal name: [CLIENT FULL NAME]
Authorized representative: [CLIENT REPRESENTATIVE]


END OF AGREEMENT`;

export const ContractsPage: React.FC<{ user: any; navigate: (path: string) => void }> = ({ user, navigate }) => {
  const admin = user?.role === 'admin';
  const [body,setBody]=useState(initialAgreement);
  const [version,setVersion]=useState(1);
  const [versions,setVersions]=useState<any[]>([]);
  const [clients,setClients]=useState<any[]>([]);
  const [clientId,setClientId]=useState('');
  const [contracts,setContracts]=useState<any[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [signingUrl,setSigningUrl]=useState('');

  const request=async(url:string,init?:RequestInit)=>{const r=await fetch(url,init);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.message||d.error||'Request failed');return d;};
  const load=async()=>{
    setBusy(true);setMessage('');
    try{
      if(admin){
        const [t,c]=await Promise.all([request('/api/contracts/template'),request('/api/admin/clients')]);
        if(t.template){setBody(t.draft?.body||t.template.body);setVersion(t.template.version);}setVersions(t.versions||[]);
        setClients(c.clients||[]);
      }
      const d=await request('/api/contracts');setContracts(d.contracts||[]);
    }catch(e:any){setMessage(e.message);}finally{setBusy(false);}
  };
  useEffect(()=>{void load();},[user?.id]);
  const save=async()=>{setBusy(true);setMessage('');try{const d=await request('/api/contracts/template',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({title:'Website Design, Development & Maintenance Agreement',body})});setMessage('Draft saved. Existing and new contracts continue using the currently published version until you publish this draft.');}catch(e:any){setMessage(e.message);}finally{setBusy(false);}};
  const publish=async()=>{setBusy(true);setMessage('');try{const d=await request('/api/contracts/template/publish',{method:'POST'});setVersion(d.template.version);setVersions(v=>[{version:d.template.version,title:d.template.title,created_at:d.template.updated_at},...v]);setMessage('Published version '+d.template.version+'. Existing contracts remain unchanged.');}catch(e:any){setMessage(e.message);}finally{setBusy(false);}};
  const send=async()=>{if(!clientId)return;setBusy(true);setMessage('');try{const d=await request('/api/contracts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({client_id:clientId})});setMessage('Contract sent for electronic signature.');setSigningUrl(d.agency_signing_url||'');await load();}catch(e:any){setMessage(e.message);}finally{setBusy(false);}};
  const refresh=async(id:string)=>{setBusy(true);try{await request('/api/contracts/'+encodeURIComponent(id)+'/refresh',{method:'POST'});await load();}catch(e:any){setMessage(e.message);}finally{setBusy(false);}};
  const download=async(id:string)=>{try{const r=await fetch('/api/contracts/'+encodeURIComponent(id)+'/pdf');if(!r.ok)throw new Error('The completed PDF is not available yet.');const blob=await r.blob();const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download='signed-contract.pdf';a.click();URL.revokeObjectURL(u);}catch(e:any){setMessage(e.message);}};
  return <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
    <header className="flex flex-wrap justify-between gap-3"><div><button onClick={()=>navigate(admin?'/admin':'/portal')} className="text-sm text-indigo-600">← Dashboard</button><h1 className="text-2xl font-bold mt-2">Contracts</h1><p className="text-sm text-slate-500">Editable master agreement, client signing and completed copies.</p></div><button onClick={()=>void load()} className="rounded-lg border px-3 py-2 text-sm">Refresh</button></header>
    {message&&<div role="status" className="rounded-lg border p-3 text-sm">{message}</div>}
    {admin&&<section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">Master contract editor</h2><p className="text-xs text-slate-500">Current version {version}. Replace all text or edit individual clauses. Saving creates a new version.</p></div><span className="text-xs text-slate-500">Future contracts only</span></div><textarea value={body} onChange={e=>setBody(e.target.value)} rows={28} className="w-full rounded-xl border p-4 font-mono text-sm leading-6 bg-transparent"/><div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void save()} className="rounded-lg bg-indigo-600 text-white px-4 py-2 text-sm">Save draft</button><button disabled={busy} onClick={()=>void publish()} className="rounded-lg border px-4 py-2 text-sm">Publish version</button><button onClick={()=>setBody(initialAgreement)} className="rounded-lg border px-4 py-2 text-sm">Restore default draft</button></div><div className="text-xs text-slate-500">Saved versions: {versions.map(v=><span key={v.version} className="inline-block mr-2 mt-2 rounded bg-slate-100 dark:bg-slate-800 px-2 py-1">v{v.version} · {new Date(v.created_at).toLocaleDateString()}</span>)}</div><p className="text-xs text-slate-500">SignWell automatically appends a signature page requiring both the agency and client to sign.</p></section>}
    {admin&&<section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><h2 className="font-semibold">Create and send a client contract</h2><div className="flex flex-wrap gap-2"><select value={clientId} onChange={e=>setClientId(e.target.value)} className="min-w-0 flex-1 rounded-lg border p-3 bg-transparent"><option value="">Select client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.company||c.name} · {c.contact_email}</option>)}</select><button disabled={busy||!clientId} onClick={()=>void send()} className="rounded-lg bg-indigo-600 text-white px-4 py-3 text-sm">Send for signature</button></div>{signingUrl&&<a className="text-sm text-indigo-600 underline" href={signingUrl} target="_blank" rel="noreferrer">Open agency signing session</a>}</section>}
    <section className="rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3"><h2 className="font-semibold">{admin?'Issued contracts':'Your agreements'}</h2>{contracts.length===0?<p className="text-sm text-slate-500">No contracts yet.</p>:contracts.map(c=><article key={c.id} className="rounded-xl border p-4 space-y-2"><div className="flex flex-wrap justify-between gap-2"><div><b>{c.title}</b><p className="text-xs text-slate-500">Version {c.template_version} · {new Date(c.created_at).toLocaleString()}</p></div><span className="text-xs rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1">{c.status}</span></div>{c.client_signing_url&&!admin&&c.status!=='completed'&&<a href={c.client_signing_url} target="_blank" rel="noreferrer" className="inline-block rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm">Review and sign agreement</a>}{c.agency_signing_url&&admin&&c.status!=='completed'&&<a href={c.agency_signing_url} target="_blank" rel="noreferrer" className="inline-block rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm">Sign as agency</a>}{c.status!=='completed'&&<button onClick={()=>void refresh(c.id)} className="rounded-lg border px-3 py-2 text-sm">Refresh signing status</button>}{c.status==='completed'&&<button onClick={()=>void download(c.id)} className="rounded-lg border px-3 py-2 text-sm">Download signed PDF and audit trail</button>}</article>)}</section>
  </main>;
};
