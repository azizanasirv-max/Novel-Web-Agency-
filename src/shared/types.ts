/**
 * Shared Type Definitions for NexusWeb Agency Platform
 */

export type UserRole = 'admin' | 'client';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  client_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Client {
  id: string;
  name: string;
  company: string;
  contact_email: string;
  status: 'active' | 'suspended' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface Website {
  id: string;
  client_id: string;
  name: string;
  slug: string;
  status: 'draft' | 'active' | 'suspended' | 'archived';
  config_json: string;
  created_at: string;
  updated_at: string;
}

export interface Domain {
  id: string;
  website_id: string;
  client_id: string;
  domain_name: string;
  is_primary: number;
  status: 'pending' | 'active' | 'failed' | 'dns_verification';
  created_at: string;
  updated_at: string;
}

export interface Session {
  id: string;
  user_id: string;
  token: string;
  expires_at: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface MagicLinkToken {
  id: string;
  email: string;
  token_hash: string;
  type: 'magic_link';
  expires_at: string;
  used: number;
  created_at: string;
}

export interface AuditEvent {
  id: string;
  user_id: string | null;
  client_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details_json: string | null;
  ip_address: string | null;
  created_at: string;
}

export interface AuthContext {
  user: User;
  session: Session;
}
