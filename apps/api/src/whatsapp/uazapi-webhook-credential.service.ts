import { createHash, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { createRepositories, getPrismaClient } from '@pacec/database';

import { loadApiEnvironment } from '../config/env.js';

function hashSecret(secret: string) {
  return createHash('sha256').update(secret).digest();
}

export function verifyUazapiWebhookRouteSecret(
  received: string,
  expectedHash: string,
) {
  if (!received || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
  const actual = hashSecret(received);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

@Injectable()
export class UazapiWebhookCredentialService {
  async verify(
    externalInstanceId: string,
    routeSecret: string,
    hmacValid: boolean,
  ) {
    const instance = await createRepositories(
      getPrismaClient(),
    ).whatsappInstances.findActiveByProviderExternalId(
      'UAZAPI',
      externalInstanceId,
    );
    if (!instance) return false;

    const environment = loadApiEnvironment();
    const routeValid = instance.webhookSecretHash
      ? verifyUazapiWebhookRouteSecret(routeSecret, instance.webhookSecretHash)
      : externalInstanceId === environment.UAZAPI_INSTANCE_ID &&
        this.safeLegacySecret(
          routeSecret,
          environment.UAZAPI_WEBHOOK_SECRET ?? '',
        );
    if (!routeValid) return false;
    return !environment.UAZAPI_WEBHOOK_HMAC_SECRET || hmacValid;
  }

  private safeLegacySecret(received: string, expected: string) {
    if (!received || !expected) return false;
    const actualHash = hashSecret(received);
    const expectedHash = hashSecret(expected);
    return timingSafeEqual(actualHash, expectedHash);
  }
}
