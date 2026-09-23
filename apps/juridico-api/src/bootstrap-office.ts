import { configureJudicialDatabase } from '@pacec/judicial-store';
import { PasswordService } from '@pacec/juridico-auth/password.service';
import { disconnectPrisma, getPrismaClient } from '@pacec/juridico-database';

configureJudicialDatabase();
const {
  JURIDICO_ADMIN_EMAIL: email,
  JURIDICO_ADMIN_PASSWORD: password,
  JURIDICO_OFFICE_NAME: name,
} = process.env;
if (!email || !password || password.length < 12 || !name)
  throw new Error(
    'Defina JURIDICO_ADMIN_EMAIL, JURIDICO_ADMIN_PASSWORD (12+ caracteres), JURIDICO_OFFICE_NAME.',
  );
try {
  const prisma = getPrismaClient();
  const passwordHash = await new PasswordService().hash(password);
  const organizationId = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: { name, slug: 'juridico-' + crypto.randomUUID() },
    });
    await tx.user.create({
      data: {
        organizationId: org.id,
        name: 'Administrador',
        email: email.trim().toLowerCase(),
        passwordHash,
        role: 'OWNER',
      },
    });
    await tx.pipeline.create({
      data: {
        organizationId: org.id,
        name: 'Atendimento jurídico',
        isDefault: true,
        stages: {
          create: [
            { organizationId: org.id, name: 'Novo contato', position: 0 },
            { organizationId: org.id, name: 'Em atendimento', position: 1 },
            { organizationId: org.id, name: 'Cliente', position: 2 },
            {
              organizationId: org.id,
              name: 'Encerrado',
              position: 3,
              isFinal: true,
            },
          ],
        },
      },
    });
    return org.id;
  });
  console.log('Escritório jurídico e administrador criados.');
  console.log(`JURIDICO_ORGANIZATION_ID=${organizationId}`);
} finally {
  await disconnectPrisma();
}
