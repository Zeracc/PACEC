-- Limite de mensagens por minuto: separar quem digita de quem só aperta
-- botão, e trocar o silêncio por um aviso (achado 10 da homologação).
--
-- Roda do zero toda vez (packages/judicial-store/src/migrate.ts não tem
-- tabela de controle): tudo precisa ser seguro de reaplicar.

-- Seleção de botão ou de linha de lista não conta para o limite: seis
-- toques em 47 segundos é o ritmo normal de quem escolhe um horário, e era
-- isso que estava sendo descartado em silêncio. O padrão é false porque uma
-- linha antiga, sem essa informação, é tratada como digitação — o lado
-- conservador do limite.
ALTER TABLE judicial.inbound
  ADD COLUMN IF NOT EXISTS from_menu boolean NOT NULL DEFAULT false;

-- O índice do limite passa a olhar só o que foi digitado.
CREATE INDEX IF NOT EXISTS inbound_phone_typed
  ON judicial.inbound(organization_id, phone, created_at)
  WHERE from_menu = false;

-- RATE_LIMIT_NOTICE: o aviso curto que substitui o silêncio. Nasce de uma
-- mensagem recebida como qualquer resposta, então carrega o inbound_id, e
-- nunca tem concessão nem processo — não fala de caso nenhum.
ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_kind_check;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_kind_check CHECK (
  (kind = 'REPLY' AND inbound_id IS NOT NULL)
  OR (kind = 'RATE_LIMIT_NOTICE' AND inbound_id IS NOT NULL
      AND grant_id IS NULL AND query_id IS NULL AND case_id IS NULL)
  OR (kind = 'CASE_UPDATE_SUMMARY' AND inbound_id IS NOT NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL)
  OR (kind = 'CASE_UPDATE_NOTICE' AND inbound_id IS NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL
      AND approved_by IS NOT NULL AND summary IS NOT NULL)
  OR (kind = 'PANEL_REPLY' AND inbound_id IS NULL AND grant_id IS NULL
      AND query_id IS NULL AND approved_by IS NOT NULL AND crm_message_id IS NOT NULL)
);

-- Um aviso por janela: quem mandou vinte mensagens seguidas recebe uma
-- explicação, não vinte.
CREATE INDEX IF NOT EXISTS deliveries_rate_limit_notice
  ON judicial.deliveries(organization_id, phone, created_at)
  WHERE kind = 'RATE_LIMIT_NOTICE';
