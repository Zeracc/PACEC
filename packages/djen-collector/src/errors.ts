// Erro de consulta ao DJEN com um `code` estável, na mesma linha do que o
// EprocCollector faz com JudicialCollectorError — mas de propósito uma
// classe SEPARADA: este pacote não compartilha contrato nem dependência
// com os coletores de processo (eproc/PJe). Se um dia fizer sentido unificar,
// unifica no PACEC, não aqui.
export class DjenError extends Error {
  readonly code: DjenErrorCode;
  /** Resposta crua da API quando houve uma (útil pra log/diagnóstico). */
  readonly detalhe?: unknown;

  constructor(code: DjenErrorCode, message: string, detalhe?: unknown) {
    super(message);
    this.name = 'DjenError';
    this.code = code;
    this.detalhe = detalhe;
  }
}

export type DjenErrorCode =
  /** numeroOab vazio, não-numérico ou fora de 1..6 dígitos. */
  | 'DJEN_OAB_INVALIDA'
  /** ufOab ausente ou fora das 27 seccionais. Ver nota sobre homônimos no README. */
  | 'DJEN_UF_OAB_INVALIDA'
  /** Data fora de ISO yyyy-mm-dd, ou início depois do fim. */
  | 'DJEN_PERIODO_INVALIDO'
  /** Sigla de tribunal não encontrada no cadastro de /comunicacao/tribunal. */
  | 'DJEN_TRIBUNAL_DESCONHECIDO'
  /** A API respondeu, mas não em JSON no formato esperado. */
  | 'DJEN_RESPOSTA_INESPERADA'
  /** HTTP 5xx/429 persistente depois de esgotadas as tentativas. */
  | 'DJEN_INDISPONIVEL'
  /** Varredura parou antes de trazer o total anunciado — nunca devolvemos página truncada em silêncio. */
  | 'DJEN_VARREDURA_INCOMPLETA';
