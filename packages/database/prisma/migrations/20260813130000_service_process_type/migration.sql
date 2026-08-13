ALTER TABLE "Service"
ADD COLUMN "processType" TEXT NOT NULL DEFAULT 'GENERAL';

UPDATE "Service"
SET "processType" = 'ABERTURA_DE_EMPRESA'
WHERE lower("name") LIKE '%abertura%empresa%';

UPDATE "BusinessProcess" process
SET "type" = service."processType"
FROM "Service" service
WHERE process."serviceId" = service."id";

DELETE FROM "ProcessChecklistItem" item
USING "BusinessProcess" process
WHERE item."processId" = process."id"
  AND process."type" = 'GENERAL'
  AND item."requirementId" IS NULL
  AND item."status" = 'PENDING'
  AND item."code" IN (
    'documento_pessoal',
    'cpf',
    'comprovante_endereco',
    'estado_civil_profissao',
    'dados_socios',
    'endereco_empresarial',
    'atividade_cnae',
    'capital_social',
    'participacao_socios'
  );

UPDATE "BusinessProcess" process
SET "status" = 'IN_PROGRESS'
WHERE process."type" = 'GENERAL'
  AND (
    process."status" IN ('READY_FOR_OPENING', 'IN_OPENING')
    OR (
      process."status" IN (
        'AWAITING_DOCUMENTS',
        'DOCUMENTS_UNDER_REVIEW',
        'DOCUMENTS_PENDING'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "ProcessChecklistItem" item
        WHERE item."processId" = process."id"
      )
    )
  );

ALTER TABLE "BusinessProcess"
ALTER COLUMN "type" SET DEFAULT 'GENERAL';

UPDATE "PipelineStage"
SET "position" = "position" + 100
WHERE "position" >= 10
  AND "pipelineId" IN (
    SELECT p."id"
    FROM "Pipeline" p
    WHERE p."isDefault" = true
      AND NOT EXISTS (
        SELECT 1 FROM "PipelineStage" existing
        WHERE existing."pipelineId" = p."id"
          AND existing."name" = 'Em andamento'
      )
  );

UPDATE "PipelineStage"
SET "position" = "position" - 99
WHERE "position" >= 110
  AND "pipelineId" IN (
    SELECT p."id"
    FROM "Pipeline" p
    WHERE p."isDefault" = true
      AND NOT EXISTS (
        SELECT 1 FROM "PipelineStage" existing
        WHERE existing."pipelineId" = p."id"
          AND existing."name" = 'Em andamento'
      )
  );

INSERT INTO "PipelineStage" (
  "id", "organizationId", "pipelineId", "name", "position", "isFinal", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), p."organizationId", p."id", 'Em andamento', 10, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE p."isDefault" = true
  AND NOT EXISTS (
    SELECT 1
    FROM "PipelineStage" ps
    WHERE ps."pipelineId" = p."id" AND ps."name" = 'Em andamento'
  );

UPDATE "Lead" lead
SET "pipelineStageId" = target."id"
FROM "PipelineStage" current_stage, "PipelineStage" target
WHERE lead."pipelineStageId" = current_stage."id"
  AND target."pipelineId" = current_stage."pipelineId"
  AND target."name" = 'Em andamento'
  AND EXISTS (
    SELECT 1
    FROM "BusinessProcess" process
    WHERE process."leadId" = lead."id"
      AND process."type" = 'GENERAL'
      AND process."status" IN ('IN_PROGRESS', 'WAITING_GOVERNMENT')
  );
