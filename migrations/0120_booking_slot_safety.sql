-- Prevent two active requests from reserving the same website-local time slot.
CREATE UNIQUE INDEX IF NOT EXISTS idx_website_bookings_active_slot
ON website_bookings(website_id, booking_date, booking_time)
WHERE status IN ('requested','confirmed');
