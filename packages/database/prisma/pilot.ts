import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { resolve } from 'node:path';

import { encryptSecret } from '@pacec/config/secret-crypto';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });

if (process.env.ALLOW_PILOT_CONFIGURATION !== 'true') {
  throw new Error(
    'Pilot configuration is disabled. Set ALLOW_PILOT_CONFIGURATION=true after approval.',
  );
}

const required = [
  'PILOT_ORGANIZATION_NAME',
  'PILOT_ORGANIZATION_SLUG',
  'PILOT_OWNER_NAME',
  'PILOT_OWNER_EMAIL',
  'PILOT_OWNER_PASSWORD',
  'PILOT_UAZAPI_INSTANCE_ID',
  'PILOT_UAZAPI_TOKEN',
  'ENCRYPTION_KEY',
] as const;
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is required.`);
}

const { disconnectPrisma, getPrismaClient } = await import('../src/client.js');

async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('base64url');
  const key = await new Promise<Buffer>((resolveKey, reject) => {
    scryptCallback(
      password,
      salt,
      64,
      { N: 16_384, r: 8, p: 1 },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolveKey(Buffer.from(derivedKey));
      },
    );
  });
  return `scrypt$${salt}$${key.toString('base64url')}`;
}

async function configurePilot() {
  const prisma = getPrismaClient();
  const organization = await prisma.organization.upsert({
    where: { slug: process.env.PILOT_ORGANIZATION_SLUG! },
    create: {
      name: process.env.PILOT_ORGANIZATION_NAME!,
      slug: process.env.PILOT_ORGANIZATION_SLUG!,
      timezone: process.env.PILOT_TIMEZONE ?? 'America/Sao_Paulo',
      businessHours: {
        monday: ['08:00', '18:00'],
        tuesday: ['08:00', '18:00'],
        wednesday: ['08:00', '18:00'],
        thursday: ['08:00', '18:00'],
        friday: ['08:00', '18:00'],
      },
    },
    update: {
      name: process.env.PILOT_ORGANIZATION_NAME!,
      timezone: process.env.PILOT_TIMEZONE ?? 'America/Sao_Paulo',
    },
  });

  await prisma.user.upsert({
    where: {
      organizationId_email: {
        organizationId: organization.id,
        email: process.env.PILOT_OWNER_EMAIL!.toLowerCase(),
      },
    },
    create: {
      organizationId: organization.id,
      name: process.env.PILOT_OWNER_NAME!,
      email: process.env.PILOT_OWNER_EMAIL!.toLowerCase(),
      passwordHash: await passwordHash(process.env.PILOT_OWNER_PASSWORD!),
      role: 'OWNER',
    },
    update: {
      name: process.env.PILOT_OWNER_NAME!,
      passwordHash: await passwordHash(process.env.PILOT_OWNER_PASSWORD!),
      role: 'OWNER',
      isActive: true,
    },
  });

  const service = await prisma.service.upsert({
    where: {
      organizationId_name: {
        organizationId: organization.id,
        name: 'Abertura de empresa',
      },
    },
    create: {
      organizationId: organization.id,
      name: 'Abertura de empresa',
      description: 'Constituição e regularização inicial de empresas.',
      processType: 'ABERTURA_DE_EMPRESA',
      qualificationFields: [
        'name',
        'cityState',
        'activity',
        'partners',
        'monthlyRevenue',
      ],
      requiresMeeting: true,
      meetingDurationMinutes: 60,
      meetingLeadTimeHours: 2,
    },
    update: {
      processType: 'ABERTURA_DE_EMPRESA',
      qualificationFields: [
        'name',
        'cityState',
        'activity',
        'partners',
        'monthlyRevenue',
      ],
      requiresMeeting: true,
      meetingDurationMinutes: 60,
      meetingLeadTimeHours: 2,
      isActive: true,
    },
  });

  for (const [position, code, name, isRequired, ocrEnabled] of [
    [
      1,
      'documento_pessoal',
      'Cópia do RG (frente e verso) ou da CNH completa',
      true,
      true,
    ],
    [2, 'cpf', 'CPF, quando necessário', false, false],
    [3, 'comprovante_endereco', 'Cópia do comprovante de endereço', true, true],
    [4, 'estado_civil', 'Estado civil', true, false],
    [5, 'profissao', 'Profissão', true, false],
    [6, 'dados_socios', 'Dados dos sócios', true, false],
    [7, 'endereco_empresarial', 'Endereço empresarial', true, false],
    [8, 'atividade_cnae', 'Atividade/CNAE pretendido', true, false],
    [9, 'capital_social', 'Capital social', true, false],
    [
      10,
      'participacao_socios',
      'Percentual de participação de cada sócio',
      true,
      false,
    ],
  ] as const) {
    const acceptedMimeTypes = ocrEnabled
      ? ['image/jpeg', 'image/png', 'application/pdf']
      : [];
    await prisma.serviceDocumentRequirement.upsert({
      where: { serviceId_code: { serviceId: service.id, code } },
      create: {
        organizationId: organization.id,
        serviceId: service.id,
        code,
        name,
        isRequired,
        ocrEnabled,
        acceptedMimeTypes,
        position,
      },
      update: {
        name,
        isRequired,
        ocrEnabled,
        acceptedMimeTypes,
        position,
        isActive: true,
      },
    });
  }
  await prisma.serviceDocumentRequirement.updateMany({
    where: {
      serviceId: service.id,
      code: { in: ['estado_civil_profissao', 'capital_participacao'] },
    },
    data: { isActive: false },
  });

  const pipeline = await prisma.pipeline.upsert({
    where: {
      organizationId_name: {
        organizationId: organization.id,
        name: 'Comercial',
      },
    },
    create: {
      organizationId: organization.id,
      name: 'Comercial',
      isDefault: true,
    },
    update: { isDefault: true },
  });
  for (const [position, name, isFinal] of [
    [1, 'Novo', false],
    [2, 'Em qualificação', false],
    [3, 'Aguardando agendamento', false],
    [4, 'Reunião agendada', false],
    [5, 'Reunião realizada', false],
    [6, 'Proposta enviada', false],
    [7, 'Aguardando pagamento', false],
    [8, 'Documentos pendentes', false],
    [9, 'Em abertura', false],
    [10, 'Em andamento', false],
    [11, 'Concluído', true],
    [12, 'Perdido', true],
  ] as const) {
    await prisma.pipelineStage.upsert({
      where: { pipelineId_position: { pipelineId: pipeline.id, position } },
      create: {
        organizationId: organization.id,
        pipelineId: pipeline.id,
        name,
        position,
        isFinal,
      },
      update: { name, isFinal },
    });
  }

  await prisma.whatsAppInstance.upsert({
    where: {
      organizationId_provider_externalInstanceId: {
        organizationId: organization.id,
        provider: 'UAZAPI',
        externalInstanceId: process.env.PILOT_UAZAPI_INSTANCE_ID!,
      },
    },
    create: {
      organizationId: organization.id,
      provider: 'UAZAPI',
      externalInstanceId: process.env.PILOT_UAZAPI_INSTANCE_ID!,
      displayName: 'WhatsApp principal',
      accessTokenEncrypted: encryptSecret(
        process.env.PILOT_UAZAPI_TOKEN!,
        process.env.ENCRYPTION_KEY!,
      ),
    },
    update: {
      accessTokenEncrypted: encryptSecret(
        process.env.PILOT_UAZAPI_TOKEN!,
        process.env.ENCRYPTION_KEY!,
      ),
      isActive: true,
    },
  });

  const templates = [
    ['follow_up_1', 'Olá! Posso ajudar com alguma dúvida sobre nosso serviço?'],
    [
      'follow_up_2',
      'Passando para confirmar se ainda deseja avançar com a abertura da empresa.',
    ],
    [
      'follow_up_final',
      'Quando quiser retomar, basta responder esta conversa.',
    ],
  ] as const;
  for (const [code, content] of templates) {
    await prisma.messageTemplate.upsert({
      where: {
        organizationId_code_version: {
          organizationId: organization.id,
          code,
          version: 1,
        },
      },
      create: {
        organizationId: organization.id,
        code,
        content,
        version: 1,
        isDefault: true,
      },
      update: { content, isActive: true },
    });
  }

  const sequence = await prisma.followUpSequence.upsert({
    where: {
      organizationId_name: {
        organizationId: organization.id,
        name: 'Cadência padrão',
      },
    },
    create: {
      organizationId: organization.id,
      name: 'Cadência padrão',
      eligibleStages: ['Em qualificação', 'Proposta enviada'],
    },
    update: {
      isActive: true,
      eligibleStages: ['Em qualificação', 'Proposta enviada'],
    },
  });
  for (const [position, delayMinutes, templateCode] of [
    [1, 1_440, 'follow_up_1'],
    [2, 2_880, 'follow_up_2'],
    [3, 4_320, 'follow_up_final'],
  ] as const) {
    await prisma.followUpStep.upsert({
      where: {
        sequenceId_position: { sequenceId: sequence.id, position },
      },
      create: { sequenceId: sequence.id, position, delayMinutes, templateCode },
      update: { delayMinutes, templateCode },
    });
  }

  return { organizationId: organization.id, serviceId: service.id };
}

try {
  const result = await configurePilot();
  console.info(
    JSON.stringify({
      message: 'Pilot organization configured.',
      ...result,
      externalActivationRequired: true,
    }),
  );
} finally {
  await disconnectPrisma();
}
