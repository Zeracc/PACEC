-- Preserve existing stage ids while normalizing legacy labels.
UPDATE "PipelineStage" legacy
SET "name" = 'Novo'
WHERE legacy."name" = 'Novo lead'
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" current
    WHERE current."pipelineId" = legacy."pipelineId"
      AND current."name" = 'Novo'
  );

UPDATE "PipelineStage" legacy
SET "name" = 'Em qualificação'
WHERE legacy."name" = 'Qualificado'
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" current
    WHERE current."pipelineId" = legacy."pipelineId"
      AND current."name" = 'Em qualificação'
  );

UPDATE "PipelineStage" legacy
SET "name" = 'Concluído'
WHERE legacy."name" = 'Fechado'
  AND NOT EXISTS (
    SELECT 1 FROM "PipelineStage" current
    WHERE current."pipelineId" = legacy."pipelineId"
      AND current."name" = 'Concluído'
  );

-- Free canonical positions without violating the immediate unique constraint.
UPDATE "PipelineStage" SET "position" = "position" + 2000;

INSERT INTO "PipelineStage" (
  "id", "organizationId", "pipelineId", "name", "position", "isFinal", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(),
  pipeline."organizationId",
  pipeline."id",
  desired."name",
  desired."position",
  desired."isFinal",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Pipeline" pipeline
CROSS JOIN (
  VALUES
    ('Novo', 1, false),
    ('Em qualificação', 2, false),
    ('Aguardando agendamento', 3, false),
    ('Reunião agendada', 4, false),
    ('Reunião realizada', 5, false),
    ('Proposta enviada', 6, false),
    ('Aguardando pagamento', 7, false),
    ('Documentos pendentes', 8, false),
    ('Em abertura', 9, false),
    ('Concluído', 10, true),
    ('Perdido', 11, true)
) AS desired("name", "position", "isFinal")
WHERE NOT EXISTS (
  SELECT 1 FROM "PipelineStage" stage
  WHERE stage."pipelineId" = pipeline."id"
    AND stage."name" = desired."name"
);

UPDATE "PipelineStage"
SET
  "position" = CASE "name"
    WHEN 'Novo' THEN 1
    WHEN 'Em qualificação' THEN 2
    WHEN 'Aguardando agendamento' THEN 3
    WHEN 'Reunião agendada' THEN 4
    WHEN 'Reunião realizada' THEN 5
    WHEN 'Proposta enviada' THEN 6
    WHEN 'Aguardando pagamento' THEN 7
    WHEN 'Documentos pendentes' THEN 8
    WHEN 'Em abertura' THEN 9
    WHEN 'Concluído' THEN 10
    WHEN 'Perdido' THEN 11
    ELSE "position"
  END,
  "isFinal" = CASE
    WHEN "name" IN ('Concluído', 'Perdido') THEN true
    WHEN "name" IN (
      'Novo', 'Em qualificação', 'Aguardando agendamento',
      'Reunião agendada', 'Reunião realizada', 'Proposta enviada',
      'Aguardando pagamento', 'Documentos pendentes', 'Em abertura'
    ) THEN false
    ELSE "isFinal"
  END;
