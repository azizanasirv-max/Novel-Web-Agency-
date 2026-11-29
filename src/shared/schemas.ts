import { z } from 'zod';

export const VerifyMagicLinkSchema = z.object({
  token: z.string().min(8, 'Invalid authentication token'),
});

export type VerifyMagicLinkInput = z.infer<typeof VerifyMagicLinkSchema>;

export const CreateClientSchema = z.object({
  name: z.string().min(2, 'Client contact name must be at least 2 characters'),
  company: z.string().min(2, 'Company name must be at least 2 characters'),
  contact_email: z.string().email('Valid contact email is required'),
  service_scope: z.enum(['website_only','website_gbp']).default('website_only'),
  onboarding: z.record(z.string(), z.unknown()).optional().default({}),
});

export type CreateClientInput = z.infer<typeof CreateClientSchema>;

export const CreateWebsiteSchema = z.object({
  client_id: z.string().min(1, 'Client ID is required'),
  name: z.string().min(2, 'Website name must be at least 2 characters'),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens'),
  config_json: z.string().optional().default('{}'),
});

export type CreateWebsiteInput = z.infer<typeof CreateWebsiteSchema>;

export const CreateDomainSchema = z.object({
  website_id: z.string().min(1, 'Website ID is required'),
  client_id: z.string().min(1, 'Client ID is required'),
  domain_name: z.string().regex(/^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/, 'Please enter a valid domain name (e.g. client.com)'),
  is_primary: z.boolean().optional().default(true),
});

export type CreateDomainInput = z.infer<typeof CreateDomainSchema>;

export const CreateProspectSchema = z.object({
  business_name: z.string().min(2, 'Business name required'),
  contact_name: z.string().min(2, 'Contact name required'),
  contact_email: z.string().email('Valid email required'),
  phone: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  website_status: z.enum(['none', 'outdated', 'active', 'redesign']).default('none'),
  source: z.enum(['direct', 'referral', 'outbound', 'ads']).default('direct'),
  qualification_status: z.enum(['lead', 'qualified', 'converted', 'archived']).default('lead'),
  notes: z.string().optional().nullable(),
});

export const UpdateProspectSchema = CreateProspectSchema.partial().extend({
  qualification_status: z.enum(['lead', 'qualified', 'converted', 'archived']).optional(),
});

export const CreateProjectSchema = z.object({
  client_id: z.string().min(1, 'Client ID required'),
  website_id: z.string().optional().nullable(),
  name: z.string().min(2, 'Project name required'),
  status: z.enum(['onboarding', 'development', 'approval', 'launch', 'completed']).default('onboarding'),
  setup_payment_status: z.enum(['pending', 'paid', 'refunded']).default('pending'),
});

export const CreatePaymentSchema = z.object({
  client_id: z.string().min(1, 'Client ID required'),
  project_id: z.string().optional().nullable(),
  amount_cents: z.number().int().positive('Amount must be positive'),
  currency: z.string().default('USD'),
  payment_type: z.enum(['setup', 'maintenance_subscription']).default('setup'),
  status: z.enum(['pending', 'succeeded', 'failed']).default('succeeded'),
  whop_transaction_id: z.string().optional().nullable(),
});

export const CreateClientRequestSchema = z.object({
  website_id: z.string().optional().nullable(),
  title: z.string().min(3, 'Title required'),
  description: z.string().min(5, 'Description required'),
});

export const UpdateClientRequestSchema = z.object({
  status: z.enum(['submitted', 'in_progress', 'completed', 'declined']).optional(),
  agency_response: z.string().optional().nullable(),
});


export const CreateServiceSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).optional().nullable(),
  category: z.enum(['website', 'maintenance', 'design', 'other']).default('other'),
  pricing_model: z.enum(['one_time', 'monthly', 'custom']).default('one_time'),
  base_price_cents: z.number().int().min(0).default(0),
  currency: z.string().trim().length(3).default('USD').transform(v => v.toUpperCase()),
  is_active: z.boolean().default(true)
});

export const UpdateServiceSchema = CreateServiceSchema.partial();

export const AssignClientServiceSchema = z.object({
  service_id: z.string().min(1),
  agreed_price_cents: z.number().int().min(0),
  billing_frequency: z.enum(['one_time', 'monthly']).default('one_time'),
  start_date: z.string().date().optional(),
  notes: z.string().trim().max(1000).optional().nullable()
});

export const UpdateClientServiceSchema = z.object({
  status: z.enum(['active', 'paused', 'cancelled']).optional(),
  agreed_price_cents: z.number().int().min(0).optional(),
  billing_frequency: z.enum(['one_time', 'monthly']).optional(),
  notes: z.string().trim().max(1000).optional().nullable()
});

export const UpdateClientStatusSchema = z.object({
  status: z.enum(['active', 'suspended', 'archived'])
});


export const UpdateProjectOperationsSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  website_id: z.string().nullable().optional(),
  status: z.enum(['onboarding', 'development', 'approval', 'launch', 'completed']).optional(),
  setup_payment_status: z.enum(['pending', 'paid', 'refunded']).optional(),
  due_date: z.string().date().nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigned_to: z.string().trim().max(120).nullable().optional(),
  internal_notes: z.string().trim().max(5000).nullable().optional()
}).refine(value => Object.keys(value).length > 0, 'At least one project field is required');

export const CreateProjectUpdateSchema = z.object({
  message: z.string().trim().min(2).max(5000),
  visibility: z.enum(['client', 'internal']).default('client')
});
