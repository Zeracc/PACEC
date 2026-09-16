import type { Oab, UfSeccional } from './oab.js';

// ---------------------------------------------------------------------------
// Forma crua da API (https://comunicaapi.pje.jus.br/api/v1/comunicacao).
// Campos conferidos contra respostas reais em 16/09/2026. Só está tipado o
// que a gente consome; a API manda mais campos e pode passar a mandar outros,
// por isso nada aqui é `exact`.
// ---------------------------------------------------------------------------

export type DjenAdvogadoCru = {
  id: number;
  nome: string;
  /** String, não número — vem sem zeros à esquerda ("123456"). */
  numero_oab: string;
  uf_oab: string;
};

export type DjenDestinatarioCru = {
  nome: string;
  /** "A" = ativo, "P" = passivo (polo da parte). */
  polo: string | null;
  comunicacao_id: number;
};

export type DjenItemCru = {
  id: number;
  hash: string;
  data_disponibilizacao: string; // yyyy-mm-dd
  siglaTribunal: string;
  tipoComunicacao: string;
  nomeOrgao: string;
  idOrgao: number | null;
  texto: string;
  numero_processo: string; // sem máscara
  numeroprocessocommascara: string | null;
  meio: string; // "D" = Diário Nacional, "E" = Plataforma Nacional de Editais
  meiocompleto: string | null;
  link: string | null;
  tipoDocumento: string | null;
  nomeClasse: string | null;
  codigoClasse: string | null;
  numeroComunicacao: number | null;
  ativo: boolean;
  status: string | null; // "P" nas amostras; o cadastro prevê cancelamento
  motivo_cancelamento: string | null;
  data_cancelamento: string | null;
  destinatarios: DjenDestinatarioCru[] | null;
  destinatarioadvogados: { advogado: DjenAdvogadoCru | null }[] | null;
};

export type DjenRespostaCrua = {
  status: string;
  message: string;
  count: number;
  items: DjenItemCru[] | null;
};

// ---------------------------------------------------------------------------
// Forma normalizada — o que sai deste pacote.
// ---------------------------------------------------------------------------

export type MeioComunicacao = 'diario' | 'edital' | 'desconhecido';

/**
 * Se a comunicação de fato bate com a OAB consultada.
 *
 * - `confirmada`: a OAB pesquisada está na lista de advogados da comunicação.
 *   244 de 244 itens de uma amostra real caíram aqui.
 * - `nao-confirmada`: a API devolveu o item no filtro da OAB, mas a OAB não
 *   aparece na lista de advogados (lista vazia, por exemplo). NÃO descartamos:
 *   num sistema de prazo, um item a mais pra conferir custa minutos e um item
 *   a menos custa o prazo. Quem chama decide o que fazer, e o resultado traz
 *   a contagem separada.
 */
export type CorrespondenciaOab = 'confirmada' | 'nao-confirmada';

export type Comunicacao = {
  /** Id numérico da comunicação no DJEN — chave estável pra deduplicar. */
  id: number;
  /** Hash do CNJ, alternativa de chave e usado na conferência pública. */
  hash: string;
  tribunal: string;
  orgao: string;
  /** Com máscara CNJ quando a API manda; senão, o número cru. */
  numeroProcesso: string;
  numeroProcessoSemMascara: string;
  tipoComunicacao: string;
  tipoDocumento: string | null;
  classe: { codigo: string | null; nome: string | null };
  meio: MeioComunicacao;
  meioDescricao: string | null;
  /** yyyy-mm-dd. É a data de DISPONIBILIZAÇÃO — ver nota sobre prazo no README. */
  dataDisponibilizacao: string;
  /** Inteiro teor publicado. */
  texto: string;
  link: string | null;
  /** false / com motivo de cancelamento = não deve gerar prazo. */
  ativa: boolean;
  cancelamento: { motivo: string; data: string | null } | null;
  destinatarios: { nome: string; polo: string | null }[];
  advogados: {
    nome: string;
    oab: { numero: string; sufixo: string; uf: string };
  }[];
  /** O advogado da lista que casa com a OAB consultada, quando confirmado. */
  advogadoConsultado: { nome: string; oab: Oab } | null;
  correspondenciaOab: CorrespondenciaOab;
};

export type Periodo = {
  /** yyyy-mm-dd, inclusivo. */
  inicio: string;
  /** yyyy-mm-dd, inclusivo. */
  fim: string;
};

/** Escopo territorial da consulta. `'nacional'` cobre os 118 tribunais do cadastro. */
export type EscopoConsulta = 'nacional' | { tribunais: string[] };

export type ConsultaPorOab = {
  /**
   * Identidade unica do advogado. Use `oabs` quando o advogado tiver mais de
   * um registro confirmado (ver `descobrirIdentidades`).
   */
  oab?: { numero: string; uf: string; sufixo?: string };
  /**
   * Todas as identidades confirmadas do advogado. Cada uma vira uma consulta
   * (o filtro da API e comparacao exata de string), e os resultados sao
   * unidos deduplicando por `id`.
   */
  oabs?: { numero: string; uf: string; sufixo?: string }[];
  periodo: Periodo;
  /** Padrão: `'nacional'`. */
  escopo?: EscopoConsulta;
  /** Filtra por meio. Padrão: sem filtro (traz diário e editais). */
  meio?: MeioComunicacao;
  signal?: AbortSignal;
};

export type ResultadoConsulta = {
  /** Identidades efetivamente consultadas. */
  oabs: Oab[];
  periodo: Periodo;
  escopo: EscopoConsulta;
  /** Sempre a lista completa do período: ou vem inteira, ou o método lança. */
  comunicacoes: Comunicacao[];
  /** Quantas vieram com `correspondenciaOab: 'nao-confirmada'` — revisar. */
  naoConfirmadas: number;
  consultadoEm: string; // ISO
  /**
   * Tribunais que, no momento da consulta, estavam sem enviar publicações há
   * mais tempo que o tolerado. Lista vazia não é garantia de nada, mas lista
   * cheia explica por que "não veio nada" pode não significar "não há nada".
   * `null` quando o cadastro de tribunais não pôde ser lido nesta consulta.
   */
  tribunaisDefasados: TribunalDefasado[] | null;
};

export type TribunalDefasado = {
  sigla: string;
  nome: string;
  uf: string;
  /** dd/mm/yyyy, como vem do cadastro. */
  ultimoEnvio: string | null;
  diasSemEnviar: number | null;
};

export type Tribunal = {
  sigla: string;
  nome: string;
  uf: string;
  nomeEstado: string;
  ultimoEnvio: string | null;
  diasSemEnviar: number | null;
};

export type { Oab, UfSeccional };
