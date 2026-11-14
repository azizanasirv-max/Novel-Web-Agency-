-- Prevent two active requests from reserving the same website-local time slot.
CREATE UNIQUE INDEX IF NOT EXISTS idx_website_bookings_active_slot
ON website_bookings(website_id, requested_date, requested_time)
WHERE status IN ('new','confirmed');
