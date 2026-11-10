import { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { DBAdapter, getDb } from './db';
import { User, Session, AuthContext } from '../shared/types';
import { sendTransactionalEmail, EmailSenderConfig } from './email';
import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'nexus_session';
export const MAGIC_LINK_EXPIRY_MINUTES = 15;
export const SESSION_EXPIRY_DAYS = 7;

/**
 * Hash a plain text token securely using SHA-256
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Generate a cryptographically secure magic link token
 */
export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export interface RequestMagicLinkOptions {
  isProduction?: boolean;
  appUrl?: string;
  emailConfig?: EmailSenderConfig;
}

export interface RequestMagicLinkResult {
  success: boolean;
  token?: string; // ONLY returned in non-production environments
  message: string;
  deliveryStatus?: 'sent' | 'dev_captured' | 'failed';
  error?: string;
}

/**
 * Redacts email for safe logging without exposing full recipient PII.
 * e.g., 'admin@novelagency.com' -> 'a***n@nexusweb.agency'
 */
export function maskEmail(email: string): string {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  if (local.length <= 2) {
    return `${local[0] || '*'}***@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

/**
 * Request a Magic Link for an email address.
 * In production:
 * - Never leaks user existence (generic message).
 * - Delivers token via transactional email provider.
 * - Fails safely if email configuration is missing or dispatch fails.
 * - NEVER leaks raw token in production HTTP response.
 * In development:
 * - Generates token and exposes it for local test sandbox.
 */
export async function requestMagicLink(
  db: DBAdapter,
  email: string,
  options: RequestMagicLinkOptions = {}
): Promise<RequestMagicLinkResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const isProd = options.isProduction ?? false;

  // Check if user exists
  const user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [normalizedEmail]);

  // If user does not exist: return generic success message to prevent user enumeration
  if (!user) {
    return {
      success: true,
      deliveryStatus: 'sent',
      message: 'If an account exists with this email address, a secure magic link has been sent.'
    };
  }

  // Invalidate any existing unused tokens for this email
  await db.execute("UPDATE access_tokens SET used = 1 WHERE email = ? AND type = 'magic_link'", [normalizedEmail]);

  // Generate token and hash
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);

  const expiresAt = new Date(Date.now() + MAGIC_LINK_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const tokenId = 'tok-' + crypto.randomUUID();

  // Save access_token
  await db.execute(
    'INSERT INTO access_tokens (id, email, token_hash, type, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    [tokenId, normalizedEmail, tokenHash, 'magic_link', expiresAt, new Date().toISOString()]
  );

  // Dispatch real email via Resend if in production OR if RESEND_API_KEY is configured in preview/development
  const resendApiKey = options.emailConfig?.resendApiKey || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined);
  const shouldDispatchEmail = isProd || Boolean(resendApiKey);

  if (shouldDispatchEmail) {
    const appUrl = options.appUrl || 'https://agency.example.com';
    const magicLinkUrl = `${appUrl}/login#token=${rawToken}`;

    const emailResult = await sendTransactionalEmail(
      {
        to: normalizedEmail,
        subject: 'Your Novel Web Agency Admin Login Link',
        text: `Click the link below to sign in to Novel Web Agency (valid for 15 minutes):\n\n${magicLinkUrl}\n\nIf you did not request this link, please ignore this email.`,
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <h2>Your Novel Web Agency Sign-In Link</h2>
            <p>Click the button below to sign in to your Novel Web Agency account. This link expires in 15 minutes and can only be used once.</p>
            <p style="margin: 24px 0;">
              <a href="${magicLinkUrl}" style="background-color: #4f46e5; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
                Sign In to Novel Web Agency
              </a>
            </p>
            <p style="color: #64748b; font-size: 13px;">Or copy and paste this URL into your browser:<br/><code>${magicLinkUrl}</code></p>
            <p style="color: #94a3b8; font-size: 12px; margin-top: 30px;">If you did not request this link, you can safely ignore this email.</p>
          </div>
        `
      },
      options.emailConfig || {}
    );

    if (!emailResult.success) {
      // Invalidate the generated token so a phantom token is not left active
      await db.execute('UPDATE access_tokens SET used = 1 WHERE id = ?', [tokenId]);

      // Server-side logging only - Redact recipient PII and avoid logging sensitive tokens
      console.error('[AUTH] Transactional email delivery failed for account:', {
        recipient: maskEmail(normalizedEmail),
        status: emailResult.error
      });

      if (isProd) {
        // Uniform generic response to prevent account enumeration in production
        return {
          success: true,
          deliveryStatus: 'failed',
          error: emailResult.error || 'EMAIL_DELIVERY_FAILED',
          message: 'If an account exists with this email address, a secure magic link has been sent.'
        };
      }

      // In non-production preview testing, report the provider error for debugging
      return {
        success: false,
        deliveryStatus: 'failed',
        error: emailResult.error || 'EMAIL_DELIVERY_FAILED',
        message: `Email delivery failed: ${emailResult.error}`
      };
    }

    if (isProd) {
      // Generic success response with ZERO token disclosure
      return {
        success: true,
        deliveryStatus: 'sent',
        message: 'If an account exists with this email address, a secure magic link has been sent.'
      };
    }

    return {
      success: true,
      deliveryStatus: 'sent',
      message: 'Magic link email sent successfully via Resend. Please check your inbox.'
    };
  }

  // Development mode: token returned for local DevSandbox drawer
  return {
    success: true,
    token: rawToken,
    deliveryStatus: 'dev_captured',
    message: 'Magic link generated successfully. Available in local development sandbox.'
  };
}

/**
 * Verify a magic link token and create a session.
 * ATOMIC CLAIM (F-03):
 * Uses atomic conditional claim `UPDATE access_tokens SET used = 1 WHERE token_hash = ? AND used = 0 AND expires_at > ? RETURNING *`.
 * Exactly one concurrent request can successfully redeem the token.
 */
export async function verifyMagicLink(
  db: DBAdapter,
  rawToken: string,
  ipAddress: string | null = null,
  userAgent: string | null = null
): Promise<{ user: User; session: Session; cookieValue: string } | null> {
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();

  // ATOMIC REDEMPTION: Claim token conditionally and return record atomically
  const claimedToken = await db.queryFirst<{
    id: string;
    email: string;
    expires_at: string;
    used: number;
  }>(
    "UPDATE access_tokens SET used = 1 WHERE token_hash = ? AND type = 'magic_link' AND used = 0 AND expires_at > ? RETURNING *",
    [tokenHash, now]
  );

  // If no record returned, token is invalid, expired, or already claimed by a concurrent request
  if (!claimedToken) {
    return null;
  }

  // Find user associated with claimed token
  const user = await db.queryFirst<User>('SELECT * FROM users WHERE LOWER(email) = ?', [claimedToken.email]);
  if (!user) {
    return null;
  }

  // Create session
  const sessionToken = generateToken();
  const sessionId = 'sess-' + crypto.randomUUID();
  const sessionExpiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // Store only a one-way hash of the bearer credential. The raw value is returned
  // once to the caller for the HttpOnly cookie and is never persisted.
  await db.execute(
    'INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sessionId, user.id, hashToken(sessionToken), sessionExpiresAt, ipAddress, userAgent, now]
  );

  const session: Session = {
    id: sessionId,
    user_id: user.id,
    token: sessionToken,
    expires_at: sessionExpiresAt,
    ip_address: ipAddress,
    user_agent: userAgent,
    created_at: now
  };

  return {
    user,
    session,
    cookieValue: sessionToken
  };
}

/**
 * Validate a session token from Cookie or Bearer Header
 */
export async function validateSession(db: DBAdapter, token: string): Promise<AuthContext | null> {
  if (!token) return null;

  const now = new Date().toISOString();

  const result = await db.queryFirst<{
    session_id: string;
    user_id: string;
    token: string;
    expires_at: string;
    ip_address: string | null;
    user_agent: string | null;
    session_created_at: string;
    email: string;
    name: string;
    role: 'admin' | 'client';
    client_id: string | null;
    user_created_at: string;
    user_updated_at: string;
  }>(
    `SELECT 
      s.id as session_id, s.user_id, s.token, s.expires_at, s.ip_address, s.user_agent, s.created_at as session_created_at,
      u.email, u.name, u.role, u.client_id, u.created_at as user_created_at, u.updated_at as user_updated_at
     FROM sessions s
     JOIN users u ON s.user_id = u.id
     WHERE s.token IN (?, ?) AND s.expires_at > ?`,
    [hashToken(token), token, now]
  );

  if (!result) return null;

  // Opportunistically upgrade pre-existing plaintext sessions to hashed-at-rest
  // storage after their next successful authentication.
  if (result.token === token) {
    await db.execute('UPDATE sessions SET token = ? WHERE id = ? AND token = ?', [
      hashToken(token), result.session_id, token
    ]);
  }

  const user: User = {
    id: result.user_id,
    email: result.email,
    name: result.name,
    role: result.role,
    client_id: result.client_id,
    created_at: result.user_created_at,
    updated_at: result.user_updated_at
  };

  const session: Session = {
    id: result.session_id,
    user_id: result.user_id,
    // Keep the raw credential only in request-scoped memory for logout.
    // API responses must never serialize this field.
    token,
    expires_at: result.expires_at,
    ip_address: result.ip_address,
    user_agent: result.user_agent,
    created_at: result.session_created_at
  };

  return { user, session };
}

/**
 * Revoke session (logout)
 */
export async function revokeSession(db: DBAdapter, token: string): Promise<boolean> {
  const res = await db.execute('DELETE FROM sessions WHERE token IN (?, ?)', [hashToken(token), token]);
  return res.changes > 0;
}

/**
 * Helper to log security audit events
 */
export async function logAuditEvent(
  db: DBAdapter,
  userId: string | null,
  clientId: string | null,
  action: string,
  resourceType: string,
  resourceId: string | null = null,
  detailsObj: Record<string, any> | null = null,
  ipAddress: string | null = null
): Promise<void> {
  const eventId = 'audit-' + crypto.randomUUID();
  const detailsJson = detailsObj ? JSON.stringify(detailsObj) : null;
  const now = new Date().toISOString();

  await db.execute(
    'INSERT INTO audit_events (id, user_id, client_id, action, resource_type, resource_id, details_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [eventId, userId, clientId, action, resourceType, resourceId, detailsJson, ipAddress, now]
  );
}
