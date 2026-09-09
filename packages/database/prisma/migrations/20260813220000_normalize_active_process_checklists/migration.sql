-- Keep in-flight checklist snapshots compatible with batch collection.
UPDATE "ProcessChecklistItem" item
SET
  "name" = CASE item."code"
    WHEN 'documento_pessoal' THEN 'Cópia do RG (frente e verso) ou da CNH completa'
    WHEN 'comprovante_endereco' THEN 'Cópia do comprovante de endereço'
  END,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "BusinessProcess" process
WHERE item."processId" = process."id"
  AND process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND item."code" IN ('documento_pessoal', 'comprovante_endereco');

UPDATE "ProcessChecklistItem" item
SET
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "BusinessProcess" process
WHERE item."processId" = process."id"
  AND process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND item."code" IN (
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

-- Split estado civil/profissão while preserving the legacy item's audit dates.
INSERT INTO "ProcessChecklistItem" (
  "id",
  "organizationId",
  "processId",
  "requirementId",
  "responsibleId",
  "code",
  "name",
  "description",
  "isRequired",
  "ocrEnabled",
  "acceptedMimeTypes",
  "position",
  "status",
  "requestedAt",
  "receivedAt",
  "reviewStartedAt",
  "approvedAt",
  "rejectedAt",
  "completedAt",
  "dueAt",
  "notes",
  "rejectionReason",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  legacy."organizationId",
  legacy."processId",
  profession_requirement."id",
  legacy."responsibleId",
  'profissao',
  'Profissão',
  NULL,
  legacy."isRequired",
  false,
  '[]'::jsonb,
  legacy."position" + 1,
  legacy."status",
  legacy."requestedAt",
  legacy."receivedAt",
  legacy."reviewStartedAt",
  legacy."approvedAt",
  legacy."rejectedAt",
  legacy."completedAt",
  legacy."dueAt",
  NULL,
  legacy."rejectionReason",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ProcessChecklistItem" legacy
JOIN "BusinessProcess" process ON process."id" = legacy."processId"
LEFT JOIN "ServiceDocumentRequirement" profession_requirement
  ON profession_requirement."serviceId" = process."serviceId"
  AND profession_requirement."code" = 'profissao'
WHERE process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND legacy."code" = 'estado_civil_profissao'
ON CONFLICT ("processId", "code") DO NOTHING;

UPDATE "ProcessChecklistItem" legacy
SET
  "requirementId" = state_requirement."id",
  "code" = 'estado_civil',
  "name" = 'Estado civil',
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "position" = 4,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "BusinessProcess" process
LEFT JOIN "ServiceDocumentRequirement" state_requirement
  ON state_requirement."serviceId" = process."serviceId"
  AND state_requirement."code" = 'estado_civil'
WHERE process."id" = legacy."processId"
  AND process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND legacy."code" = 'estado_civil_profissao';

-- Split capital/participação using the same status so no completed work is lost.
INSERT INTO "ProcessChecklistItem" (
  "id",
  "organizationId",
  "processId",
  "requirementId",
  "responsibleId",
  "code",
  "name",
  "description",
  "isRequired",
  "ocrEnabled",
  "acceptedMimeTypes",
  "position",
  "status",
  "requestedAt",
  "receivedAt",
  "reviewStartedAt",
  "approvedAt",
  "rejectedAt",
  "completedAt",
  "dueAt",
  "notes",
  "rejectionReason",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  legacy."organizationId",
  legacy."processId",
  participation_requirement."id",
  legacy."responsibleId",
  'participacao_socios',
  'Percentual de participação de cada sócio',
  NULL,
  legacy."isRequired",
  false,
  '[]'::jsonb,
  10,
  legacy."status",
  legacy."requestedAt",
  legacy."receivedAt",
  legacy."reviewStartedAt",
  legacy."approvedAt",
  legacy."rejectedAt",
  legacy."completedAt",
  legacy."dueAt",
  NULL,
  legacy."rejectionReason",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ProcessChecklistItem" legacy
JOIN "BusinessProcess" process ON process."id" = legacy."processId"
LEFT JOIN "ServiceDocumentRequirement" participation_requirement
  ON participation_requirement."serviceId" = process."serviceId"
  AND participation_requirement."code" = 'participacao_socios'
WHERE process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND legacy."code" = 'capital_participacao'
ON CONFLICT ("processId", "code") DO NOTHING;

UPDATE "ProcessChecklistItem" legacy
SET
  "requirementId" = capital_requirement."id",
  "code" = 'capital_social',
  "name" = 'Capital social',
  "ocrEnabled" = false,
  "acceptedMimeTypes" = '[]'::jsonb,
  "position" = 9,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "BusinessProcess" process
LEFT JOIN "ServiceDocumentRequirement" capital_requirement
  ON capital_requirement."serviceId" = process."serviceId"
  AND capital_requirement."code" = 'capital_social'
WHERE process."id" = legacy."processId"
  AND process."status" NOT IN ('COMPLETED', 'CANCELED')
  AND legacy."code" = 'capital_participacao';
