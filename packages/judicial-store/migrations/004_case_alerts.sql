-- Advogado responsável pelo processo (opcional) e alertas de urgência
-- (prazo, pendência, retorno) — sinalizados manualmente pelo escritório,
-- não extraídos automaticamente do texto das movimentações do tribunal
-- (não existe fonte estruturada de prazo processual nos snapshots hoje).
--
-- Reaproveita "User" (schema Prisma compartilhado, mesma base física do
-- jurídico) pro advogado responsável — mesmo padrão já usado em
-- judicial.grants.approved_by e judicial.queries.requested_by.
--
-- Roda do zero toda vez (ver packages/judicial-store/src/migrate.ts, sem
-- tabela de controle de migrations aplicadas) — precisa ser seguro rodar
-- de novo mesmo já aplicado, por isso os IF NOT EXISTS.
ALTER TABLE judicial.cases
  ADD COLUMN IF NOT EXISTS assigned_lawyer_id uuid REFERENCES "User"(id);

CREATE TABLE IF NOT EXISTS judicial.case_alerts (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, case_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('PRAZO', 'PENDENCIA', 'RETORNO', 'OUTRO')),
  content text NOT NULL,
  due_at timestamptz,
  created_by uuid NOT NULL REFERENCES "User"(id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, case_id) REFERENCES judicial.cases(organization_id, id)
);
CREATE INDEX IF NOT EXISTS case_alerts_case ON judicial.case_alerts(case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS case_alerts_pending ON judicial.case_alerts(organization_id, resolved_at, created_at);
