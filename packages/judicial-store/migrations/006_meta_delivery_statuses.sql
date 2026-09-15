ALTER TABLE judicial.deliveries
  DROP CONSTRAINT IF EXISTS deliveries_status_check;

ALTER TABLE judicial.deliveries
  ADD CONSTRAINT deliveries_status_check CHECK (
    status IN (
      'PENDING','SENDING','ACCEPTED','SENT','DELIVERED','READ','FAILED',
      'UNKNOWN','BLOCKED','CANCELED'
    )
  );
