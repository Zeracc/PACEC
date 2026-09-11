-- Permite 'TJMG_1G_EPROC' (eproc) e 'TJMG_AUTO' (descoberta automática:
-- tenta PJe primeiro, cai pro eproc só se "não encontrado" de verdade — ver
-- apps/juridico-worker/src/auto-collector.ts) além do 'TJMG_1G' (PJe)
-- original. Novo cadastro de processo passa a nascer como 'TJMG_AUTO' por
-- padrão: o escritório não precisa saber de antemão qual sistema usar.
--
-- Reescreve o CHECK dinamicamente em vez de assumir o nome gerado
-- automaticamente pelo Postgres na migration 001 — este script roda do
-- zero (001+002+003 em sequência) toda vez que packages/judicial-store/src
-- /migrate.ts é executado, então precisa ser seguro rodar de novo mesmo
-- depois de já ter sido aplicado.
DO $$
DECLARE
  check_name text;
BEGIN
  SELECT conname INTO check_name
  FROM pg_constraint
  WHERE conrelid = 'judicial.cases'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%tribunal%';
  IF check_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE judicial.cases DROP CONSTRAINT %I', check_name);
  END IF;
END $$;
ALTER TABLE judicial.cases ALTER COLUMN tribunal SET DEFAULT 'TJMG_AUTO';
ALTER TABLE judicial.cases ADD CONSTRAINT cases_tribunal_check
  CHECK (tribunal IN ('TJMG_1G', 'TJMG_1G_EPROC', 'TJMG_AUTO'));
