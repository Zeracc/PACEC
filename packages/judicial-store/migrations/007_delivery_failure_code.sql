ALTER TABLE judicial.deliveries
  ADD COLUMN IF NOT EXISTS failure_code text;
