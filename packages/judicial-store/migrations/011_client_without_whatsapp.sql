-- Cliente sem WhatsApp, vinculado ao processo por CPF ou RG. Serve só para
-- a equipe consultar o tribunal e repassar o andamento depois: sem telefone
-- não há aviso, resumo nem resposta automática. Ver
-- docs/entregas/010-juridico-cliente-sem-whatsapp.md.
--
-- Fica em judicial.grants, e não no "Contact" do Prisma: aquele schema é o
-- mesmo do banco contábil e exige telefone (guardrails 3.1). Todo envio e o
-- webhook continuam fazendo JOIN com "Contact" pelo telefone verificado, então
-- um vínculo sem contato nunca entra neles.
--
-- Roda do zero toda vez (packages/judicial-store/src/migrate.ts não tem
-- tabela de controle): tudo precisa ser seguro de reaplicar.

ALTER TABLE judicial.grants ALTER COLUMN contact_id DROP NOT NULL;
ALTER TABLE judicial.grants ALTER COLUMN verified_phone DROP NOT NULL;

-- Nome e documento conferidos pela equipe. O documento é identificador do
-- cliente dentro do escritório, nunca prova de identidade para quem escreve
-- pelo WhatsApp (guardrails 3.4). Continua no vínculo quando o número é
-- cadastrado depois.
ALTER TABLE judicial.grants
  ADD COLUMN IF NOT EXISTS client_name text,
  ADD COLUMN IF NOT EXISTS client_document_type text,
  ADD COLUMN IF NOT EXISTS client_document text;

ALTER TABLE judicial.grants DROP CONSTRAINT IF EXISTS grants_client_check;
ALTER TABLE judicial.grants ADD CONSTRAINT grants_client_check CHECK (
  (client_document_type IS NULL AND client_document IS NULL)
  OR (client_document_type = 'CPF' AND client_document ~ '^[0-9]{11}$')
  OR (client_document_type = 'RG' AND client_document ~ '^[0-9A-Z]{4,14}$')
);

ALTER TABLE judicial.grants DROP CONSTRAINT IF EXISTS grants_channel_check;
ALTER TABLE judicial.grants ADD CONSTRAINT grants_channel_check CHECK (
  (contact_id IS NOT NULL AND verified_phone IS NOT NULL)
  OR (contact_id IS NULL AND verified_phone IS NULL
      AND client_name IS NOT NULL AND client_document IS NOT NULL)
);

-- Um vínculo ativo por documento no processo, como grant_active faz por
-- contato (que não vale aqui: contact_id nulo nunca conflita).
CREATE UNIQUE INDEX IF NOT EXISTS grant_active_document
  ON judicial.grants(organization_id, case_id, client_document_type, client_document)
  WHERE revoked_at IS NULL AND contact_id IS NULL;
