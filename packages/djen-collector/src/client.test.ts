import { describe, expect, test } from 'bun:test';

import { DjenClient } from './client.js';
import { DjenError } from './errors.js';
import { descobrirIdentidades } from './identidades.js';
import { mesmaOab, normalizarOab } from './oab.js';
import type { DjenItemCru } from './types.js';

// Todos os dados abaixo são sintéticos: nenhum nome, OAB ou processo real.
type Advogado = { nome: string; numero: string; uf: string };

function item(
  id: number,
  tribunal: string,
  advogados: Advogado[],
  data = '2026-09-14',
): DjenItemCru {
  return {
    id,
    hash: `hash-${id}`,
    data_disponibilizacao: data,
    siglaTribunal: tribunal,
    tipoComunicacao: 'Intimação',
    nomeOrgao: 'Vara Sintética',
    idOrgao: 1,
    texto: `Texto sintético ${id}`,
    numero_processo: `0000${id}`,
    numeroprocessocommascara: `0000${id}-00.2026.8.13.0001`,
    meio: 'D',
    meiocompleto: 'Diário de Justiça Eletrônico Nacional',
    link: null,
    tipoDocumento: 'Intimação',
    nomeClasse: 'PROCEDIMENTO COMUM',
    codigoClasse: '7',
    numeroComunicacao: id,
    ativo: true,
    status: 'P',
    motivo_cancelamento: null,
    data_cancelamento: null,
    destinatarios: [{ nome: 'PARTE SINTÉTICA', polo: 'A', comunicacao_id: id }],
    destinatarioadvogados: advogados.map((a, i) => ({
      advogado: { id: i, nome: a.nome, numero_oab: a.numero, uf_oab: a.uf },
    })),
  };
}

const ANA: Advogado = {
  nome: 'ANA SINTETICA SOUZA',
  numero: '123456',
  uf: 'MG',
};
const ANA_N: Advogado = {
  nome: 'ANA SINTETICA SOUZA',
  numero: '123456N',
  uf: 'MG',
};
const HOMONIMO_SP: Advogado = {
  nome: 'BRUNO OUTRO',
  numero: '123456',
  uf: 'SP',
};
const OUTRO_A: Advogado = {
  nome: 'CARLOS DIFERENTE',
  numero: '123456A',
  uf: 'MG',
};

type Chamada = { params: URLSearchParams; path: string };

/**
 * API DJEN falsa. Filtra como a real foi medida filtrando: `numeroOab` por
 * comparação EXATA de string, `ufOab` exato, `siglaTribunal` exato.
 */
function apiFalsa(
  base: DjenItemCru[],
  opcoes: {
    responder?: (params: URLSearchParams, chamada: number) => Response | null;
    tribunais?: Response | (() => Response);
    count?: (total: number) => number;
  } = {},
) {
  const chamadas: Chamada[] = [];
  const fetchImpl = (async (entrada: string | URL | Request) => {
    const url = new URL(String(entrada));
    chamadas.push({ params: url.searchParams, path: url.pathname });
    if (url.pathname.endsWith('/comunicacao/tribunal')) {
      const t = opcoes.tribunais;
      if (typeof t === 'function') return t();
      return (
        t?.clone() ??
        Response.json([
          {
            uf: 'MG',
            nomeEstado: 'Minas Gerais',
            instituicoes: [
              { sigla: 'TJMG', nome: 'TJMG', dataUltimoEnvio: '14/09/2026' },
              { sigla: 'TRT3', nome: 'TRT3', dataUltimoEnvio: '01/08/2026' },
            ],
          },
          {
            uf: '',
            nomeEstado: 'Nacional',
            instituicoes: [
              { sigla: 'SEEU', nome: 'SEEU', dataUltimoEnvio: '14/09/2026' },
            ],
          },
        ])
      );
    }
    const p = url.searchParams;
    const especial = opcoes.responder?.(p, chamadas.length);
    if (especial) return especial;
    const filtrados = base.filter((i) =>
      (i.destinatarioadvogados ?? []).some(
        (d) =>
          d.advogado?.numero_oab === p.get('numeroOab') &&
          (!p.get('ufOab') || d.advogado?.uf_oab === p.get('ufOab')) &&
          (!p.get('siglaTribunal') ||
            i.siglaTribunal === p.get('siglaTribunal')),
      ),
    );
    const pagina = Number(p.get('pagina') ?? '1');
    const tamanho = Number(p.get('itensPorPagina') ?? '5');
    const fatia = filtrados.slice((pagina - 1) * tamanho, pagina * tamanho);
    return Response.json(
      {
        status: 'success',
        message: 'Sucesso',
        count: opcoes.count ? opcoes.count(filtrados.length) : filtrados.length,
        items: fatia,
      },
      { headers: { 'x-ratelimit-limit': '20', 'x-ratelimit-remaining': '19' } },
    );
  }) as typeof fetch;
  return { fetchImpl, chamadas };
}

const periodo = { inicio: '2026-09-01', fim: '2026-09-14' };
const agora = () => new Date('2026-09-16T12:00:00Z');
const cliente = (fetchImpl: typeof fetch) =>
  new DjenClient({ fetchImpl, esperaBaseMs: 1, agora });

describe('escopo nacional', () => {
  test('não envia siglaTribunal e devolve os itens (regressão: nacional voltava vazio)', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA]), item(2, 'TRT3', [ANA])]);
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(r.comunicacoes.map((c) => c.id).sort()).toEqual([1, 2]);
    const consultas = api.chamadas.filter((c) =>
      c.path.endsWith('/comunicacao'),
    );
    expect(consultas.length).toBeGreaterThan(0);
    for (const c of consultas)
      expect(c.params.has('siglaTribunal')).toBe(false);
  });

  test('restringir faz uma consulta por tribunal, nunca lista separada por vírgula', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA]), item(2, 'TRT3', [ANA])]);
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
      escopo: { tribunais: ['tjmg', 'TRT3'] },
    });
    const siglas = api.chamadas
      .filter((c) => c.path.endsWith('/comunicacao'))
      .map((c) => c.params.get('siglaTribunal'));
    expect(siglas.sort()).toEqual(['TJMG', 'TRT3']);
    expect(siglas.some((s) => s?.includes(','))).toBe(false);
    expect(r.comunicacoes).toHaveLength(2);
  });

  test('tribunal fora do cadastro é erro antes de consultar', async () => {
    const api = apiFalsa([]);
    const erro = await cliente(api.fetchImpl)
      .consultar({
        oab: { numero: '123456', uf: 'MG' },
        periodo,
        escopo: { tribunais: ['TJXX'] },
      })
      .catch((e: unknown) => e);
    expect((erro as DjenError).code).toBe('DJEN_TRIBUNAL_DESCONHECIDO');
    expect(api.chamadas.some((c) => c.path.endsWith('/comunicacao'))).toBe(
      false,
    );
  });
});

describe('identidade do advogado', () => {
  test('UF sempre enviada: homônimo de outra seccional não vaza', async () => {
    const api = apiFalsa([
      item(1, 'TJMG', [ANA]),
      item(2, 'TJSP', [HOMONIMO_SP]),
    ]);
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(r.comunicacoes.map((c) => c.id)).toEqual([1]);
    for (const c of api.chamadas.filter((x) => x.path.endsWith('/comunicacao')))
      expect(c.params.get('ufOab')).toBe('MG');
  });

  test('UF inválida é erro, sem nenhuma requisição (a API devolveria lista vazia)', async () => {
    const api = apiFalsa([]);
    const erro = await cliente(api.fetchImpl)
      .consultar({ oab: { numero: '123456', uf: 'XX' }, periodo })
      .catch((e: unknown) => e);
    expect((erro as DjenError).code).toBe('DJEN_UF_OAB_INVALIDA');
    expect(api.chamadas).toHaveLength(0);
  });

  test('sufixo é enviado exato e a união recupera o que o número puro não acha', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA]), item(2, 'SEEU', [ANA_N])]);
    const c = cliente(api.fetchImpl);
    const soNumero = await c.consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(soNumero.comunicacoes.map((x) => x.id)).toEqual([1]);

    const uniao = await c.consultar({
      oabs: [
        { numero: '123456', uf: 'MG' },
        { numero: '123456', uf: 'MG', sufixo: 'N' },
        { numero: '123456', uf: 'mg' }, // duplicada: não consulta de novo
      ],
      periodo,
    });
    expect(uniao.comunicacoes.map((x) => x.id).sort()).toEqual([1, 2]);
    expect(uniao.oabs).toHaveLength(2);
    const seeu = uniao.comunicacoes.find((x) => x.id === 2);
    expect(seeu?.advogadoConsultado?.oab).toEqual({
      numero: '123456',
      sufixo: 'N',
      uf: 'MG',
    });
    expect(seeu?.correspondenciaOab).toBe('confirmada');
    const numeros = api.chamadas
      .filter((x) => x.path.endsWith('/comunicacao'))
      .map((x) => x.params.get('numeroOab'));
    expect(numeros).toContain('123456N');
  });

  test('mesma comunicação por duas identidades aparece uma vez só', async () => {
    const api = apiFalsa([item(7, 'TJMG', [ANA, ANA_N])]);
    const r = await cliente(api.fetchImpl).consultar({
      oabs: [
        { numero: '123456', uf: 'MG' },
        { numero: '123456N', uf: 'MG' },
      ],
      periodo,
    });
    expect(r.comunicacoes).toHaveLength(1);
  });

  test('comparação de OAB é exata no sufixo (4321 e 4321A podem ser pessoas diferentes)', () => {
    const base = normalizarOab({ numero: '4321', uf: 'DF' });
    expect(mesmaOab({ numero: '4321', uf: 'df' }, base)).toBe(true);
    expect(mesmaOab({ numero: '04321', uf: 'DF' }, base)).toBe(true);
    expect(mesmaOab({ numero: '4321A', uf: 'DF' }, base)).toBe(false);
    expect(normalizarOab({ numero: 'MG 123.456n', uf: 'mg' })).toEqual({
      numero: '123456',
      sufixo: 'N',
      uf: 'MG',
    });
    expect(() => normalizarOab({ numero: 'abc', uf: 'MG' })).toThrow(DjenError);
  });

  test('item devolvido pela API sem a OAB consultada é mantido e contado, nunca descartado', async () => {
    const semLista = { ...item(9, 'TJMG', []), destinatarioadvogados: [] };
    const api = apiFalsa([], {
      responder: (p) =>
        p.get('numeroOab') === '123456'
          ? Response.json({
              status: 'success',
              message: 'ok',
              count: 1,
              items: [semLista],
            })
          : null,
    });
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(r.comunicacoes).toHaveLength(1);
    expect(r.naoConfirmadas).toBe(1);
    expect(r.comunicacoes[0]?.correspondenciaOab).toBe('nao-confirmada');
  });
});

describe('completude', () => {
  test('pagina até o total anunciado', async () => {
    const muitos = Array.from({ length: 250 }, (_, i) =>
      item(i + 1, 'TJMG', [ANA]),
    );
    const api = apiFalsa(muitos);
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(r.comunicacoes).toHaveLength(250);
    expect(new Set(r.comunicacoes.map((c) => c.id)).size).toBe(250);
  });

  test('varredura mais curta que o total anunciado lança, não devolve lista truncada', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA])], {
      count: (total) => total + 3,
    });
    const erro = await cliente(api.fetchImpl)
      .consultar({ oab: { numero: '123456', uf: 'MG' }, periodo })
      .catch((e: unknown) => e);
    expect((erro as DjenError).code).toBe('DJEN_VARREDURA_INCOMPLETA');
  });

  test('período fora de ISO ou invertido é erro', async () => {
    const api = apiFalsa([]);
    for (const p of [
      { inicio: '14-09-2026', fim: '14-09-2026' },
      { inicio: '2026-09-14', fim: '2026-09-01' },
    ]) {
      const erro = await cliente(api.fetchImpl)
        .consultar({ oab: { numero: '123456', uf: 'MG' }, periodo: p })
        .catch((e: unknown) => e);
      expect((erro as DjenError).code).toBe('DJEN_PERIODO_INVALIDO');
    }
    expect(api.chamadas).toHaveLength(0);
  });

  test('falha no cadastro de tribunais vira null (não verificado), nunca lista vazia', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA])], {
      tribunais: () => new Response('falha', { status: 400 }),
    });
    const original = console.error;
    console.error = () => {};
    try {
      const r = await cliente(api.fetchImpl).consultar({
        oab: { numero: '123456', uf: 'MG' },
        periodo,
      });
      expect(r.comunicacoes).toHaveLength(1);
      expect(r.tribunaisDefasados).toBeNull();
    } finally {
      console.error = original;
    }
  });

  test('tribunal defasado aparece no resultado', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA])]);
    const r = await cliente(api.fetchImpl).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(r.tribunaisDefasados?.map((t) => t.sigla)).toEqual(['TRT3']);
  });
});

describe('taxa e falhas', () => {
  test('429 respeita Retry-After e não consome o orçamento de falhas', async () => {
    let limitadas = 0;
    const api = apiFalsa([item(1, 'TJMG', [ANA])], {
      responder: () => {
        if (limitadas >= 4) return null;
        limitadas++;
        return new Response('', {
          status: 429,
          headers: { 'retry-after': '0', 'x-ratelimit-remaining': '0' },
        });
      },
    });
    // tentativas=2: se 429 contasse como falha, 4 limitações derrubariam a consulta.
    const r = await new DjenClient({
      fetchImpl: api.fetchImpl,
      esperaBaseMs: 1,
      tentativas: 2,
      agora,
    }).consultar({
      oab: { numero: '123456', uf: 'MG' },
      periodo,
    });
    expect(limitadas).toBe(4);
    expect(r.comunicacoes).toHaveLength(1);
  });

  test('5xx persistente vira DJEN_INDISPONIVEL depois das tentativas', async () => {
    const api = apiFalsa([], {
      responder: () =>
        Response.json(
          {
            status: 'error',
            message:
              'O sistema está muito ocupado. Tente novamente mais tarde.',
          },
          { status: 500 },
        ),
    });
    const erro = await new DjenClient({
      fetchImpl: api.fetchImpl,
      esperaBaseMs: 1,
      tentativas: 3,
      agora,
    })
      .consultar({ oab: { numero: '123456', uf: 'MG' }, periodo })
      .catch((e: unknown) => e);
    expect((erro as DjenError).code).toBe('DJEN_INDISPONIVEL');
    expect(
      api.chamadas.filter((c) => c.path.endsWith('/comunicacao')),
    ).toHaveLength(3);
  });

  test('abort interrompe a consulta', async () => {
    const api = apiFalsa([item(1, 'TJMG', [ANA])]);
    const controller = new AbortController();
    controller.abort(new Error('lease perdida'));
    const erro = await cliente(api.fetchImpl)
      .consultar({
        oab: { numero: '123456', uf: 'MG' },
        periodo,
        signal: controller.signal,
      })
      .catch((e: unknown) => e);
    expect((erro as Error).message).toBe('lease perdida');
  });
});

describe('descoberta de identidades', () => {
  test('número exato é "exata"; variante nunca é exata; nome diferente vira "verificar"', async () => {
    const api = apiFalsa([
      item(1, 'TJMG', [ANA]),
      item(2, 'SEEU', [ANA_N]),
      item(3, 'TJMG', [OUTRO_A]),
    ]);
    const candidatos = await descobrirIdentidades(cliente(api.fetchImpl), {
      numero: '123456',
      uf: 'MG',
      periodo,
    });
    const porChave = new Map(
      candidatos.map((c) => [`${c.oab.numero}${c.oab.sufixo}`, c.confianca]),
    );
    expect(porChave.get('123456')).toBe('exata');
    expect(porChave.get('123456N')).toBe('provavel');
    expect(porChave.get('123456A')).toBe('verificar');
    expect(candidatos.filter((c) => c.confianca === 'exata')).toHaveLength(1);
  });
});

describe('normalização de OAB digitada', () => {
  test('aceita a seccional junto do número e recusa quando ela contradiz a UF', () => {
    expect(normalizarOab({ numero: 'MG 123.456', uf: 'mg' })).toEqual({
      numero: '123456',
      sufixo: '',
      uf: 'MG',
    });
    expect(normalizarOab({ numero: '123456/MG', uf: 'MG' })).toEqual({
      numero: '123456',
      sufixo: '',
      uf: 'MG',
    });
    expect(normalizarOab({ numero: '123/O', uf: 'BA' })).toEqual({
      numero: '123',
      sufixo: '/O',
      uf: 'BA',
    });
    expect(() => normalizarOab({ numero: 'SP 123456', uf: 'MG' })).toThrow(
      DjenError,
    );
  });

  test('sufixo nunca é descartado em silêncio', () => {
    expect(normalizarOab({ numero: '123456N', uf: 'MG', sufixo: '' })).toEqual({
      numero: '123456',
      sufixo: 'N',
      uf: 'MG',
    });
    expect(() =>
      normalizarOab({ numero: '123456N', uf: 'MG', sufixo: 'A' }),
    ).toThrow(DjenError);
  });
});

test('descoberta faz uma requisição por variante, mesmo com muitas comunicações', async () => {
  const muitos = Array.from({ length: 450 }, (_, i) =>
    item(i + 1, 'TJMG', [ANA]),
  );
  const api = apiFalsa(muitos);
  const candidatos = await descobrirIdentidades(cliente(api.fetchImpl), {
    numero: '123456',
    uf: 'MG',
    periodo,
  });
  const consultas = api.chamadas.filter((c) => c.path.endsWith('/comunicacao'));
  expect(candidatos[0]?.comunicacoes).toBe(450);
  expect(consultas).toHaveLength(13); // número puro + 12 sufixos observados
  expect(consultas.every((c) => c.params.get('pagina') === '1')).toBe(true);
});
