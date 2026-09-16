import { expect, test } from 'bun:test';

import {
  isSystemAdmin,
  requireSystemAdmin,
  systemAdminUserIds,
} from './system-admin.js';

const owner = '11111111-1111-4111-8111-111111111111';
const office = '22222222-2222-4222-8222-222222222222';

test('dono do sistema: somente ids UUID da variável de ambiente valem', () => {
  const environment = {
    JURIDICO_SYSTEM_ADMIN_USER_IDS: ` ${owner.toUpperCase()} , nao-uuid, `,
  } as NodeJS.ProcessEnv;
  expect(systemAdminUserIds(environment)).toEqual([owner]);
  expect(isSystemAdmin({ id: owner }, environment)).toBe(true);
  // O responsável pelo escritório não entra na lista nem trocando de papel
  // no painel: a lista só existe no .env.juridico.
  expect(isSystemAdmin({ id: office }, environment)).toBe(false);
  expect(() => requireSystemAdmin({ id: office }, environment)).toThrow(
    'catálogo de serviços',
  );
  expect(() => requireSystemAdmin({ id: owner }, environment)).not.toThrow();
});

test('dono do sistema: variável ausente ou vazia não libera ninguém', () => {
  for (const environment of [
    {} as NodeJS.ProcessEnv,
    { JURIDICO_SYSTEM_ADMIN_USER_IDS: '' } as NodeJS.ProcessEnv,
    { JURIDICO_SYSTEM_ADMIN_USER_IDS: ',,' } as NodeJS.ProcessEnv,
  ]) {
    expect(systemAdminUserIds(environment)).toEqual([]);
    expect(isSystemAdmin({ id: owner }, environment)).toBe(false);
  }
});
