/**
 * Shared Type Definitions for Novel Web Agency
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
  preview_url?: string | null;
  approval_status?: 'not_ready' | 'review' | 'approved';
  approved_at?: string | null;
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
  cf_custom_hostname_id?: string | null;
  cf_ssl_status?: string | null;
  dns_instructions_json?: string | null;
  last_checked_at?: string | null;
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

export interface Prospect {
  id: string;
  business_name: string;
  contact_name: string;
  contact_email: string;
  phone: string | null;
  location: string | null;
  website_status: 'none' | 'outdated' | 'active' | 'redesign';
  source: 'direct' | 'referral' | 'outbound' | 'ads';
  qualification_status: 'lead' | 'qualified' | 'converted' | 'archived';
  notes: string | null;
  converted_client_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  client_id: string;
  website_id: string | null;
  name: string;
  status: 'onboarding' | 'development' | 'approval' | 'launch' | 'completed';
  setup_payment_status: 'pending' | 'paid' | 'refunded';
  due_date?: string | null;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  assigned_to?: string | null;
  internal_notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Payment {
  id: string;
  client_id: string;
  project_id: string | null;
  amount_cents: number;
  currency: string;
  payment_type: 'setup' | 'maintenance_subscription';
  invoice_stage?: 'deposit' | 'final_balance' | 'monthly_maintenance' | 'other';
  status: 'pending' | 'succeeded' | 'failed';
  whop_transaction_id: string | null;
  payment_method?: 'legacy' | 'cbe' | 'telebirr' | null;
  transaction_reference?: string | null;
  invoice_reference?: string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientRequest {
  id: string;
  client_id: string;
  website_id: string | null;
  title: string;
  description: string;
  status: 'submitted' | 'in_progress' | 'completed' | 'declined';
  agency_response: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebsiteHandover {
  id: string;
  client_id: string;
  website_id: string;
  domain_ownership_info: string;
  handover_status: 'active' | 'transfer_requested' | 'exported';
  export_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthContext {
  user: User;
  session: Session;
}



export interface Service {
  id: string;
  name: string;
  description: string | null;
  category: 'website' | 'maintenance' | 'design' | 'other';
  pricing_model: 'one_time' | 'monthly' | 'custom';
  base_price_cents: number;
  currency: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ClientService {
  id: string;
  client_id: string;
  service_id: string;
  status: 'active' | 'paused' | 'cancelled';
  agreed_price_cents: number;
  billing_frequency: 'one_time' | 'monthly';
  start_date: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  service_name?: string;
  service_category?: Service['category'];
}


export interface ProjectUpdate { id: string; project_id: string; client_id: string; author_user_id: string | null; message: string; visibility: 'client' | 'internal'; created_at: string; }
