-- Poda das tabelas que eram só do Contábil dentro do banco do Jurídico
-- (entrega 021). Decisão do responsável em 22/09/2026, depois de o Painel
-- passar a mostrar os números do Jurídico (entrega 020).
--
-- Saem follow-ups (removidos do Jurídico na entrega 009), modelos de mensagem,
-- a outbox do worker contábil (que ninguém consumia aqui, entrega 018),
-- processos de abertura de empresa com seu checklist e o registro de webhooks
-- do Contábil. O Jurídico nunca gravou nada nelas depois da separação.
--
-- Este é um DROP com perda: no banco local só havia linhas antigas, já
-- conferidas antes de apagar. Faça backup verificado antes de aplicar.
-- DropForeignKey
ALTER TABLE "BusinessProcess" DROP CONSTRAINT "BusinessProcess_leadId_fkey";

-- DropForeignKey
ALTER TABLE "BusinessProcess" DROP CONSTRAINT "BusinessProcess_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "BusinessProcess" DROP CONSTRAINT "BusinessProcess_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "BusinessProcess" DROP CONSTRAINT "BusinessProcess_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_appointmentId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_assignedUserId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_conversationId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_leadId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_messageId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUp" DROP CONSTRAINT "FollowUp_sequenceId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUpSequence" DROP CONSTRAINT "FollowUpSequence_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUpStep" DROP CONSTRAINT "FollowUpStep_sequenceId_fkey";

-- DropForeignKey
ALTER TABLE "MessageTemplate" DROP CONSTRAINT "MessageTemplate_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "OutboxMessage" DROP CONSTRAINT "OutboxMessage_conversationId_fkey";

-- DropForeignKey
ALTER TABLE "OutboxMessage" DROP CONSTRAINT "OutboxMessage_messageId_fkey";

-- DropForeignKey
ALTER TABLE "OutboxMessage" DROP CONSTRAINT "OutboxMessage_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "ProcessChecklistItem" DROP CONSTRAINT "ProcessChecklistItem_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "ProcessChecklistItem" DROP CONSTRAINT "ProcessChecklistItem_processId_fkey";

-- DropForeignKey
ALTER TABLE "ProcessChecklistItem" DROP CONSTRAINT "ProcessChecklistItem_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "ProcessedWebhookEvent" DROP CONSTRAINT "ProcessedWebhookEvent_organizationId_fkey";

-- DropTable
DROP TABLE "BusinessProcess";

-- DropTable
DROP TABLE "FollowUp";

-- DropTable
DROP TABLE "FollowUpSequence";

-- DropTable
DROP TABLE "FollowUpStep";

-- DropTable
DROP TABLE "MessageTemplate";

-- DropTable
DROP TABLE "OutboxMessage";

-- DropTable
DROP TABLE "ProcessChecklistItem";

-- DropTable
DROP TABLE "ProcessedWebhookEvent";

-- DropEnum
DROP TYPE "BusinessProcessStatus";

-- DropEnum
DROP TYPE "FollowUpStatus";

-- DropEnum
DROP TYPE "OutboxStatus";

-- DropEnum
DROP TYPE "ProcessChecklistItemStatus";

-- DropEnum
DROP TYPE "WebhookProcessingStatus";
