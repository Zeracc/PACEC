-- Telefone opcional do usuário, só pra alertas internos (WhatsApp direto ao
-- responsável por um processo jurídico) — não usado no fluxo de
-- autenticação nem de contato com clientes.
ALTER TABLE "User" ADD COLUMN "phone" TEXT;
