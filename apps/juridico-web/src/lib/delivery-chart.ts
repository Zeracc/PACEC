/**
 * Situações de `judicial.deliveries`, a fila do worker do Jurídico, e como
 * elas viram barras no Painel.
 *
 * READ e DELIVERED entram juntas em "Entregues": para a equipe, o que importa
 * é ter chegado. FAILED e BLOCKED entram em "Falha": as duas exigem ação de
 * alguém. CANCELED tem barra própria — não é falha nem entrega, é envio que o
 * próprio sistema impediu (vínculo revogado antes do envio, opt-out), e
 * esconder isso deixava a soma das barras menor que o total de envios (achado
 * 7 da homologação).
 */
export type SituacaoDeEnvio =
  | 'PENDING'
  | 'SENDING'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'READ'
  | 'UNKNOWN'
  | 'FAILED'
  | 'BLOCKED'
  | 'CANCELED';

export const SITUACOES_DE_ENVIO: readonly SituacaoDeEnvio[] = [
  'PENDING',
  'SENDING',
  'ACCEPTED',
  'DELIVERED',
  'READ',
  'UNKNOWN',
  'FAILED',
  'BLOCKED',
  'CANCELED',
];

export const enviosChartItems: Array<{
  situacoes: SituacaoDeEnvio[];
  label: string;
  tone: string;
}> = [
  { situacoes: ['PENDING'], label: 'Na fila', tone: 'neutral' },
  { situacoes: ['SENDING'], label: 'Enviando', tone: 'info' },
  {
    situacoes: ['ACCEPTED', 'DELIVERED', 'READ'],
    label: 'Entregues',
    tone: 'success',
  },
  { situacoes: ['UNKNOWN'], label: 'Incertos', tone: 'warning' },
  { situacoes: ['FAILED', 'BLOCKED'], label: 'Falha', tone: 'danger' },
  { situacoes: ['CANCELED'], label: 'Cancelados', tone: 'neutral' },
];
