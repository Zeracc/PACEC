CREATE SCHEMA IF NOT EXISTS judicial;
CREATE TABLE IF NOT EXISTS judicial.cases (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES "Organization"(id),
 process_number text NOT NULL, title text NOT NULL,
 tribunal text NOT NULL DEFAULT 'TJMG_1G' CHECK (tribunal = 'TJMG_1G'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id, process_number), UNIQUE (organization_id, id)
);
CREATE TABLE IF NOT EXISTS judicial.grants (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL,
 case_id uuid NOT NULL, contact_id uuid NOT NULL REFERENCES "Contact"(id),
 verified_phone text NOT NULL, approved_by uuid NOT NULL REFERENCES "User"(id),
 approved_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 FOREIGN KEY (organization_id, case_id) REFERENCES judicial.cases(organization_id, id),
 UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS grant_active ON judicial.grants(organization_id, case_id, contact_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS judicial.queries (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, case_id uuid NOT NULL,
 grant_id uuid NOT NULL, request_key text NOT NULL,
 requested_by uuid NOT NULL REFERENCES "User"(id),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','COMPLETED','FAILED','CANCELED')),
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz, lease_token uuid,
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 error_code text,
 FOREIGN KEY (organization_id, case_id) REFERENCES judicial.cases(organization_id, id),
 FOREIGN KEY (organization_id, grant_id) REFERENCES judicial.grants(organization_id, id),
 UNIQUE (organization_id, request_key)
);
CREATE INDEX IF NOT EXISTS queries_pending ON judicial.queries(status, available_at);
CREATE TABLE IF NOT EXISTS judicial.snapshots (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, case_id uuid NOT NULL,
 query_id uuid NOT NULL UNIQUE REFERENCES judicial.queries(id),
 snapshot jsonb NOT NULL, comparison jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (organization_id, case_id) REFERENCES judicial.cases(organization_id, id)
);
CREATE INDEX IF NOT EXISTS snapshots_case ON judicial.snapshots(organization_id, case_id, created_at DESC);
CREATE TABLE IF NOT EXISTS judicial.audit (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, actor_id uuid,
 action text NOT NULL, entity_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
