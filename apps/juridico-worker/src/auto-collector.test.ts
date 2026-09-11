import {
  JUDICIAL_PROCESS_NOT_FOUND,
  type JudicialCollector,
} from '@pacec/judicial';
import { expect, test } from 'bun:test';

import { AutoJudicialCollector } from './auto-collector.js';

const snapshot = (
  tribunal: 'TJMG_1G' | 'TJMG_1G_EPROC',
): Awaited<ReturnType<JudicialCollector['collect']>> => ({
  tribunal,
  processNumber: '0000000-00.0000.8.13.0000',
  collectedAt: new Date().toISOString(),
  complete: true,
  movements: [],
  documents: [],
});

test('acha no PJe: nunca chama o eproc', async () => {
  let eprocCalls = 0;
  const pje: JudicialCollector = { collect: async () => snapshot('TJMG_1G') };
  const eproc: JudicialCollector = {
    collect: async () => {
      eprocCalls++;
      return snapshot('TJMG_1G_EPROC');
    },
  };
  const auto = new AutoJudicialCollector(pje, eproc);
  const result = await auto.collect({
    processNumber: '0000000-00.0000.8.13.0000',
    signal: new AbortController().signal,
  });
  expect(result.tribunal).toBe('TJMG_1G');
  expect(eprocCalls).toBe(0);
});

test('não acha no PJe (JUDICIAL_PROCESS_NOT_FOUND): cai pro eproc', async () => {
  const pje: JudicialCollector = {
    collect: async () => {
      throw new Error(JUDICIAL_PROCESS_NOT_FOUND);
    },
  };
  const eproc: JudicialCollector = {
    collect: async () => snapshot('TJMG_1G_EPROC'),
  };
  const auto = new AutoJudicialCollector(pje, eproc);
  const result = await auto.collect({
    processNumber: '0000000-00.0000.8.13.0000',
    signal: new AbortController().signal,
  });
  expect(result.tribunal).toBe('TJMG_1G_EPROC');
});

test('falha técnica do PJe (não é "não encontrado"): propaga, não tenta eproc', async () => {
  let eprocCalls = 0;
  const pje: JudicialCollector = {
    collect: async () => {
      throw new Error('TABLE_UPDATE_TIMEOUT');
    },
  };
  const eproc: JudicialCollector = {
    collect: async () => {
      eprocCalls++;
      return snapshot('TJMG_1G_EPROC');
    },
  };
  const auto = new AutoJudicialCollector(pje, eproc);
  await expect(
    auto.collect({
      processNumber: '0000000-00.0000.8.13.0000',
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('TABLE_UPDATE_TIMEOUT');
  expect(eprocCalls).toBe(0);
});

test('não acha em nenhum dos dois: propaga o erro do eproc', async () => {
  const pje: JudicialCollector = {
    collect: async () => {
      throw new Error(JUDICIAL_PROCESS_NOT_FOUND);
    },
  };
  const eproc: JudicialCollector = {
    collect: async () => {
      throw new Error(JUDICIAL_PROCESS_NOT_FOUND);
    },
  };
  const auto = new AutoJudicialCollector(pje, eproc);
  await expect(
    auto.collect({
      processNumber: '0000000-00.0000.8.13.0000',
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow(JUDICIAL_PROCESS_NOT_FOUND);
});
