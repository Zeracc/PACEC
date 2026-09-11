import {
  JUDICIAL_PROCESS_NOT_FOUND,
  type JudicialCollector,
} from '@pacec/judicial';

// Descoberta automática de sistema (judicial.cases.tribunal='TJMG_AUTO'):
// tenta PJe primeiro (sem captcha, mais barato) e só cai pro eproc quando o
// PJe responder positivamente "não encontrado" — nunca em qualquer outro
// erro (timeout de rede, layout mudou, captcha do eproc falhou etc.), pra
// não mascarar falha técnica do PJe como "deve ser eproc" e queimar
// tentativas de captcha à toa num processo que na verdade está no PJe.
//
// Resultado bem-sucedido carrega o tribunal concreto que respondeu
// (snapshot.tribunal) — JudicialStore.complete() usa isso pra gravar a
// descoberta de volta em judicial.cases, então da próxima consulta em
// diante o dispatch vai direto pro collector certo, sem tentar PJe de novo.
export type AutoJudicialCollectorEvents = {
  // Chamado só quando o PJe respondeu "não encontrado" de verdade e a
  // tentativa vai migrar pro eproc — nunca em falha técnica. Opcional:
  // hoje o worker real não usa (loga só o resultado final), mas scripts
  // manuais/demos usam pra narrar o que está acontecendo em tempo real.
  onFallbackToEproc?: () => void;
};

export class AutoJudicialCollector implements JudicialCollector {
  constructor(
    private readonly pje: JudicialCollector,
    private readonly eproc: JudicialCollector,
    private readonly events: AutoJudicialCollectorEvents = {},
  ) {}

  async collect(
    input: Parameters<JudicialCollector['collect']>[0],
  ): ReturnType<JudicialCollector['collect']> {
    try {
      return await this.pje.collect(input);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== JUDICIAL_PROCESS_NOT_FOUND
      ) {
        throw error;
      }
    }
    input.signal.throwIfAborted();
    this.events.onFallbackToEproc?.();
    return this.eproc.collect(input);
  }
}
