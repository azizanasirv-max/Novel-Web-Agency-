import type { Env } from './middleware/authMiddleware';

function escapeEmailHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch] || ch));
}

export async function sendAgreementCopy(
  env: Env['Bindings'] | undefined,
  input: { email: string; signer: string; snapshot: any; acceptanceId: string }
): Promise<{ status: 'pending_configuration' | 'sent' | 'failed'; email_id?: string; error: string | null }> {
  const apiKey = env?.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  if (!apiKey) return { status: 'pending_configuration', error: 'RESEND_API_KEY is not configured.' };
  const from = env?.EMAIL_FROM || env?.RESEND_FROM_EMAIL || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined) || 'Novel Web Agency <onboarding@resend.dev>';
  const sections = (input.snapshot.sections || []).map((section: any) =>
    '<h3>' + escapeEmailHtml(section.title) + '</h3><p>' + escapeEmailHtml(section.body) + '</p>'
  ).join('');
  const total = (Number(input.snapshot.total_cents || 0) / 100).toFixed(2);
  const html = [
    '<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#1e3027">',
    '<h2 style="color:#173d2b">Your accepted project agreement</h2>',
    '<p>Hello ' + escapeEmailHtml(input.signer) + ',</p>',
    '<p>This is a copy of the exact project agreement you accepted with Novel Web Agency.</p>',
    '<div style="padding:18px;background:#f5f4ed;border-radius:12px">',
    '<p><b>Agreement:</b> ' + escapeEmailHtml(input.snapshot.title) + '</p>',
    '<p><b>Version:</b> ' + escapeEmailHtml(input.snapshot.version) + '</p>',
    '<p><b>Package:</b> ' + escapeEmailHtml(input.snapshot.package_name) + '</p>',
    '<p><b>Project total:</b> $' + total + '</p>',
    '<p><b>Accepted by:</b> ' + escapeEmailHtml(input.signer) + '</p>',
    '<p><b>Accepted at:</b> ' + escapeEmailHtml(input.snapshot.accepted_at) + '</p>',
    '<p><b>Record reference:</b> ' + escapeEmailHtml(input.acceptanceId) + '</p>',
    '</div>', sections,
    '<p style="margin-top:28px;color:#66766c;font-size:12px">Keep this email for your records. Contact Novel Web Agency if you have questions about the agreement.</p>',
    '</div>'
  ].join('');
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [input.email],
        subject: 'Copy of your accepted Novel Web Agency agreement',
        html, tags: [{ name: 'type', value: 'agreement-copy' }]
      })
    });
    const result: any = await response.json().catch(() => ({}));
    if (!response.ok) return { status: 'failed', error: String(result.message || result.name || 'Email provider rejected the request.').slice(0, 300) };
    return { status: 'sent', email_id: String(result.id || ''), error: null };
  } catch (error: any) {
    return { status: 'failed', error: String(error?.message || 'Email delivery request failed.').slice(0, 300) };
  }
}
