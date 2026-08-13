import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { resolve } from 'node:path';

import dotenv from 'dotenv';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });

const { disconnectPrisma, getPrismaClient } = await import('../src/client.js');

async function hashSeedPassword(password: string): Promise<string> {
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

async function seed() {
  const prisma = getPrismaClient();
  const businessHours = {
    monday: ['08:00', '18:00'],
    tuesday: ['08:00', '18:00'],
    wednesday: ['08:00', '18:00'],
    thursday: ['08:00', '18:00'],
    friday: ['08:00', '18:00'],
  };
  const organization = await prisma.organization.upsert({
    where: { slug: 'pacec-demo' },
    create: {
      name: 'PACEC Demonstração',
      slug: 'pacec-demo',
      timezone: 'America/Sao_Paulo',
      businessHours,
    },
    update: {
      name: 'PACEC Demonstração',
      timezone: 'America/Sao_Paulo',
      businessHours,
    },
  });

  const user = await prisma.user.upsert({
    where: {
      organizationId_email: {
        organizationId: organization.id,
        email: 'admin@pacec.local',
      },
    },
    create: {
      organizationId: organization.id,
      email: 'admin@pacec.local',
      name: 'Administrador PACEC',
      passwordHash: await hashSeedPassword('pacec-demo-password'),
      role: 'OWNER',
    },
    update: {
      name: 'Administrador PACEC',
      passwordHash: await hashSeedPassword('pacec-demo-password'),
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
      isActive: true,
    },
  });

  await prisma.servicePrice.upsert({
    where: { serviceId_version: { serviceId: service.id, version: 1 } },
    create: {
      organizationId: organization.id,
      serviceId: service.id,
      version: 1,
      amountInCents: 99_000,
      billingCycle: 'ONE_TIME',
    },
    update: { amountInCents: 99_000, billingCycle: 'ONE_TIME', isActive: true },
  });

  for (const template of [
    {
      name: 'Alteração contratual',
      description: 'Preparação e acompanhamento de alteração contratual.',
      amountInCents: 79_000,
    },
    {
      name: 'Troca de contador',
      description: 'Onboarding e transição documental para troca de contador.',
      amountInCents: 49_000,
    },
  ]) {
    const configuredService = await prisma.service.upsert({
      where: {
        organizationId_name: {
          organizationId: organization.id,
          name: template.name,
        },
      },
      create: {
        organizationId: organization.id,
        name: template.name,
        description: template.description,
        requiresMeeting: true,
      },
      update: {
        description: template.description,
        requiresMeeting: true,
        isActive: true,
      },
    });
    await prisma.servicePrice.upsert({
      where: {
        serviceId_version: { serviceId: configuredService.id, version: 1 },
      },
      create: {
        organizationId: organization.id,
        serviceId: configuredService.id,
        version: 1,
        amountInCents: template.amountInCents,
        billingCycle: 'ONE_TIME',
      },
      update: {
        amountInCents: template.amountInCents,
        billingCycle: 'ONE_TIME',
        isActive: true,
      },
    });
  }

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

  let initialStageId = '';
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
    const stage = await prisma.pipelineStage.upsert({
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
    if (position === 1) initialStageId = stage.id;
  }

  await prisma.whatsAppInstance.upsert({
    where: {
      organizationId_provider_externalInstanceId: {
        organizationId: organization.id,
        provider: 'UAZAPI',
        externalInstanceId: 'demo-instance',
      },
    },
    create: {
      organizationId: organization.id,
      provider: 'UAZAPI',
      externalInstanceId: 'demo-instance',
      displayName: 'Instância de demonstração',
      connectionStatus: 'disconnected',
    },
    update: { displayName: 'Instância de demonstração' },
  });

  const templates = [
    [
      'follow_up_1',
      'Olá! Posso ajudar com alguma dúvida sobre a abertura da sua empresa?',
    ],
    [
      'follow_up_2',
      'Passando para confirmar se ainda deseja avançar com a abertura da empresa.',
    ],
    [
      'follow_up_final',
      'Este é nosso último lembrete. Quando quiser retomar, basta responder esta conversa.',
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
        version: 1,
        content,
        isDefault: true,
      },
      update: { content, isActive: true, isDefault: true },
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
      eligibleStages: ['Novo', 'Em qualificação', 'Proposta enviada'],
    },
    update: {
      isActive: true,
      eligibleStages: ['Novo', 'Em qualificação', 'Proposta enviada'],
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

  const contact = await prisma.contact.upsert({
    where: {
      organizationId_phone: {
        organizationId: organization.id,
        phone: '+5511999999999',
      },
    },
    create: {
      organizationId: organization.id,
      phone: '+5511999999999',
      name: 'Contato de demonstração',
    },
    update: { name: 'Contato de demonstração' },
  });

  const existingLead = await prisma.lead.findFirst({
    where: { organizationId: organization.id, contactId: contact.id },
  });
  if (!existingLead) {
    await prisma.lead.create({
      data: {
        organizationId: organization.id,
        contactId: contact.id,
        serviceId: service.id,
        pipelineStageId: initialStageId,
        ownerId: user.id,
        source: 'seed',
      },
    });
  }
}

try {
  await seed();
  console.info('Database seed completed.');
} finally {
  await disconnectPrisma();
}
