export { DjenClient, type DjenClientOpcoes } from './client.js';
export { DjenError, type DjenErrorCode } from './errors.js';
export {
  type CandidatoIdentidade,
  descobrirIdentidades,
  descreverCandidato,
  type OpcoesDescoberta,
} from './identidades.js';
export {
  casaAlguma,
  ehUfSeccional,
  mesmaOab,
  normalizarOab,
  type Oab,
  oabParaString,
  paraParametroNumeroOab,
  SUFIXOS_OBSERVADOS,
  UFS_SECCIONAIS,
  type UfSeccional,
} from './oab.js';
export { detectarDefasados } from './tribunais.js';
export type {
  Comunicacao,
  ConsultaPorOab,
  CorrespondenciaOab,
  EscopoConsulta,
  MeioComunicacao,
  Periodo,
  ResultadoConsulta,
  Tribunal,
  TribunalDefasado,
} from './types.js';
