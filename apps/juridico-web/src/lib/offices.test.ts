import { expect, test } from 'bun:test';

import {
  describeOffice,
  diasDesde,
  type Office,
  retentionWarning,
} from './offices';

const agora = new Date('2026-09-21T12:00:00.000Z');

function escritorio(partes: Partial<Office> = {}): Office {
  return {
    id: 'id',
    nome: 'Escritório Exemplo',
    slug: 'escritorio-exemplo',
    criadoEm: '2026-01-10T12:00:00.000Z',
    canceladoEm: null,
    usuarios: 3,
    ehOMeu: false,
    ...partes,
  };
}

function diasAtras(dias: number): string {
  return new Date(agora.getTime() - dias * 86_400_000).toISOString();
}

test('resumo distingue ativo de encerrado e conta usuários no singular', () => {
  expect(describeOffice(escritorio())).toBe(
    'Ativo desde 10/01/2026 · 3 usuários',
  );
  expect(describeOffice(escritorio({ usuarios: 1 }))).toContain('1 usuário');
  expect(
    describeOffice(escritorio({ canceladoEm: '2026-09-01T12:00:00.000Z' })),
  ).toBe('Encerrado em 01/09/2026 · 3 usuários');
});

test('escritório ativo não recebe aviso de retenção', () => {
  expect(retentionWarning(escritorio(), agora)).toBe('');
});

// O aviso é o que separa "encerrei o contrato" de "os dados do cliente vão
// sumir": ele precisa dizer o prazo, não só que existe um.
test('dentro dos 30 dias, o aviso conta quanto falta para os processos', () => {
  const texto = retentionWarning(
    escritorio({ canceladoEm: diasAtras(10) }),
    agora,
  );
  expect(texto).toContain('processos dos clientes saem em 20 dia(s)');
  expect(texto).toContain('cadastro sai em 1815 dia(s)');
});

test('passados os 30 dias, o aviso diz que o prazo venceu', () => {
  const texto = retentionWarning(
    escritorio({ canceladoEm: diasAtras(40) }),
    agora,
  );
  expect(texto).toContain('Prazo de 30 dias vencido');
  // Fala em "saem no próximo expurgo": nada é apagado por esta tela.
  expect(texto).toContain('próximo expurgo');
});

test('passados os 5 anos, o aviso cobre o escritório inteiro', () => {
  const texto = retentionWarning(
    escritorio({ canceladoEm: diasAtras(5 * 365 + 1) }),
    agora,
  );
  expect(texto).toContain('Prazo de 5 anos vencido');
  expect(texto).toContain('escritório inteiro sai');
});

test('data inválida não quebra a tela', () => {
  expect(diasDesde('não é data', agora)).toBe(0);
  expect(describeOffice(escritorio({ criadoEm: 'x' }))).toContain(
    'data inválida',
  );
});
