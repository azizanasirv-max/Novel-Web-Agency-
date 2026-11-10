export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailDeliveryResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface EmailSenderConfig {
  resendApiKey?: string;
  fromEmail?: string;
  appUrl?: string;
}

/**
 * Server-side email delivery service.
 * Supports Resend API integration via RESEND_API_KEY binding,
 * falling back safely with a clear configuration message in production.
 */
export async function sendTransactionalEmail(
  message: EmailMessage,
  config: EmailSenderConfig
): Promise<EmailDeliveryResult> {
  const apiKey = config.resendApiKey || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  const fromEmail = config.fromEmail || (typeof process !== 'undefined' ? process.env?.EMAIL_FROM : undefined) || 'Novel Web Agency <auth@nexusweb.agency>';

  if (!apiKey) {
    return {
      success: false,
      error: 'TRANSACTIONAL_EMAIL_NOT_CONFIGURED: Missing RESEND_API_KEY binding.'
    };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html || `<p>${message.text}</p>`
      })
    });

    if (!res.ok) {
      // Sanitized status only: Avoid leaking raw provider response bodies, error structures, or echoed headers
      return {
        success: false,
        error: `EMAIL_DISPATCH_FAILED (HTTP ${res.status})`
      };
    }

    const data = await res.json().catch(() => ({}));
    return {
      success: true,
      messageId: (data as any)?.id || 'sent'
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network exception during email dispatch'
    };
  }
}
