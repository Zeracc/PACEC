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
});
