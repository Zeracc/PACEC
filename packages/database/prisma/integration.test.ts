import { resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const { disconnectPrisma, getPrismaClient } = await import('../src/client.js');
const { ContactRepository, createRepositories } =
  await import('../src/repositories.js');
const { withTransaction } = await import('../src/index.js');

beforeAll(async () => {
  await getPrismaClient().organization.deleteMany();
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('database repositories', () => {
  test('normalizes contact phone numbers and enforces organization scope', async () => {
    const prisma = getPrismaClient();
    const firstOrganization = await prisma.organization.create({
      data: { name: 'Primeira organização', slug: 'first-test-organization' },
    });
    const secondOrganization = await prisma.organization.create({
      data: { name: 'Segunda organização', slug: 'second-test-organization' },
    });
    const contacts = new ContactRepository(prisma);

    const contact = await contacts.upsert(
      { organizationId: firstOrganization.id },
      { phone: '(11) 99999-9999', name: 'Contato de teste' },
    );

    expect(contact.phone).toBe('+11999999999');
    expect(
      await contacts.findByPhone(
        { organizationId: firstOrganization.id },
        '+11 99999-9999',
      ),
    ).not.toBeNull();
    expect(
      await contacts.findByPhone(
        { organizationId: secondOrganization.id },
        '+11 99999-9999',
      ),
    ).toBeNull();
  });

  test('executes repository work inside a transaction', async () => {
    const organization = await withTransaction(
      async ({ organizations, contacts }) => {
        const created = await organizations.create({
          name: 'Organização transacional',
          slug: 'transaction-test-organization',
        });
        await contacts.upsert(
          { organizationId: created.id },
          { phone: '+5511988888888', name: 'Contato transacional' },
        );
        return created;
      },
    );

    const repositories = createRepositories(getPrismaClient());
    expect(
      await repositories.contacts.findByPhone(
        { organizationId: organization.id },
        '+55 11 98888-8888',
      ),
    ).not.toBeNull();
  });

  test('keeps an auditable WhatsApp consent history', async () => {
    const repositories = createRepositories(getPrismaClient());
    const organization = await repositories.organizations.create({
      name: 'Organização de consentimento',
      slug: 'whatsapp-consent-test-organization',
    });
    const scope = { organizationId: organization.id };
    const contact = await repositories.contacts.upsert(scope, {
      phone: '+5511977777777',
      name: 'Contato consentido',
    });
    await repositories.contacts.recordWhatsAppConsent(scope, {
      contactId: contact.id,
      action: 'GRANTED',
      source: 'FORM',
      categories: ['SERVICE'],
      evidence: 'form-submission:test',
      occurredAt: new Date('2026-08-06T12:00:00.000Z'),
    });
    await repositories.contacts.recordWhatsAppConsent(scope, {
      contactId: contact.id,
      action: 'REVOKED',
      source: 'WHATSAPP_CONTACT_REQUEST',
      categories: ['SERVICE'],
      evidence: 'provider-message:test',
      occurredAt: new Date('2026-08-06T13:00:00.000Z'),
    });

    const history = await repositories.contacts.listWhatsAppConsents(
      scope,
      contact.id,
    );
    const updated = await repositories.contacts.findByPhone(
      scope,
      contact.phone,
    );
    expect(history.map((entry) => entry.action)).toEqual([
      'REVOKED',
      'GRANTED',
    ]);
    expect(updated?.optedOutAt).not.toBeNull();
  });

  test('allows a single probe after the quality circuit cooldown', async () => {
    const repositories = createRepositories(getPrismaClient());
    const organization = await repositories.organizations.create({
      name: 'Organização do circuit breaker',
      slug: 'whatsapp-circuit-test-organization',
    });
    const scope = { organizationId: organization.id };
    const instance = await repositories.whatsappInstances.upsert(scope, {
      provider: 'UAZAPI',
      externalInstanceId: 'quality-circuit-instance',
      displayName: 'Instância de teste',
    });
    const now = new Date('2026-08-06T15:00:00.000Z');
    await repositories.whatsappInstances.openQualityCircuit(
      scope,
      instance.id,
      'TEST_FAILURES',
      new Date('2026-08-06T13:00:00.000Z'),
    );

    const probe =
      await repositories.whatsappInstances.acquireQualityCircuitPermit(
        scope,
        instance.id,
        now,
        60,
      );
    const secondProbe =
      await repositories.whatsappInstances.acquireQualityCircuitPermit(
        scope,
        instance.id,
        now,
        60,
      );
    expect(probe.allowed && probe.probe).toBe(true);
    expect(secondProbe.allowed).toBe(false);

    await repositories.whatsappInstances.recordQualitySuccess(
      scope,
      instance.id,
      now,
    );
    expect(
      (await repositories.whatsappInstances.findById(scope, instance.id))
        ?.qualityCircuitState,
    ).toBe('CLOSED');
  });

  test('does not expose document media across organizations', async () => {
    const prisma = getPrismaClient();
    const repositories = createRepositories(prisma);
    const owner = await repositories.organizations.create({
      name: 'Organização dona do documento',
      slug: 'document-owner-organization',
    });
    const outsider = await repositories.organizations.create({
      name: 'Organização sem acesso',
      slug: 'document-outsider-organization',
    });
    const scope = { organizationId: owner.id };
    const contact = await repositories.contacts.upsert(scope, {
      phone: '+5511966666666',
      name: 'Titular do documento',
    });
    const instance = await repositories.whatsappInstances.upsert(scope, {
      provider: 'UAZAPI',
      externalInstanceId: 'document-scope-instance',
      displayName: 'Instância documental',
    });
    const conversation = await repositories.conversations.findOrCreateActive(
      scope,
      {
        contactId: contact.id,
        whatsappInstanceId: instance.id,
        lastMessageAt: new Date(),
      },
    );
    const message = await repositories.messages.create(scope, {
      conversationId: conversation.id,
      whatsappInstanceId: instance.id,
      direction: 'INBOUND',
      type: 'DOCUMENT',
      status: 'DELIVERED',
    });
    const media = await repositories.messageMedia.create(scope, {
      messageId: message.id,
      mimeType: 'application/pdf',
      storageKey: `${owner.id}/private.pdf`,
      status: 'AVAILABLE',
    });

    expect(
      await repositories.messageMedia.findById(scope, media.id),
    ).not.toBeNull();
    expect(
      await repositories.messageMedia.findById(
        { organizationId: outsider.id },
        media.id,
      ),
    ).toBeNull();
  });
});
