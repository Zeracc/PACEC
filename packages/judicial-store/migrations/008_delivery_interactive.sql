-- Reply buttons (e.g. the office menu) sent with the delivery text.
ALTER TABLE judicial.deliveries
  ADD COLUMN IF NOT EXISTS interactive jsonb;
