import { Hono } from 'hono';
import crypto from 'node:crypto';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';

function contractText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function registerManualContractRoutes(app: Hono<Env>) {
  app.get('/api/admin/contracts', requireAdmin, async (c) => {
    const db = getDb(c.env?.DB);
    const contracts = await db.query<any>(
      "SELECT cc.id,cc.client_id,cc.title,cc.status,cc.manual_signing_url,cc.opened_at,cc.returned_at,cc.signed_pdf_filename,cc.signed_pdf_uploaded_at,cc.audit_certificate_filename,cc.audit_certificate_uploaded_at,cc.verified_at,cc.verified_by,cc.contract_hold,cc.admin_note,cc.created_at,cc.updated_at,cl.name AS client_name,cl.company AS client_company,cl.contact_email,cl.onboarding_stage,cl.payment_stage FROM client_contracts cc JOIN clients cl ON cl.id=cc.client_id WHERE cc.id=(SELECT newest.id FROM client_contracts newest WHERE newest.client_id=cc.client_id ORDER BY newest.created_at DESC LIMIT 1) ORDER BY cc.updated_at DESC"
    );
    return c.json({ contracts });
  });

  app.put('/api/admin/clients/:id/contract', requireAdmin, async (c) => {
    const clientId = c.req.param('id') || '';
    const body = await c.req.json().catch(() => ({}));
    const signingUrl = contractText(body.signing_url, 2048);
    const title = contractText(body.title || 'Website Services Agreement', 180) || 'Website Services Agreement';
    const note = contractText(body.admin_note, 2000) || null;
    if (!signingUrl) return c.json({ error: 'Validation Error', message: 'A signing URL is required.' }, 400);
    let parsed: URL;
    try { parsed = new URL(signingUrl); } catch { return c.json({ error: 'Validation Error', message: 'Enter a valid signing URL.' }, 400); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return c.json({ error: 'Validation Error', message: 'The signing URL must use HTTPS and cannot contain embedded credentials.' }, 400);
    const db = getDb(c.env?.DB);
    const client = await db.queryFirst<any>('SELECT id FROM clients WHERE id=?', [clientId]);
    if (!client) return c.json({ error: 'Not Found', message: 'Client not found.' }, 404);
    const id = 'contract-' + crypto.randomUUID();
    const now = new Date().toISOString();
    const admin = c.get('user');
    await db.execute("INSERT INTO client_contracts (id,client_id,template_version,title,body_snapshot,status,created_by,created_at,updated_at,manual_signing_url,contract_hold,admin_note) VALUES (?,?,?,?,?,'ready_to_sign',?,?,?,?,0,?)",
      [id, clientId, 1, title, 'Agreement authored and signed externally. NexusWeb stores the client-specific signing URL and verification record.', admin.id, now, now, signingUrl, note]);
    await db.execute("UPDATE clients SET onboarding_stage='contract',updated_at=? WHERE id=? AND payment_stage NOT IN ('paid','skipped_test')", [now, clientId]);
    await logAuditEvent(db, admin.id || null, clientId, 'CLIENT_CONTRACT_LINK_ASSIGNED', 'CLIENT_CONTRACT', id, { signing_host: parsed.hostname }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, contract: await db.queryFirst<any>('SELECT id,client_id,title,status,manual_signing_url,created_at,updated_at FROM client_contracts WHERE id=?', [id]) }, 201);
  });

  app.patch('/api/admin/contracts/:id', requireAdmin, async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const action = String(body.action || '');
    const note = body.admin_note === undefined ? null : contractText(body.admin_note, 2000);
    if (!['verify','reject','suspend','restore'].includes(action)) return c.json({ error: 'Validation Error', message: 'Unsupported contract action.' }, 400);
    const db = getDb(c.env?.DB);
    const contract = await db.queryFirst<any>('SELECT * FROM client_contracts WHERE id=?', [id]);
    if (!contract) return c.json({ error: 'Not Found', message: 'Contract not found.' }, 404);
    if (action === 'verify' && !contract.signed_pdf_uploaded_at) return c.json({ error: 'Document Required', message: 'Upload the completed signed PDF before verifying this contract.' }, 409);
    const now = new Date().toISOString();
    const admin = c.get('user');
    if (action === 'verify') {
      await db.execute("UPDATE client_contracts SET status='verified',contract_hold=0,verified_at=?,verified_by=?,admin_note=COALESCE(?,admin_note),updated_at=? WHERE id=?",
        [now, admin.id, note, now, id]);
      await db.execute("UPDATE clients SET onboarding_stage=CASE WHEN payment_stage='paid' THEN 'onboarding' WHEN ? IS NOT NULL THEN 'payment' ELSE 'contract' END,updated_at=? WHERE id=? AND onboarding_stage='contract_hold'",
        [contract.returned_at, now, contract.client_id]);
    } else if (action === 'reject' || action === 'suspend') {
      await db.execute("UPDATE client_contracts SET status=?,contract_hold=1,admin_note=COALESCE(?,admin_note),updated_at=? WHERE id=?",
        [action === 'reject' ? 'rejected' : 'suspended', note, now, id]);
      await db.execute("UPDATE clients SET onboarding_stage='contract_hold',updated_at=? WHERE id=?", [now, contract.client_id]);
    } else {
      const restored = contract.returned_at ? 'returned' : contract.opened_at ? 'opened' : 'ready_to_sign';
      await db.execute("UPDATE client_contracts SET status=?,contract_hold=0,admin_note=COALESCE(?,admin_note),updated_at=? WHERE id=?",
        [restored, note, now, id]);
      await db.execute("UPDATE clients SET onboarding_stage=CASE WHEN payment_stage='paid' THEN 'onboarding' WHEN ? IS NOT NULL THEN 'payment' ELSE 'contract' END,updated_at=? WHERE id=? AND onboarding_stage='contract_hold'",
        [contract.returned_at, now, contract.client_id]);
    }
    await logAuditEvent(db, admin.id, contract.client_id, 'CLIENT_CONTRACT_' + action.toUpperCase(), 'CLIENT_CONTRACT', id, { action }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, contract: await db.queryFirst<any>('SELECT id,client_id,status,contract_hold,verified_at,verified_by,admin_note,updated_at FROM client_contracts WHERE id=?', [id]) });
  });

  app.post('/api/admin/contracts/:id/documents', requireAdmin, async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const kind = String(body.document_type || 'signed_pdf');
    const fileBase64 = typeof body.file_base64 === 'string' ? body.file_base64 : '';
    const filename = contractText(body.filename, 120).replace(/[^A-Za-z0-9._-]/g, '_') || 'signed-contract.pdf';
    if (!['signed_pdf','audit_certificate'].includes(kind)) return c.json({ error: 'Validation Error', message: 'Unsupported document type.' }, 400);
    if (!fileBase64.startsWith('JVBERi0') || fileBase64.length > 700000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(fileBase64)) return c.json({ error: 'Validation Error', message: 'Upload a valid PDF no larger than 500 KB.' }, 400);
    const db = getDb(c.env?.DB);
    const contract = await db.queryFirst<any>('SELECT id,client_id FROM client_contracts WHERE id=?', [id]);
    if (!contract) return c.json({ error: 'Not Found', message: 'Contract not found.' }, 404);
    const now = new Date().toISOString();
    if (kind === 'signed_pdf') await db.execute("UPDATE client_contracts SET signed_pdf_base64=?,signed_pdf_filename=?,signed_pdf_uploaded_at=?,status='awaiting_verification',updated_at=? WHERE id=?",
      [fileBase64, filename, now, now, id]);
    else await db.execute("UPDATE client_contracts SET audit_certificate_base64=?,audit_certificate_filename=?,audit_certificate_uploaded_at=?,updated_at=? WHERE id=?",
      [fileBase64, filename, now, now, id]);
    await logAuditEvent(db, c.get('user').id, contract.client_id, 'CLIENT_CONTRACT_DOCUMENT_UPLOADED', 'CLIENT_CONTRACT', id, { document_type: kind, filename }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, document_type: kind, filename });
  });

  app.get('/api/admin/contracts/:id/download', requireAdmin, async (c) => {
    const id = c.req.param('id');
    const kind = c.req.query('type') === 'certificate' ? 'audit_certificate' : 'signed_pdf';
    const db = getDb(c.env?.DB);
    const contract = await db.queryFirst<any>('SELECT * FROM client_contracts WHERE id=?', [id]);
    if (!contract) return c.json({ error: 'Not Found', message: 'Contract not found.' }, 404);
    const encoded = kind === 'signed_pdf' ? contract.signed_pdf_base64 : contract.audit_certificate_base64;
    const filename = kind === 'signed_pdf' ? contract.signed_pdf_filename : contract.audit_certificate_filename;
    if (!encoded) return c.json({ error: 'Not Found', message: 'Document has not been uploaded.' }, 404);
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const safeName = String(filename || 'contract.pdf').replace(/[^A-Za-z0-9._-]/g, '_');
    return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="' + safeName + '"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  });

  app.post('/api/portal/onboarding/contract/open', requireAuth, async (c) => {
    const user = c.get('user');
    if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
    const db = getDb(c.env?.DB);
    const contract = await db.queryFirst<any>('SELECT * FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1', [user.client_id]);
    if (!contract || !contract.manual_signing_url) return c.json({ error: 'Not Ready', message: 'Your contract link has not been assigned yet.' }, 409);
    if (contract.contract_hold) return c.json({ error: 'On Hold', message: 'Your contract is on hold. Contact the agency.' }, 409);
    const now = new Date().toISOString();
    await db.execute("UPDATE client_contracts SET opened_at=COALESCE(opened_at,?),status=CASE WHEN status='ready_to_sign' THEN 'opened' ELSE status END,updated_at=? WHERE id=?", [now, now, contract.id]);
    await logAuditEvent(db, user.id, user.client_id, 'CLIENT_CONTRACT_LINK_OPENED', 'CLIENT_CONTRACT', contract.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true });
  });

  app.post('/api/portal/onboarding/contract/return', requireAuth, async (c) => {
    const user = c.get('user');
    if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
    const db = getDb(c.env?.DB);
    const contract = await db.queryFirst<any>('SELECT * FROM client_contracts WHERE client_id=? ORDER BY created_at DESC LIMIT 1', [user.client_id]);
    if (!contract || !contract.manual_signing_url) return c.json({ error: 'Not Ready', message: 'Your contract link has not been assigned yet.' }, 409);
    if (contract.contract_hold) return c.json({ error: 'On Hold', message: 'Your contract is on hold. Contact the agency.' }, 409);
    const now = new Date().toISOString();
    await db.execute("UPDATE client_contracts SET returned_at=COALESCE(returned_at,?),status=CASE WHEN status IN ('ready_to_sign','opened') THEN 'returned' ELSE status END,updated_at=? WHERE id=?", [now, now, contract.id]);
    await db.execute("UPDATE clients SET onboarding_stage='payment',updated_at=? WHERE id=? AND onboarding_stage='contract'", [now, user.client_id]);
    await logAuditEvent(db, user.id, user.client_id, 'CLIENT_RETURNED_FROM_CONTRACT', 'CLIENT_CONTRACT', contract.id, null, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, next_stage: 'payment' });
  });
}
