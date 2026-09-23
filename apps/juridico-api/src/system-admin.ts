import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';

/**
 * The service catalogue belongs to whoever runs the system, not to the
 * office. The ids live in `.env.juridico` on purpose: an office OWNER/ADMIN
 * can change roles in Equipe, so a role would be self-grantable from the
 * panel, while this list is only editable on the server (guardrails 3.2).
 */
const uuid =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function systemAdminUserIds(
  environment: NodeJS.ProcessEnv = process.env,
): string[] {
  return (environment.JURIDICO_SYSTEM_ADMIN_USER_IDS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => uuid.test(value));
}

export function isSystemAdmin(
  user: Pick<AuthenticatedUser, 'id'>,
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return systemAdminUserIds(environment).includes(user.id.toLowerCase());
}

export function requireSystemAdmin(
  user: Pick<AuthenticatedUser, 'id'>,
  environment: NodeJS.ProcessEnv = process.env,
  // O que a pessoa tentou fazer, para a recusa dizer qual porta bateu. O
  // padrão mantém a mensagem do catálogo, que veio primeiro.
  acao = 'altera o catálogo de serviços',
): void {
  if (!isSystemAdmin(user, environment))
    throw new ForbiddenException(`Somente o responsável pelo sistema ${acao}.`);
}
