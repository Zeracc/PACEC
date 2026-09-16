import { DjenError } from './errors.js';
import { getJson, type OpcoesHttp } from './http.js';
import { Limitador } from './limitador.js';
import { meioParaSigla, normalizarComunicacao } from './normalize.js';
import {
  normalizarOab,
  type Oab,
  oabParaString,
  paraParametroNumeroOab,
} from './oab.js';
import { detectarDefasados, listarTribunais } from './tribunais.js';
import type {
  Comunicacao,
  ConsultaPorOab,
  DjenRespostaCrua,
  EscopoConsulta,
  Periodo,
  ResultadoConsulta,
  Tribunal,
  TribunalDefasado,
} from './types.js';

const BASE_URL = 'https://comunicaapi.pje.jus.br';
const CAMINHO_CONSULTA = '/api/v1/comunicacao';

/**
 * Tamanho de página. A API aceita bem mais (1000 funciona; 5000 devolve 500),
 * mas 100 mantém a resposta num tamanho saudável e o custo de uma repetição
 * baixo. Uma consulta de um dia de um advogado costuma caber numa página só.
 */
const ITENS_POR_PAGINA = 100;

/** Trava de segurança: 200 páginas x 100 = 20.000 comunicações num período. */
const MAX_PAGINAS = 200;

const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;

export type DjenClientOpcoes = {
  baseUrl?: string;
  timeoutMs?: number;
  tentativas?: number;
  esperaBaseMs?: number;
  /**
   * Consultas simultâneas no fan-out por tribunal. Padrão 3 — a API não
   * publica limite de taxa, então a gente se auto-limita.
   */
  concorrencia?: number;
  /** Dias sem publicar a partir dos quais um tribunal entra em `tribunaisDefasados`. */
  toleranciaDefasagemDias?: number;
  fetchImpl?: typeof fetch;
  aoRepetir?: OpcoesHttp['aoRepetir'];
  /** Injetável pra teste determinístico. */
  agora?: () => Date;
};

/**
 * Cliente do DJEN / Comunica PJe (CNJ) — consulta de intimações e editais
 * por OAB, em âmbito nacional.
 *
 * É deliberadamente independente dos coletores de eproc e PJe: não importa
 * nada deles, não implementa `JudicialCollector` e não usa navegador. Aqueles
 * respondem "o que há no processo X"; este responde "o que foi publicado para
 * o advogado Y", que é uma pergunta de natureza diferente — sem número de
 * processo na entrada, sem captcha, sem scraping. É só HTTP + JSON.
 */
export class DjenClient {
  private readonly http: OpcoesHttp;
  private readonly concorrencia: number;
  private readonly toleranciaDefasagemDias: number;
  private readonly agora: () => Date;
  private cacheTribunais: { em: number; dados: Tribunal[] } | null = null;

  constructor(opcoes: DjenClientOpcoes = {}) {
    const fetchImpl = opcoes.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new DjenError(
        'DJEN_RESPOSTA_INESPERADA',
        'fetch global indisponível — use Node 18+ ou passe `fetchImpl`.',
      );
    }
    this.http = {
      baseUrl: opcoes.baseUrl ?? BASE_URL,
      timeoutMs: opcoes.timeoutMs ?? 30_000,
      tentativas: opcoes.tentativas ?? 3,
      esperaBaseMs: opcoes.esperaBaseMs ?? 1_000,
      // Um limitador por cliente: todo fan-out passa pelo mesmo orçamento.
      limitador: new Limitador(),
      fetchImpl,
      aoRepetir: opcoes.aoRepetir,
    };
    this.concorrencia = Math.max(1, opcoes.concorrencia ?? 3);
    this.toleranciaDefasagemDias = opcoes.toleranciaDefasagemDias ?? 7;
    this.agora = opcoes.agora ?? (() => new Date());
  }

  /**
   * Consulta as comunicações de um advogado num período.
   *
   * Escopo nacional é o padrão e é mais barato que filtrar: cobrir o Brasil
   * inteiro é NÃO mandar `siglaTribunal` — uma requisição para os 118
   * tribunais. Restringir a N tribunais custa N requisições, porque a API
   * aceita só uma sigla por chamada (`siglaTribunal=TJMG,TJSP` devolve
   * HTTP 500, e repetir o parâmetro faz valer só o último, em silêncio).
   *
   * Ou devolve o período inteiro, ou lança. Nunca uma lista truncada em
   * silêncio.
   */
  async consultar(input: ConsultaPorOab): Promise<ResultadoConsulta> {
    const entradas = input.oabs ?? (input.oab ? [input.oab] : []);
    if (entradas.length === 0) {
      throw new DjenError(
        'DJEN_OAB_INVALIDA',
        'Informe `oab` ou `oabs` — a consulta exige ao menos uma identidade.',
      );
    }
    // Dedup de identidades: consultar "123456/MG" duas vezes é só custo.
    const oabs = [
      ...new Map(
        entradas.map((e) => [
          oabParaString(normalizarOab(e)),
          normalizarOab(e),
        ]),
      ).values(),
    ];

    const periodo = validarPeriodo(input.periodo);
    const escopo: EscopoConsulta = input.escopo ?? 'nacional';
    const { signal } = input;

    const siglas = await this.resolverEscopo(escopo, signal);
    const meio = meioParaSigla(input.meio);
    const recortes: (string | undefined)[] =
      siglas.length === 0 ? [undefined] : siglas;

    // Produto cartesiano identidade x recorte. O filtro `numeroOab` da API é
    // comparação exata de string, então cada identidade precisa da sua própria
    // consulta — `123456` não traz `123456N`.
    const tarefas: { oab: Oab; sigla: string | undefined }[] = [];
    for (const oab of oabs)
      for (const sigla of recortes) tarefas.push({ oab, sigla });

    const porId = new Map<number, Comunicacao>();
    await this.emParalelo(tarefas, async ({ oab, sigla }) => {
      const itens = await this.varrer(oab, oabs, periodo, sigla, meio, signal);
      // Uma comunicação pode chegar por mais de uma identidade (o advogado
      // aparece duas vezes na mesma peça). O `id` do DJEN resolve.
      for (const item of itens) porId.set(item.id, item);
    });

    const comunicacoes = [...porId.values()].sort(
      (a, b) =>
        b.dataDisponibilizacao.localeCompare(a.dataDisponibilizacao) ||
        b.id - a.id,
    );

    return {
      oabs,
      periodo,
      escopo,
      comunicacoes,
      naoConfirmadas: comunicacoes.filter(
        (c) => c.correspondenciaOab === 'nao-confirmada',
      ).length,
      consultadoEm: this.agora().toISOString(),
      tribunaisDefasados: await this.defasados(escopo, signal),
    };
  }

  /**
   * Primeira página de UMA identidade, com o total que a API anuncia para o
   * período. Serve para sondar se um registro existe (descoberta de
   * identidades) com uma requisição, sem varrer milhares de comunicações. Não
   * use para acompanhar intimações: a amostra é parcial por definição.
   */
  async amostrar(input: {
    oab: { numero: string; uf: string; sufixo?: string };
    periodo: Periodo;
    signal?: AbortSignal;
  }): Promise<{ oab: Oab; total: number; amostra: Comunicacao[] }> {
    const oab = normalizarOab(input.oab);
    const periodo = validarPeriodo(input.periodo);
    const resposta = await getJson<DjenRespostaCrua>(
      CAMINHO_CONSULTA,
      {
        numeroOab: paraParametroNumeroOab(oab),
        ufOab: oab.uf,
        dataDisponibilizacaoInicio: periodo.inicio,
        dataDisponibilizacaoFim: periodo.fim,
        pagina: 1,
        itensPorPagina: ITENS_POR_PAGINA,
      },
      this.http,
      input.signal,
    );
    if (!resposta || !Array.isArray(resposta.items)) {
      throw new DjenError(
        'DJEN_RESPOSTA_INESPERADA',
        `DJEN devolveu resposta sem lista de itens${resposta?.message ? `: ${resposta.message}` : '.'}`,
        resposta,
      );
    }
    return {
      oab,
      total: resposta.count ?? resposta.items.length,
      amostra: resposta.items.map((cru) => normalizarComunicacao(cru, [oab])),
    };
  }

  /** Cadastro de tribunais do DJEN, com quando cada um publicou pela última vez. */
  async listarTribunais(signal?: AbortSignal): Promise<Tribunal[]> {
    const agora = Date.now();
    if (this.cacheTribunais && agora - this.cacheTribunais.em < 3_600_000) {
      return this.cacheTribunais.dados;
    }
    const dados = await listarTribunais(this.http, this.agora(), signal);
    this.cacheTribunais = { em: agora, dados };
    return dados;
  }

  // --- interno -------------------------------------------------------------

  /** Varre todas as páginas de um recorte e devolve os itens normalizados. */
  private async varrer(
    oab: Oab,
    identidades: Oab[],
    periodo: Periodo,
    siglaTribunal: string | undefined,
    meio: string | undefined,
    signal?: AbortSignal,
  ): Promise<Comunicacao[]> {
    const coletados = new Map<number, Comunicacao>();
    let totalAnunciado: number | null = null;

    for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
      signal?.throwIfAborted();

      const resposta = await getJson<DjenRespostaCrua>(
        CAMINHO_CONSULTA,
        {
          numeroOab: paraParametroNumeroOab(oab),
          ufOab: oab.uf,
          dataDisponibilizacaoInicio: periodo.inicio,
          dataDisponibilizacaoFim: periodo.fim,
          siglaTribunal,
          meio,
          pagina,
          itensPorPagina: ITENS_POR_PAGINA,
        },
        this.http,
        signal,
      );

      if (!resposta || !Array.isArray(resposta.items)) {
        // A API usa `status: "error"` com HTTP 200 em alguns casos.
        throw new DjenError(
          'DJEN_RESPOSTA_INESPERADA',
          `DJEN devolveu resposta sem lista de itens${resposta?.message ? `: ${resposta.message}` : '.'}`,
          resposta,
        );
      }

      totalAnunciado ??= resposta.count ?? 0;
      if (resposta.items.length === 0) break;

      for (const cru of resposta.items)
        coletados.set(cru.id, normalizarComunicacao(cru, identidades));
      if (coletados.size >= totalAnunciado) break;

      if (pagina === MAX_PAGINAS) {
        throw new DjenError(
          'DJEN_VARREDURA_INCOMPLETA',
          `Varredura de ${oabParaString(oab)} passou de ${MAX_PAGINAS} páginas em ${periodo.inicio}..${periodo.fim}` +
            `${siglaTribunal ? ` (${siglaTribunal})` : ''}. Divida o período em intervalos menores.`,
        );
      }
    }

    // O `count` da primeira página é o alvo. Se a varredura terminou com menos
    // que isso, alguma coisa mudou no meio (inserção retroativa é possível) —
    // preferimos falhar alto a devolver lista curta em silêncio, porque quem
    // consome isto conta prazo em cima.
    if (totalAnunciado != null && coletados.size < totalAnunciado) {
      throw new DjenError(
        'DJEN_VARREDURA_INCOMPLETA',
        `DJEN anunciou ${totalAnunciado} comunicações para ${oabParaString(oab)} em ` +
          `${periodo.inicio}..${periodo.fim}${siglaTribunal ? ` (${siglaTribunal})` : ''}, mas a varredura ` +
          `trouxe ${coletados.size}. Repita a consulta; se persistir, estreite o período.`,
      );
    }

    return [...coletados.values()];
  }

  /** `'nacional'` vira lista vazia = uma consulta sem `siglaTribunal`. */
  private async resolverEscopo(
    escopo: EscopoConsulta,
    signal?: AbortSignal,
  ): Promise<string[]> {
    if (escopo === 'nacional') return [];

    const pedidas = escopo.tribunais
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (pedidas.length === 0) return [];

    const cadastro = await this.listarTribunais(signal);
    const conhecidas = new Set(cadastro.map((t) => t.sigla.toUpperCase()));
    const desconhecidas = pedidas.filter((s) => !conhecidas.has(s));
    if (desconhecidas.length > 0) {
      throw new DjenError(
        'DJEN_TRIBUNAL_DESCONHECIDO',
        `Tribunal não encontrado no cadastro do DJEN: ${desconhecidas.join(', ')}. ` +
          `Use as siglas de listarTribunais() (ex.: TJMG, TRT3, STJ).`,
      );
    }
    return [...new Set(pedidas)];
  }

  private async defasados(
    escopo: EscopoConsulta,
    signal?: AbortSignal,
  ): Promise<TribunalDefasado[] | null> {
    try {
      const cadastro = await this.listarTribunais(signal);
      return detectarDefasados(cadastro, {
        toleranciaDias: this.toleranciaDefasagemDias,
        apenas: escopo === 'nacional' ? undefined : escopo.tribunais,
      });
    } catch (error) {
      // Sinal auxiliar: se o cadastro falhar, a consulta principal ainda vale.
      // Mas `null` (não verificado), nunca `[]` — lista vazia diria "nenhum
      // tribunal defasado", que é justamente o que não sabemos.
      signal?.throwIfAborted();
      console.error(
        JSON.stringify({
          event: 'djen.tribunais.failed',
          code: error instanceof DjenError ? error.code : 'UNKNOWN_ERROR',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return null;
    }
  }

  private async emParalelo<T>(
    itens: T[],
    tarefa: (item: T) => Promise<void>,
  ): Promise<void> {
    // Cursor por índice, não `fila.shift()` com `undefined` de sentinela: no
    // escopo nacional a lista é exatamente `[undefined]` (uma consulta sem
    // `siglaTribunal`), e a sentinela engolia o único item — o caso mais
    // importante do pacote ficava devolvendo zero em silêncio.
    let proximo = 0;
    const trabalhadores = Array.from(
      { length: Math.min(this.concorrencia, itens.length) },
      async () => {
        for (
          let indice = proximo++;
          indice < itens.length;
          indice = proximo++
        ) {
          await tarefa(itens[indice] as T);
        }
      },
    );
    await Promise.all(trabalhadores);
  }
}

function validarPeriodo(periodo: Periodo): Periodo {
  const inicio = String(periodo?.inicio ?? '').trim();
  const fim = String(periodo?.fim ?? '').trim();

  // A API é tolerante com formato (aceita dd-mm-yyyy e yyyy/mm/dd), mas
  // tolerância aqui é risco: 01-02-2026 é ambíguo e a gente não controla como
  // o lado de lá desempata. Exigimos ISO e pronto.
  const pares: [string, string][] = [
    ['inicio', inicio],
    ['fim', fim],
  ];
  for (const [nome, valor] of pares) {
    if (
      !ISO_DATA.test(valor) ||
      Number.isNaN(Date.parse(`${valor}T00:00:00Z`))
    ) {
      throw new DjenError(
        'DJEN_PERIODO_INVALIDO',
        `Data de ${nome} inválida: ${JSON.stringify(valor)}. Use yyyy-mm-dd.`,
      );
    }
  }
  if (inicio > fim) {
    throw new DjenError(
      'DJEN_PERIODO_INVALIDO',
      `Período invertido: início ${inicio} é depois do fim ${fim}.`,
    );
  }
  return { inicio, fim };
}
