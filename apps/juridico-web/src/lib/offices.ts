/**
 * Escritórios atendidos pela instalação, na tela de administração do sistema.
 *
 * Os prazos repetidos aqui são os mesmos do expurgo
 * (`packages/judicial-store/src/retencao.ts`) e existem só para o painel
 * avisar o que vai acontecer e quando. Quem apaga é o expurgo; esta tela nunca
 * remove nada sozinha.
 */
export type Office = {
  id: string;
  nome: string;
  slug: string;
  criadoEm: string;
  canceladoEm: string | null;
  usuarios: number;
  ehOMeu: boolean;
};

export const DIAS_PROCESSOS_APOS_CANCELAMENTO = 30;
export const ANOS_CADASTRO_APOS_CANCELAMENTO = 5;

function formatarData(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return 'data inválida';
  return data.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/** Dias inteiros decorridos, para o aviso não oscilar dentro do mesmo dia. */
export function diasDesde(iso: string, agora = new Date()): number {
  const inicio = new Date(iso).getTime();
  if (Number.isNaN(inicio)) return 0;
  return Math.floor((agora.getTime() - inicio) / 86_400_000);
}

export function describeOffice(office: Office): string {
  const usuarios =
    office.usuarios === 1 ? '1 usuário' : `${office.usuarios} usuários`;
  if (office.canceladoEm)
    return `Encerrado em ${formatarData(office.canceladoEm)} · ${usuarios}`;
  return `Ativo desde ${formatarData(office.criadoEm)} · ${usuarios}`;
}

/**
 * O que a retenção fará com este escritório, em texto. Fala em "sai" e "saiu"
 * de propósito: o expurgo só acontece quando alguém roda o comando, e a tela
 * não deve prometer que já aconteceu.
 */
export function retentionWarning(office: Office, agora = new Date()): string {
  if (!office.canceladoEm) return '';
  const dias = diasDesde(office.canceladoEm, agora);
  const diasCadastro = ANOS_CADASTRO_APOS_CANCELAMENTO * 365;

  if (dias >= diasCadastro)
    return 'Prazo de 5 anos vencido: no próximo expurgo o escritório inteiro sai, com usuários, contatos e auditoria.';

  const cadastro = `O cadastro sai em ${diasCadastro - dias} dia(s).`;
  if (dias >= DIAS_PROCESSOS_APOS_CANCELAMENTO)
    return `Prazo de 30 dias vencido: os processos dos clientes saem no próximo expurgo. ${cadastro}`;

  const faltam = DIAS_PROCESSOS_APOS_CANCELAMENTO - dias;
  return `Os processos dos clientes saem em ${faltam} dia(s). ${cadastro}`;
}
