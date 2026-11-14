-- Associate native appointments with a staff member when a business uses staff scheduling.
ALTER TABLE website_bookings ADD COLUMN staff_id TEXT REFERENCES website_staff(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_website_bookings_staff ON website_bookings(client_id,website_id,staff_id,requested_date,requested_time,status);
