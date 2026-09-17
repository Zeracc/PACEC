import type { JudicialInteractive } from './messaging.js';

// Intimação do DJEN ligada a um processo do escritório. O sistema classifica
// a publicação pelo tipo informado pelo tribunal e monta textos factuais;
// não interpreta o inteiro teor nem calcula prazo (disponibilização não é
// publicação — CPC, art. 224, §2º). Ver
// docs/entregas/006-juridico-intimacao-processo.md.

export type JudicialPublication = {
  communicationType: string;
  documentType: string | null;
  medium: 'diario' | 'edital' | 'desconhecido';
};

export type JudicialPublicationKind =
  'CITACAO' | 'INTIMACAO' | 'EDITAL' | 'COMUNICACAO';

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase();

export function classifyJudicialPublication(publication: JudicialPublication): {
  kind: JudicialPublicationKind;
  movement: string;
} {
  const text = plain(
    `${publication.communicationType} ${publication.documentType ?? ''}`,
  );
  if (publication.medium === 'edital' || text.includes('EDITAL'))
    return { kind: 'EDITAL', movement: 'Publicação de edital' };
  if (text.includes('CITACAO'))
    return { kind: 'CITACAO', movement: 'Publicação de citação' };
  if (text.includes('INTIMACAO'))
    return { kind: 'INTIMACAO', movement: 'Publicação de intimação' };
  return {
    kind: 'COMUNICACAO',
    movement: 'Publicação no Diário de Justiça Eletrônico',
  };
}

export const CASE_UPDATE_ACTION =
  'Revisar e decidir se deseja comunicar o cliente.';

/** "Nova intimação relacionada ao processo de Maria Silva." */
export function formatCaseUpdateHeadline(input: {
  kind: JudicialPublicationKind;
  clientNames: string | null;
  processNumber: string;
}) {
  const subject = {
    CITACAO: 'Nova citação relacionada',
    INTIMACAO: 'Nova intimação relacionada',
    EDITAL: 'Novo edital relacionado',
    COMUNICACAO: 'Nova comunicação relacionada',
  }[input.kind];
  const clients = input.clientNames?.trim();
  return clients
    ? `${subject} ao processo de ${clients}.`
    : `${subject} ao processo ${input.processNumber}.`;
}

const brazilianDate = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
};

/**
 * Rascunho para o cliente. Usa só dados de cabeçalho da publicação — nunca o
 * inteiro teor, que traz nomes e documentos das partes, inclusive da parte
 * contrária. O advogado revisa e edita antes de aprovar.
 */
export function formatCaseUpdateDraft(
  input: JudicialPublication & {
    processNumber: string;
    availableOn: string;
    tribunal: string;
    courtUnit: string;
  },
) {
  const { movement } = classifyJudicialPublication(input);
  const origin = [input.tribunal, input.courtUnit.trim()]
    .filter(Boolean)
    .join(' — ');
  return (
    `Houve uma ${movement.charAt(0).toLowerCase()}${movement.slice(1)} no seu processo ${input.processNumber}, ` +
    `disponibilizada em ${brazilianDate(input.availableOn)} (${origin}). ` +
    'O escritório está analisando e vai orientar você sobre os próximos passos.'
  );
}

/**
 * Aviso curto que abre a conversa. Uma linha só: fora da janela de 24 horas
 * ele segue como variável do template da Meta, que não aceita quebra de linha.
 * Não revela o conteúdo; o resumo só vai quando o cliente responde.
 */
export function formatCaseUpdateNotice(processNumber: string) {
  return `Há uma atualização no seu processo ${processNumber}. Responda VER para receber o resumo do escritório. Envie SAIR para não receber mensagens.`;
}

export const CASE_UPDATE_NOTICE_MENU: JudicialInteractive = {
  options: [{ id: 'judicial:update', title: 'Ver atualização' }],
  presentation: 'button',
};

export const CASE_UPDATE_NONE_PENDING =
  'Não há atualização de processo aguardando para este número. Para consultar um processo, responda CONSULTAR.';

export const CASE_UPDATE_MORE_PENDING =
  'Há outra atualização aguardando. Responda VER para receber.';
