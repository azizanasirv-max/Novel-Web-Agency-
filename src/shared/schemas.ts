import { z } from 'zod';

export const RequestMagicLinkSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
});

export type RequestMagicLinkInput = z.infer<typeof RequestMagicLinkSchema>;

export const VerifyMagicLinkSchema = z.object({
  token: z.string().min(8, 'Invalid authentication token'),
});

export type VerifyMagicLinkInput = z.infer<typeof VerifyMagicLinkSchema>;

export const CreateClientSchema = z.object({
  name: z.string().min(2, 'Client contact name must be at least 2 characters'),
  company: z.string().min(2, 'Company name must be at least 2 characters'),
  contact_email: z.string().email('Valid contact email is required'),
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
