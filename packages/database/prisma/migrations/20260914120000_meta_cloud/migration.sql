ALTER TYPE "WhatsAppProvider" ADD VALUE IF NOT EXISTS 'META_CLOUD';
ALTER TYPE "WhatsAppConsentCategory" ADD VALUE IF NOT EXISTS 'AUTHENTICATION';
ALTER TABLE "WhatsAppInstance" ADD COLUMN "metaWabaId" TEXT, ADD COLUMN "metaApiVersion" TEXT;
ALTER TABLE "MessageTemplate" ADD COLUMN "metaTemplateName" TEXT, ADD COLUMN "metaTemplateLanguage" TEXT, ADD COLUMN "metaTemplateComponents" JSONB;
ALTER TABLE "Message" ADD COLUMN "providerSendStartedAt" TIMESTAMPTZ(3);
