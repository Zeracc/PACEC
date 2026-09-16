import { casaAlguma, type Oab } from './oab.js';
import type { Comunicacao, DjenItemCru, MeioComunicacao } from './types.js';

const MEIOS: Record<string, MeioComunicacao> = { D: 'diario', E: 'edital' };

/** Sigla do meio usada na query string, a partir do nosso enum. */
export function meioParaSigla(
  meio: MeioComunicacao | undefined,
): string | undefined {
  if (meio === 'diario') return 'D';
  if (meio === 'edital') return 'E';
  return undefined;
}

/** Quebra "123456N" em número e sufixo, como a API devolve em `numero_oab`. */
function partirNumeroOab(cru: unknown): {
  numero: string;
  sufixo: string;
  uf: string;
} {
  const texto = String(cru ?? '')
    .toUpperCase()
    .trim();
  return {
    numero: texto.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, ''),
    sufixo: texto.replace(/^0*\d+/, ''),
    uf: '',
  };
}

/**
 * Converte um item cru da API no nosso formato e resolve a atribuição: qual
 * das identidades cadastradas do advogado é a dona desta comunicação.
 */
export function normalizarComunicacao(
  cru: DjenItemCru,
  identidades: Oab[],
): Comunicacao {
  const advogados = (cru.destinatarioadvogados ?? [])
    .map((d) => d.advogado)
    .filter((a): a is NonNullable<typeof a> => a != null)
    .map((a) => {
      const { numero, sufixo } = partirNumeroOab(a.numero_oab);
      return {
        nome: a.nome,
        oab: { numero, sufixo, uf: String(a.uf_oab ?? '').toUpperCase() },
      };
    });

  let casado: { nome: string; oab: Oab } | null = null;
  for (const adv of advogados) {
    const id = casaAlguma(
      { numero: `${adv.oab.numero}${adv.oab.sufixo}`, uf: adv.oab.uf },
      identidades,
    );
    if (id) {
      casado = { nome: adv.nome, oab: id };
      break;
    }
  }

  const motivo = cru.motivo_cancelamento?.trim();

  return {
    id: cru.id,
    hash: cru.hash,
    tribunal: cru.siglaTribunal,
    orgao: cru.nomeOrgao,
    numeroProcesso: cru.numeroprocessocommascara?.trim() || cru.numero_processo,
    numeroProcessoSemMascara: cru.numero_processo,
    tipoComunicacao: cru.tipoComunicacao,
    tipoDocumento: cru.tipoDocumento,
    classe: { codigo: cru.codigoClasse, nome: cru.nomeClasse },
    meio: MEIOS[cru.meio] ?? 'desconhecido',
    meioDescricao: cru.meiocompleto,
    dataDisponibilizacao: cru.data_disponibilizacao,
    texto: cru.texto,
    link: cru.link,
    // `status` vem "P" em toda amostra que vimos; tratamos qualquer coisa
    // diferente de "P" como não-ativa, junto com `ativo: false` e motivo de
    // cancelamento preenchido. Conservador de propósito: comunicação
    // cancelada não pode virar prazo.
    ativa: cru.ativo !== false && (cru.status ?? 'P') === 'P' && !motivo,
    cancelamento: motivo ? { motivo, data: cru.data_cancelamento } : null,
    destinatarios: (cru.destinatarios ?? []).map((d) => ({
      nome: d.nome,
      polo: d.polo,
    })),
    advogados,
    advogadoConsultado: casado,
    correspondenciaOab: casado ? 'confirmada' : 'nao-confirmada',
  };
}
