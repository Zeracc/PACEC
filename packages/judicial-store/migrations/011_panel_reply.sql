-- Resposta digitada por uma pessoa no painel (tela Conversas). Antes ela ia
-- para a outbox do Contábil, que o Jurídico não consome, e nunca era enviada
-- (docs/problemas-recorrentes.md, item 14; entrega 019).
--
-- Roda do zero toda vez (packages/judicial-store/src/migrate.ts não tem
-- tabela de controle): tudo precisa ser seguro de reaplicar.

-- A mensagem já existe na conversa quando a entrega nasce: o worker atualiza
-- essa linha em vez de abrir outra.
ALTER TABLE judicial.deliveries
  ADD COLUMN IF NOT EXISTS crm_message_id uuid;

ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_crm_message_fkey;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_crm_message_fkey
  FOREIGN KEY (crm_message_id) REFERENCES "Message"(id) ON DELETE CASCADE;

-- PANEL_REPLY: parte do escritório, sem mensagem recebida que a origine e sem
-- concessão de processo — quem autoriza é a janela de 24 horas, o
-- consentimento e o opt-out, conferidos no envio como nas demais.
ALTER TABLE judicial.deliveries DROP CONSTRAINT IF EXISTS deliveries_kind_check;
ALTER TABLE judicial.deliveries ADD CONSTRAINT deliveries_kind_check CHECK (
  (kind = 'REPLY' AND inbound_id IS NOT NULL)
  OR (kind = 'CASE_UPDATE_SUMMARY' AND inbound_id IS NOT NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL)
  OR (kind = 'CASE_UPDATE_NOTICE' AND inbound_id IS NULL
      AND grant_id IS NOT NULL AND case_id IS NOT NULL AND communication_id IS NOT NULL
      AND approved_by IS NOT NULL AND summary IS NOT NULL)
  OR (kind = 'PANEL_REPLY' AND inbound_id IS NULL AND grant_id IS NULL
      AND query_id IS NULL AND approved_by IS NOT NULL AND crm_message_id IS NOT NULL)
);

-- Uma entrega por mensagem do painel: um clique duplo não envia duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS deliveries_panel_reply_message
  ON judicial.deliveries(organization_id, crm_message_id)
  WHERE kind = 'PANEL_REPLY';
