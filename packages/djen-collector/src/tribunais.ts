import { getJson, type OpcoesHttp } from './http.js';
import type { Tribunal, TribunalDefasado } from './types.js';

type GrupoCru = {
  uf: string;
  nomeEstado: string;
  instituicoes:
    | {
        sigla: string;
        nome: string;
        dataUltimoEnvio: string | null;
        active?: boolean;
      }[]
    | null;
};

/**
 * Cadastro nacional de tribunais que alimentam o DJEN — 118 instituições em
 * 28 grupos (27 UFs + "Nacional", que cobre STJ, STM, TSE, CJF, CNJ, SEEU e
 * as corregedorias) na leitura de 16/09/2026.
 *
 * Não é preciso pra consultar (o escopo nacional é simplesmente NÃO mandar
 * `siglaTribunal`), mas serve pra duas coisas que importam: validar sigla
 * quando o usuário quer restringir, e ler `dataUltimoEnvio` como sinal de
 * saúde.
 */
export async function listarTribunais(
  opcoes: OpcoesHttp,
  hoje: Date,
  signal?: AbortSignal,
): Promise<Tribunal[]> {
  const grupos = await getJson<GrupoCru[]>(
    '/api/v1/comunicacao/tribunal',
    {},
    opcoes,
    signal,
  );
  const saida: Tribunal[] = [];
  for (const grupo of grupos ?? []) {
    for (const inst of grupo.instituicoes ?? []) {
      saida.push({
        sigla: inst.sigla,
        nome: inst.nome,
        uf: grupo.uf || 'BR',
        nomeEstado: grupo.nomeEstado,
        ultimoEnvio: inst.dataUltimoEnvio ?? null,
        diasSemEnviar: diasDesde(inst.dataUltimoEnvio ?? null, hoje),
      });
    }
  }
  return saida;
}

/**
 * Tribunais sem publicar há mais de `toleranciaDias`.
 *
 * Por que isto existe: a API responde 200 com lista vazia tanto quando o
 * advogado não tem intimação quanto quando o tribunal simplesmente parou de
 * alimentar o DJEN. Pra quem depende disso pra não perder prazo, os dois
 * casos não podem ter a mesma aparência.
 *
 * Os TREs aparecem defasados quase sempre e isso é normal — Justiça Eleitoral
 * publica por temporada. Por isso eles saem da lista por padrão; passe
 * `incluirEleitorais: true` se quiser vê-los.
 */
export function detectarDefasados(
  tribunais: Tribunal[],
  opcoes: {
    toleranciaDias?: number;
    incluirEleitorais?: boolean;
    apenas?: string[];
  } = {},
): TribunalDefasado[] {
  const tolerancia = opcoes.toleranciaDias ?? 7;
  const apenas = opcoes.apenas?.map((s) => s.toUpperCase());
  return tribunais
    .filter((t) => (apenas ? apenas.includes(t.sigla.toUpperCase()) : true))
    .filter((t) => (opcoes.incluirEleitorais ? true : !/^TRE/i.test(t.sigla)))
    .filter((t) => t.diasSemEnviar != null && t.diasSemEnviar > tolerancia)
    .map((t) => ({
      sigla: t.sigla,
      nome: t.nome,
      uf: t.uf,
      ultimoEnvio: t.ultimoEnvio,
      diasSemEnviar: t.diasSemEnviar,
    }))
    .sort((a, b) => (b.diasSemEnviar ?? 0) - (a.diasSemEnviar ?? 0));
}

/** `dataUltimoEnvio` vem como dd/mm/yyyy. */
function diasDesde(ddmmyyyy: string | null, hoje: Date): number | null {
  if (!ddmmyyyy) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ddmmyyyy.trim());
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const alvo = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd));
  const ref = Date.UTC(
    hoje.getUTCFullYear(),
    hoje.getUTCMonth(),
    hoje.getUTCDate(),
  );
  return Math.floor((ref - alvo) / 86_400_000);
}
