ALTER TABLE judicial.queries ALTER COLUMN requested_by DROP NOT NULL;
CREATE TABLE IF NOT EXISTS judicial.inbound (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES "Organization"(id),
 instance_id text NOT NULL, external_id text NOT NULL, phone text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,instance_id,external_id)
);
CREATE INDEX IF NOT EXISTS inbound_phone ON judicial.inbound(organization_id,phone,created_at);
CREATE TABLE IF NOT EXISTS judicial.deliveries (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES "Organization"(id),
 inbound_id uuid NOT NULL UNIQUE REFERENCES judicial.inbound(id),
 instance_id text NOT NULL, phone text NOT NULL,
 grant_id uuid, query_id uuid REFERENCES judicial.queries(id),
 message text,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENDING','ACCEPTED','UNKNOWN','CANCELED')),
 started_at timestamptz, finished_at timestamptz, provider_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,grant_id) REFERENCES judicial.grants(organization_id,id)
);
CREATE INDEX IF NOT EXISTS deliveries_pending ON judicial.deliveries(status,created_at);
