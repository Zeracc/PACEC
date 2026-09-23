import type { ArgumentsHost } from '@nestjs/common';
import { NotFoundException } from '@nestjs/common';
import { afterEach, expect, test } from 'bun:test';

import { JudicialErrorFilter } from './error.filter.js';

type Captured = { status?: number; body?: unknown };

/** ArgumentsHost mínimo: o filtro só usa switchToHttp().getResponse(). */
function fakeHost(captured: Captured) {
  const response = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: unknown) {
      captured.body = body;
      return this;
    },
  };
  return {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
}

const original = console.error;
afterEach(() => {
  console.error = original;
});

function captureErrorLog(run: () => void) {
  const lines: string[] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  };
  try {
    run();
  } finally {
    console.error = original;
  }
  return lines;
}

// Guardrails 6: um erro convertido em resposta genérica precisa deixar rastro.
// Sem isso, um 500 em produção não tem causa nenhuma para investigar.
test('erro desconhecido vira 500 e deixa o código no log', () => {
  const captured: Captured = {};
  const filter = new JudicialErrorFilter();
  const error = Object.assign(
    new Error('relation "judicial.inbound" does not exist'),
    {
      code: '42P01',
    },
  );

  const lines = captureErrorLog(() => filter.catch(error, fakeHost(captured)));

  expect(captured.status).toBe(500);
  expect(captured.body).toEqual({
    message: 'Não foi possível concluir a operação.',
  });
  expect(lines).toHaveLength(1);
  const logged = JSON.parse(lines[0]!) as Record<string, unknown>;
  expect(logged.event).toBe('juridico.request.failed');
  expect(logged.code).toBe('42P01');
  expect(logged.message).toBe('relation "judicial.inbound" does not exist');
});

// A rota do webhook Uazapi carrega o segredo no caminho, e o `detail` do
// PostgreSQL traz valores de coluna: nem um nem outro pode entrar no log.
test('o log não carrega segredo de rota nem dado pessoal do PostgreSQL', () => {
  const captured: Captured = {};
  const filter = new JudicialErrorFilter();
  const error = Object.assign(
    new Error('duplicate key value violates unique constraint "inbound_key"'),
    {
      code: '23514',
      detail: 'Key (phone)=(+5531999998888) already exists.',
      table: 'inbound',
    },
  );

  const lines = captureErrorLog(() => filter.catch(error, fakeHost(captured)));

  const raw = lines.join('');
  expect(raw).not.toContain('+5531999998888');
  expect(raw).not.toContain('already exists');
});

// Exceções do Nest já chegam com status e mensagem próprios: não são erro
// engolido e não devem poluir o log.
test('exceção HTTP do Nest passa direto, sem log', () => {
  const captured: Captured = {};
  const filter = new JudicialErrorFilter();

  const lines = captureErrorLog(() =>
    filter.catch(
      new NotFoundException('Registro não encontrado.'),
      fakeHost(captured),
    ),
  );

  expect(captured.status).toBe(404);
  expect(lines).toHaveLength(0);
});

// Erros com vocabulário próprio já viram resposta específica e continuam
// fora do log — o 500 genérico é que precisava de rastro.
test('erro conhecido vira resposta específica, sem log', () => {
  const captured: Captured = {};
  const filter = new JudicialErrorFilter();

  const lines = captureErrorLog(() =>
    filter.catch(new Error('JUDICIAL_ACCESS_DENIED'), fakeHost(captured)),
  );

  expect(captured.status).toBe(403);
  expect(lines).toHaveLength(0);
});
