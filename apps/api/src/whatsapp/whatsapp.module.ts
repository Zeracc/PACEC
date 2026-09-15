import { Module } from '@nestjs/common';
import type { WhatsAppProvider } from '@pacec/contracts';
import { UazapiHttpClient, UazapiWhatsAppProvider } from '@pacec/whatsapp';

import { AppointmentSchedulingService } from '../appointments/appointment-scheduling.service.js';
import { loadApiEnvironment } from '../config/env.js';
import { SecurityNotifier } from '../platform/security-notifier.js';
import { ProcessesService } from '../processes/processes.service.js';
import { QualificationEngine } from '../qualification/qualification.engine.js';
import { MessageTemplateFactory } from '../qualification/template.factory.js';
import { MalwareScannerService } from './malware-scanner.service.js';
import { MediaController } from './media.controller.js';
import { MediaStorageService } from './media-storage.service.js';
import { MetaWebhookController } from './meta-webhook.controller.js';
import { MockWhatsAppProvider } from './mock.provider.js';
import { UazapiWebhookController } from './uazapi-webhook.controller.js';
import { UazapiWebhookCredentialService } from './uazapi-webhook-credential.service.js';
import { WebhookIngestionService } from './webhook-ingestion.service.js';
import { WebhookMetricsService } from './webhook-metrics.service.js';
import { WebhookProcessingService } from './webhook-processing.service.js';
import { WHATSAPP_PROVIDER } from './whatsapp.tokens.js';
import { WhatsAppConfigurationController } from './whatsapp-configuration.controller.js';

export { WHATSAPP_PROVIDER } from './whatsapp.tokens.js';

export function selectWhatsAppProvider(
  providerName: 'mock' | 'uazapi' | 'per_client',
  mockProvider: MockWhatsAppProvider,
  uazapiProvider: UazapiWhatsAppProvider,
): WhatsAppProvider {
  switch (providerName) {
    case 'mock':
      return mockProvider;
    case 'per_client':
    case 'uazapi':
      return uazapiProvider;
  }
}

@Module({
  controllers: [
    MediaController,
    UazapiWebhookController,
    MetaWebhookController,
    WhatsAppConfigurationController,
  ],
  providers: [
    WebhookIngestionService,
    WebhookMetricsService,
    WebhookProcessingService,
    UazapiWebhookCredentialService,
    AppointmentSchedulingService,
    QualificationEngine,
    MessageTemplateFactory,
    MediaStorageService,
    MalwareScannerService,
    {
      provide: SecurityNotifier,
      useFactory: () => new SecurityNotifier(loadApiEnvironment()),
    },
    ProcessesService,
    {
      provide: MockWhatsAppProvider,
      useFactory: () =>
        new MockWhatsAppProvider(
          loadApiEnvironment().MOCK_WHATSAPP_WEBHOOK_SECRET,
        ),
    },
    {
      provide: UazapiHttpClient,
      useFactory: () => {
        const environment = loadApiEnvironment();
        return new UazapiHttpClient({
          baseUrl: environment.UAZAPI_BASE_URL ?? 'http://localhost',
          token: environment.UAZAPI_TOKEN ?? '',
          timeoutMs: environment.UAZAPI_TIMEOUT_MS,
          maxRetries: environment.UAZAPI_MAX_RETRIES,
        });
      },
    },
    {
      provide: UazapiWhatsAppProvider,
      useFactory: (client: UazapiHttpClient) => {
        const environment = loadApiEnvironment();
        return new UazapiWhatsAppProvider(client, {
          instanceId: environment.UAZAPI_INSTANCE_ID ?? '',
          webhookSecret: environment.UAZAPI_WEBHOOK_SECRET ?? '',
          webhookHmacSecret: environment.UAZAPI_WEBHOOK_HMAC_SECRET,
        });
      },
      inject: [UazapiHttpClient],
    },
    {
      provide: WHATSAPP_PROVIDER,
      useFactory: (
        mockProvider: MockWhatsAppProvider,
        uazapiProvider: UazapiWhatsAppProvider,
      ) =>
        selectWhatsAppProvider(
          loadApiEnvironment().WHATSAPP_PROVIDER,
          mockProvider,
          uazapiProvider,
        ),
      inject: [MockWhatsAppProvider, UazapiWhatsAppProvider],
    },
  ],
  exports: [WHATSAPP_PROVIDER, MediaStorageService],
})
export class WhatsAppModule {}
