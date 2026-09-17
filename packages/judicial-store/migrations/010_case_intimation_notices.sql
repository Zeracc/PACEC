-- Intimação do DJEN ligada a processo do escritório e comunicação ao cliente
-- revisada pelo advogado. Ver docs/entregas/006-juridico-intimacao-processo.md.
--
-- Roda do zero toda vez (packages/judicial-store/src/migrate.ts não tem
-- tabela de controle): tudo precisa ser seguro de reaplicar.

-- O aviso ao cliente parte do escritório, não responde a uma mensagem
-- recebida. Continua único quando existe (UNIQUE aceita vários NULL).
ALTER TABLE judicial.deliveries ALTER COLUMN inbound_id DROP NOT NULL;

-- REPLY: resposta a mensagem recebida (tudo o que existia antes).
-- CASE_UPDATE_NOTICE: aviso curto aprovado pelo advogado ("responda VER").
-- CASE_UPDATE_SUMMARY: o resumo aprovado, enviado quando o cliente responde.
ALTER TABLE judicial.deliveries
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'REPLY',
  ADD COLUMN IF NOT EXISTS case_id uuid,
  ADD COLUMN IF NOT EXISTS communication_id uuid,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES "User"(id),
  -- Resumo revisado. Fica guardado no aviso até o cliente pedir.
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS summary_released_at timestamptz;

ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_case_fkey;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_case_fkey
  FOREIGN KEY (organization_id, case_id) REFERENCES judicial.cases(organization_id, id);
ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_communication_fkey;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_communication_fkey
  FOREIGN KEY (organization_id, communication_id)
  REFERENCES judicial.djen_communications(organization_id, id);

ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_kind_check;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_kind_check CHECK (
  (kind = 'REPLY' AND inbound_id IS NOT NULL)
  OR (kind = 'CASE_UPDATE_SUMMARY' AND inbound_id IS NOT NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL)
  OR (kind = 'CASE_UPDATE_NOTICE' AND inbound_id IS NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL
      AND approved_by IS NOT NULL AND summary IS NOT NULL)
);

-- Um aviso vivo por intimação e contato. Envio incerto (UNKNOWN) também
-- bloqueia: nunca é repetido, nem por um segundo clique.
CREATE UNIQUE INDEX IF NOT EXISTS deliveries_case_notice_active
  ON judicial.deliveries(organization_id, communication_id, grant_id)
  WHERE kind = 'CASE_UPDATE_NOTICE' AND status NOT IN ('CANCELED', 'BLOCKED', 'FAILED');
CREATE INDEX IF NOT EXISTS deliveries_case_notice_waiting
  ON judicial.deliveries(organization_id, phone, created_at)
  WHERE kind = 'CASE_UPDATE_NOTICE' AND summary_released_at IS NULL;

-- O cruzamento compara só os dígitos do número CNJ: o cadastro guarda com
-- máscara e o DJEN pode devolver sem.
CREATE INDEX IF NOT EXISTS djen_communications_process_digits
  ON judicial.djen_communications(organization_id, (regexp_replace(process_number, '\D', '', 'g')));
