import type { DjenClient } from './client.js';
import {
  normalizarOab,
  type Oab,
  oabParaString,
  SUFIXOS_OBSERVADOS,
} from './oab.js';
import type { Periodo } from './types.js';

/**
 * Um registro de advogado encontrado no DJEN que PODE ser a pessoa cadastrada.
 *
 * "Pode" é literal: o pacote não decide identidade sozinho. Ver `confianca`.
 */
export type CandidatoIdentidade = {
  oab: Oab;
  /** Nomes com que este registro aparece no DJEN (tribunais divergem na grafia). */
  nomes: string[];
  /** Quantas comunicações este registro teve no período sondado (total da API). */
  comunicacoes: number;
  /**
   * Tribunais vistos na amostra (primeira página, até 100 comunicações) —
   * pode não listar todos quando `comunicacoes` passa disso.
   */
  tribunais: string[];
  /**
   * - `exata`: é o número que o advogado digitou, sem sufixo. Entra direto.
   * - `provavel`: variante com sufixo cujo nome bate com o do registro exato.
   * - `verificar`: variante com sufixo cujo nome NÃO bate. Pode ser grafia
   *   diferente do mesmo advogado, pode ser outra pessoa.
   *
   * `provavel` e `verificar` **exigem confirmação humana** antes de virarem
   * identidade ativa. Medido em campo: o sufixo `N` foi a mesma pessoa em
   * 131 de 131 casos, mas o sufixo `A` foi OUTRA pessoa em 3 de 25 — e um
   * único falso positivo entrega a intimação de um estranho.
   */
  confianca: 'exata' | 'provavel' | 'verificar';
};

export type OpcoesDescoberta = {
  numero: string;
  uf: string;
  /** Nome do advogado, se houver no cadastro. Melhora a classificação. */
  nome?: string;
  /**
   * Janela sondada. Padrão: último ano. Quanto maior, mais chance de
   * enxergar uma variante que o advogado usa pouco.
   */
  periodo?: Periodo;
  signal?: AbortSignal;
};

/**
 * Descobre quais registros de OAB no DJEN podem pertencer a este advogado.
 *
 * Roda UMA VEZ, no cadastro — não no laço diário. Sonda o número exato e cada
 * sufixo já observado em campo, porque o filtro da API é comparação exata de
 * string: `numeroOab=123456` não encontra `123456N`.
 *
 * O resultado é uma lista para o advogado confirmar, não uma decisão
 * automática. Depois de confirmada, a lista de identidades vira campo do
 * cadastro e é ela que alimenta a varredura diária.
 */
export async function descobrirIdentidades(
  cliente: DjenClient,
  opcoes: OpcoesDescoberta,
): Promise<CandidatoIdentidade[]> {
  // Sonda a partir do número-base: um "123456N" digitado também deve fazer
  // aparecer "123456" puro e as outras variantes para confirmação.
  const base: Oab = {
    ...normalizarOab({ numero: opcoes.numero, uf: opcoes.uf }),
    sufixo: '',
  };
  const periodo = opcoes.periodo ?? ultimoAno();

  const variantes: Oab[] = [
    base,
    ...SUFIXOS_OBSERVADOS.map((s) => ({ ...base, sufixo: s })),
  ];

  // Sequencial de propósito. São ~13 sondagens numa operação que roda uma vez
  // por advogado, no cadastro; disparar tudo de uma vez só serve para estourar
  // o limite de taxa da API (medido: 429 na 20ª requisição sem pausa).
  const achados: {
    oab: Oab;
    nomes: string[];
    comunicacoes: number;
    tribunais: string[];
  }[] = [];
  for (const oab of variantes) {
    // Uma requisição por variante: existência, total e nomes vêm da primeira
    // página. Varrer tudo (1.332 comunicações/ano numa OAB medida) tornaria a
    // descoberta lenta demais para uma ação disparada pelo painel.
    const r = await cliente.amostrar({ oab, periodo, signal: opcoes.signal });
    const nomes = new Set<string>();
    const tribunais = new Set<string>();
    for (const c of r.amostra) {
      tribunais.add(c.tribunal);
      if (c.advogadoConsultado?.nome) nomes.add(c.advogadoConsultado.nome);
    }
    achados.push({
      oab,
      nomes: [...nomes],
      comunicacoes: r.total,
      tribunais: [...tribunais].sort(),
    });
  }

  const comDados = achados.filter((a) => a.comunicacoes > 0);
  const exato = comDados.find((a) => a.oab.sufixo === '');

  // Referência de nome: o que o cadastro informou, senão o nome do registro exato.
  const referencia = [opcoes.nome, ...(exato?.nomes ?? [])]
    .filter((n): n is string => Boolean(n))
    .map(canonizar);

  return comDados
    .map((a): CandidatoIdentidade => ({
      oab: a.oab,
      nomes: a.nomes,
      comunicacoes: a.comunicacoes,
      tribunais: a.tribunais,
      confianca:
        a.oab.sufixo === ''
          ? 'exata'
          : a.nomes.some((n) =>
                referencia.some((r) => pareceMesmaPessoa(canonizar(n), r)),
              )
            ? 'provavel'
            : 'verificar',
    }))
    .sort((x, y) => y.comunicacoes - x.comunicacoes);
}

/** Resumo pronto para a tela de confirmação do cadastro. */
export function descreverCandidato(c: CandidatoIdentidade): string {
  const rotulo = {
    exata: 'confirmado',
    provavel: 'provável',
    verificar: 'CONFERIR',
  }[c.confianca];
  return (
    `${oabParaString(c.oab)} [${rotulo}] — ${c.nomes.join(' / ') || '(sem nome)'} — ` +
    `${c.comunicacoes} comunicações em ${c.tribunais.length} tribunais (${c.tribunais.slice(0, 5).join(', ')})`
  );
}

function canonizar(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Mesmo primeiro nome + ao menos um sobrenome em comum.
 *
 * Deliberadamente frouxo, porque os tribunais gravam o mesmo advogado de
 * formas diferentes (medido: nome completo no TJMG, só dois dos nomes no TJSP
 * e "ADVOGADO NÃO CADASTRADO NO SISTEMA PROJUDI" no TJPR, com a OAB correta). Frouxo aqui é seguro porque isto só decide entre
 * `provavel` e `verificar` — os dois vão para confirmação humana de todo jeito.
 */
function pareceMesmaPessoa(a: string, b: string): boolean {
  const pa = a.split(' ').filter(Boolean);
  const pb = b.split(' ').filter(Boolean);
  if (pa.length === 0 || pb.length === 0 || pa[0] !== pb[0]) return false;
  const sobrenomesB = new Set(pb.slice(1));
  return pa.slice(1).some((s) => sobrenomesB.has(s));
}

function ultimoAno(): Periodo {
  const hoje = new Date();
  const fim = hoje.toISOString().slice(0, 10);
  const inicio = new Date(
    Date.UTC(hoje.getUTCFullYear() - 1, hoje.getUTCMonth(), hoje.getUTCDate()),
  )
    .toISOString()
    .slice(0, 10);
  return { inicio, fim };
}
