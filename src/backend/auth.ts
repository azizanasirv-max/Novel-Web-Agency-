import { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { DBAdapter, getDb } from './db';
import { User, Session, AuthContext } from '../shared/types';
import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'nexus_session'; // Legacy cookie; role-matched migration only.
export const ADMIN_SESSION_COOKIE_NAME = 'nexus_admin_session';
export const CLIENT_SESSION_COOKIE_NAME = 'nexus_client_session';

/** Redact email addresses in security audit metadata. */
export function maskEmail(email: string): string {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export const MAGIC_LINK_EXPIRY_MINUTES = 12 * 60;
export const SESSION_EXPIRY_DAYS = 30;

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

export const ADMIN_PASSWORD_ITERATIONS = 310000;
const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) => new Uint8Array(hex.match(/.{2}/g)?.map(x => parseInt(x, 16)) || []);
export async function hashAdminPassword(password: string, saltHex?: string) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ADMIN_PASSWORD_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return { passwordHash: toHex(new Uint8Array(bits)), passwordSalt: toHex(salt), iterations: ADMIN_PASSWORD_ITERATIONS };
}
export function secureHashEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
