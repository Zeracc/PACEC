import { resolve } from 'node:path';

import { encryptSecret } from '@pacec/config/secret-crypto';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });

if (process.env.ALLOW_PILOT_UAZAPI_ROTATION !== 'true') {
  throw new Error(
    'Uazapi rotation is disabled. Set ALLOW_PILOT_UAZAPI_ROTATION=true only for the rotation command.',
  );
}

function requiredTrimmed(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

const organizationSlug = requiredTrimmed('PILOT_ORGANIZATION_SLUG');
const externalInstanceId = requiredTrimmed('PILOT_UAZAPI_INSTANCE_ID');
const accessToken = requiredTrimmed('PILOT_UAZAPI_TOKEN');
const encryptionKey = requiredTrimmed('ENCRYPTION_KEY');
const apiInstanceId = process.env.UAZAPI_INSTANCE_ID?.trim();
const apiToken = process.env.UAZAPI_TOKEN?.trim();

if (apiInstanceId && apiInstanceId !== externalInstanceId) {
  throw new Error(
    'UAZAPI_INSTANCE_ID and PILOT_UAZAPI_INSTANCE_ID must match.',
  );
}
if (apiToken && apiToken !== accessToken) {
  throw new Error('UAZAPI_TOKEN and PILOT_UAZAPI_TOKEN must match.');
}

const { disconnectPrisma, getPrismaClient } = await import('../src/client.js');

try {
  const prisma = getPrismaClient();
  const organization = await prisma.organization.findUnique({
    where: { slug: organizationSlug },
    select: { id: true },
  });
  if (!organization) {
    throw new Error('Pilot organization was not found.');
  }

  const result = await prisma.$transaction(async (transaction) => {
    const deactivated = await transaction.whatsAppInstance.updateMany({
      where: {
        organizationId: organization.id,
        provider: 'UAZAPI',
        externalInstanceId: { not: externalInstanceId },
        isActive: true,
      },
      data: { isActive: false },
    });

    const instance = await transaction.whatsAppInstance.upsert({
      where: {
        organizationId_provider_externalInstanceId: {
          organizationId: organization.id,
          provider: 'UAZAPI',
          externalInstanceId,
        },
      },
      create: {
        organizationId: organization.id,
        provider: 'UAZAPI',
        externalInstanceId,
        displayName: 'WhatsApp principal',
        accessTokenEncrypted: encryptSecret(accessToken, encryptionKey),
      },
      update: {
        displayName: 'WhatsApp principal',
        accessTokenEncrypted: encryptSecret(accessToken, encryptionKey),
        isActive: true,
        qualityCircuitState: 'CLOSED',
        qualityCircuitOpenedAt: null,
        qualityCircuitReason: null,
        qualityWindowStartedAt: new Date(),
        qualityConsecutiveFailures: 0,
      },
      select: { id: true },
    });

    return {
      deactivatedInstances: deactivated.count,
      activeInstanceId: instance.id,
    };
  });

  console.info(
    JSON.stringify({
      message: 'Pilot Uazapi instance rotated.',
      ...result,
    }),
  );
} finally {
  await disconnectPrisma();
}
