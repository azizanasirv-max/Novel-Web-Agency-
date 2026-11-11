-- Persist the three existing hosted Whop checkout URLs and align the verified plan IDs.
ALTER TABLE whop_plan_config ADD COLUMN checkout_url TEXT;

INSERT INTO whop_company_config (id, company_id, created_at)
VALUES ('primary', 'biz_dNJUcgXngi3Nuv', datetime('now'))
ON CONFLICT(id) DO UPDATE SET company_id=excluded.company_id;

INSERT INTO whop_plan_config (plan_key, company_id, plan_id, checkout_url, created_at)
VALUES ('setup', 'biz_dNJUcgXngi3Nuv', 'plan_aZmDIs0YldukO', 'https://whop.com/checkout/plan_aZmDIs0YldukO', datetime('now'))
ON CONFLICT(plan_key) DO UPDATE SET company_id=excluded.company_id, plan_id=excluded.plan_id, checkout_url=excluded.checkout_url;

INSERT INTO whop_plan_config (plan_key, company_id, plan_id, checkout_url, created_at)
VALUES ('growth', 'biz_dNJUcgXngi3Nuv', 'plan_9cDfVILqtJRYb', 'https://whop.com/checkout/plan_9cDfVILqtJRYb', datetime('now'))
ON CONFLICT(plan_key) DO UPDATE SET company_id=excluded.company_id, plan_id=excluded.plan_id, checkout_url=excluded.checkout_url;

INSERT INTO whop_plan_config (plan_key, company_id, plan_id, checkout_url, created_at)
VALUES ('essential', 'biz_dNJUcgXngi3Nuv', 'plan_WYERnAakLFS7f', 'https://whop.com/checkout/plan_WYERnAakLFS7f', datetime('now'))
ON CONFLICT(plan_key) DO UPDATE SET company_id=excluded.company_id, plan_id=excluded.plan_id, checkout_url=excluded.checkout_url;
