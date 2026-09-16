-- Intimações e editais do DJEN (comunica.pje.jus.br) por advogado.
-- Ver docs/entregas/005-juridico-intimacoes-djen.md.
--
-- Fica no schema judicial (só existe no banco jurídico) e não no "User" do
-- Prisma, que é o mesmo schema aplicado ao banco contábil (guardrails 3.1).
--
-- Roda do zero toda vez (packages/judicial-store/src/migrate.ts não tem
-- tabela de controle): tudo precisa ser seguro de reaplicar.

-- Identidades de OAB confirmadas pela equipe. Número + sufixo + seccional:
-- o número sozinho não é único no Brasil, e o filtro do DJEN compara string
-- exata ("123456" não encontra "123456N"). Cada linha é uma confirmação
-- humana — a descoberta automática só sugere.
CREATE TABLE IF NOT EXISTS judicial.lawyer_oabs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES "Organization"(id),
  user_id uuid NOT NULL REFERENCES "User"(id),
  number text NOT NULL CHECK (number ~ '^[0-9]{1,6}$'),
  suffix text NOT NULL DEFAULT '' CHECK (suffix ~ '^([A-Z]{0,2}|-[A-Z]|/[A-Z])$'),
  uf text NOT NULL CHECK (uf IN (
    'AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT',
    'PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'
  )),
  confirmed_by uuid NOT NULL REFERENCES "User"(id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  -- Primeira varredura completa desta identidade. Até lá, o que ela traz é
  -- referência, não novidade (consulta inicial não notifica o passado).
  baseline_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (organization_id, id)
);
-- Uma identidade ativa pertence a um único advogado do escritório: duas
-- pessoas com a mesma OAB ativa receberiam as intimações uma da outra.
CREATE UNIQUE INDEX IF NOT EXISTS lawyer_oabs_active
  ON judicial.lawyer_oabs(organization_id, number, suffix, uf) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS lawyer_oabs_user
  ON judicial.lawyer_oabs(organization_id, user_id) WHERE revoked_at IS NULL;

-- Estado da varredura por advogado. Fila própria, separada de
-- judicial.queries: aquela exige processo e vínculo de contato aprovado
-- (grant) para cada consulta; aqui não há processo nem contato, e afrouxar
-- aquelas chaves enfraqueceria a verificação de acesso do claim().
CREATE TABLE IF NOT EXISTS judicial.djen_sweeps (
  organization_id uuid NOT NULL REFERENCES "Organization"(id),
  user_id uuid NOT NULL REFERENCES "User"(id),
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  -- Falhas consecutivas; zera no sucesso.
  failures integer NOT NULL DEFAULT 0,
  last_started_at timestamptz,
  last_success_at timestamptz,
  -- Último dia (data de disponibilização) coberto por varredura completa. A
  -- próxima recomeça antes dele: falha não abre buraco (falha de consulta não
  -- significa ausência de novidades).
  covered_until date,
  last_error_code text,
  -- tribunaisDefasados da última varredura; NULL = não verificado.
  stale_tribunals jsonb,
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS djen_sweeps_due ON judicial.djen_sweeps(next_run_at);

CREATE TABLE IF NOT EXISTS judicial.djen_communications (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES "Organization"(id),
  user_id uuid NOT NULL REFERENCES "User"(id),
  djen_id bigint NOT NULL,
  djen_hash text NOT NULL,
  tribunal text NOT NULL,
  court_unit text NOT NULL,
  process_number text NOT NULL,
  communication_type text NOT NULL,
  document_type text,
  medium text NOT NULL CHECK (medium IN ('diario','edital','desconhecido')),
  available_on date NOT NULL,
  content text NOT NULL,
  link text,
  active boolean NOT NULL,
  cancellation jsonb,
  recipients jsonb NOT NULL,
  lawyers jsonb NOT NULL,
  -- Identidade que a comunicação cita ("123456N/MG"); NULL quando a API a
  -- devolveu no filtro mas a OAB não aparece na lista de advogados. Mantida
  -- para conferência, nunca descartada.
  matched_oab text,
  -- true = veio na varredura inicial da identidade: referência, sem alerta.
  baseline boolean NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES "User"(id),
  UNIQUE (organization_id, user_id, djen_id),
  UNIQUE (organization_id, id)
);
CREATE INDEX IF NOT EXISTS djen_communications_lawyer
  ON judicial.djen_communications(organization_id, user_id, available_on DESC, djen_id DESC);
CREATE INDEX IF NOT EXISTS djen_communications_pending
  ON judicial.djen_communications(organization_id, acknowledged_at, first_seen_at)
  WHERE baseline = false;
