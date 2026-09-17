import { expect, test } from 'bun:test';

import { canManageOabs, canManageUsers, canViewTeam } from './team-access';

test('Equipe: gestor vê e cuida de OAB, mas só OWNER/ADMIN cria usuário', () => {
  expect(canViewTeam('MANAGER')).toBe(true);
  expect(canManageOabs('MANAGER')).toBe(true);
  expect(canManageUsers('MANAGER')).toBe(false);
  for (const role of ['OWNER', 'ADMIN'] as const) {
    expect(canViewTeam(role)).toBe(true);
    expect(canManageUsers(role)).toBe(true);
    expect(canManageOabs(role)).toBe(true);
  }
  for (const role of ['AGENT', 'VIEWER'] as const) {
    expect(canViewTeam(role)).toBe(false);
    expect(canManageUsers(role)).toBe(false);
    expect(canManageOabs(role)).toBe(false);
  }
});
