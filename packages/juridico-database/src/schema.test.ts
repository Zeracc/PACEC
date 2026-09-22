import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

// O schema do Jurídico nasceu do schema único em 22/09/2026 (entrega 016),
// sem as tabelas que são só do Contábil. Este teste impede que elas voltem e
// garante que o schema `judicial`, criado por SQL à mão, encontra as tabelas
// do Prisma às quais aponta.
const raiz = resolve(import.meta.dirname, '../../..');
const schema = readFileSync(
  resolve(import.meta.dirname, '../prisma/schema.prisma'),
  'utf8',
);
const modelos = [...schema.matchAll(/^model (\w+) \{/gm)].map(
  ([, nome]) => nome,
);

/** Tabelas do fluxo comercial, de pagamento e de abertura de empresa. */
const doContabil = [
  'BusinessProcessHistory',
  'CompanyOnboarding',
  'LeadAlert',
  'LeadDocument',
  'MessageMedia',
  'OnboardingDocument',
  'OnboardingHistory',
  'OnboardingIssue',
  'OnboardingPartner',
  'Payment',
  'PaymentWebhookEvent',
  'Proposal',
  'ProposalEvent',
  'Sale',
  'ServiceDocumentRequirement',
  'ServicePrice',
];

describe('schema do Jurídico', () => {
  test('não tem nenhuma tabela do Contábil', () => {
    expect(modelos.filter((nome) => doContabil.includes(nome!))).toEqual([]);
  });

  test('tem as tabelas que o schema judicial referencia', () => {
    const pasta = resolve(raiz, 'packages/judicial-store/migrations');
    const referenciadas = new Set<string>();
    for (const arquivo of readdirSync(pasta).filter((n) => n.endsWith('.sql')))
      for (const [, tabela] of readFileSync(
        resolve(pasta, arquivo),
        'utf8',
      ).matchAll(/REFERENCES\s+(?:public\.)?"(\w+)"/g))
        referenciadas.add(tabela!);
    expect(referenciadas.size).toBeGreaterThan(0);
    expect([...referenciadas].filter((t) => !modelos.includes(t))).toEqual([]);
  });

  // O runtime do Jurídico nunca lê o .env do Contábil (guardrails 3.1).
  test('a configuração do Prisma só lê o .env.juridico', () => {
    const config = readFileSync(
      resolve(import.meta.dirname, '../prisma.config.ts'),
      'utf8',
    );
    const arquivos = [
      ...config.matchAll(/['"](\.\.\/)*(\.env[\w.]*)['"]/g),
    ].map(([, , nome]) => nome);
    expect(arquivos).toEqual(['.env.juridico']);
  });
});
