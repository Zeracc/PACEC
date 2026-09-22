import type { User } from './types';

// Quem vê e altera o quê na tela Equipe. Espelha as permissões da API:
// `users:read` (OWNER, ADMIN, MANAGER) e `users:manage` (OWNER, ADMIN) em
// @pacec/juridico-auth; OABs com os papéis de gestão de
// apps/juridico-api/src/judicial-djen.controller.ts. Ver
// docs/entregas/008-juridico-equipe-advogados.md.

type Role = User['role'];

/** Equipe aparece no menu para quem pode listar usuários. */
export const canViewTeam = (role: Role) =>
  ['OWNER', 'ADMIN', 'MANAGER'].includes(role);

/** Criar usuário, trocar papel e telefone. */
export const canManageUsers = (role: Role) => ['OWNER', 'ADMIN'].includes(role);

/** Vincular e desvincular OAB e antecipar a consulta ao DJEN. */
export const canManageOabs = (role: Role) =>
  ['OWNER', 'ADMIN', 'MANAGER'].includes(role);
