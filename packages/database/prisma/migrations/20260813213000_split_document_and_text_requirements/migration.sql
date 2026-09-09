-- Declarative checklist fields are WhatsApp text inputs, not OCR documents.
UPDATE "ServiceDocumentRequirement"
SET
  "name" = CASE "code"
    WHEN 'documento_pessoal' THEN 'Cópia do RG (frente e verso) ou da CNH completa'
    WHEN 'comprovante_endereco' THEN 'Cópia do comprovante de endereço'
  END,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN ('documento_pessoal', 'comprovante_endereco');

UPDATE "ServiceDocumentRequirement"
SET
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN (
  'cpf',
  'estado_civil',
  'estado_civil_profissao',
  'profissao',
  'dados_socios',
  'endereco_empresarial',
  'atividade_cnae',
  'capital_social',
  'capital_participacao',
  'participacao_socios'
);

-- Replace legacy combined fields with independently answerable text fields.
INSERT INTO "ServiceDocumentRequirement" (
  "id",
  "organizationId",
  "serviceId",
  "code",
  "name",
  "description",
  "isRequired",
  "ocrEnabled",
  "acceptedMimeTypes",
  "position",
  "isActive",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  legacy."organizationId",
  legacy."serviceId",
  replacement."code",
  replacement."name",
  NULL,
  legacy."isRequired",
  false,
  '[]'::jsonb,
  replacement."position",
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ServiceDocumentRequirement" legacy
CROSS JOIN (
  VALUES
    ('estado_civil', 'Estado civil', 4),
    ('profissao', 'Profissão', 5)
) AS replacement("code", "name", "position")
WHERE legacy."code" = 'estado_civil_profissao'
ON CONFLICT ("serviceId", "code") DO UPDATE SET
  "name" = EXCLUDED."name",
  "isRequired" = EXCLUDED."isRequired",
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "position" = EXCLUDED."position",
  "isActive" = true,
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "ServiceDocumentRequirement" (
  "id",
  "organizationId",
  "serviceId",
  "code",
  "name",
  "description",
  "isRequired",
  "ocrEnabled",
  "acceptedMimeTypes",
  "position",
  "isActive",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  legacy."organizationId",
  legacy."serviceId",
  replacement."code",
  replacement."name",
  NULL,
  legacy."isRequired",
  false,
  '[]'::jsonb,
  replacement."position",
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ServiceDocumentRequirement" legacy
CROSS JOIN (
  VALUES
    ('capital_social', 'Capital social', 9),
    ('participacao_socios', 'Percentual de participação de cada sócio', 10)
) AS replacement("code", "name", "position")
WHERE legacy."code" = 'capital_participacao'
ON CONFLICT ("serviceId", "code") DO UPDATE SET
  "name" = EXCLUDED."name",
  "isRequired" = EXCLUDED."isRequired",
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "position" = EXCLUDED."position",
  "isActive" = true,
  "updatedAt" = CURRENT_TIMESTAMP;

UPDATE "ServiceDocumentRequirement"
SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN ('estado_civil_profissao', 'capital_participacao');
