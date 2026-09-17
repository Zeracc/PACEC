import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';

const conflictMessages = new Map<string, string>(
  Object.entries({
    QUERY_ALREADY_PENDING:
      'Já existe uma consulta em andamento para este processo. O resultado aparece em Consultas assim que o worker terminar.',
    IDEMPOTENCY_CONFLICT:
      'Esta solicitação já foi registrada com outra autorização.',
    QUERY_NOT_RETRYABLE:
      'Só é possível reprocessar uma consulta que falhou. Use Consultar para pedir uma nova.',
    DELIVERY_NOT_RETRYABLE:
      'Só é possível reenviar mensagem bloqueada, com falha ou com envio incerto.',
    DELIVERY_UNCERTAIN_NOT_CONFIRMED:
      'Envio incerto: confirme o reenvio, porque o cliente pode já ter recebido esta mensagem.',
    JUDICIAL_CLIENT_ALREADY_AUTHORIZED:
      'Este cliente já está autorizado neste processo com o mesmo documento.',
    DELIVERY_NOTICE_SUPERSEDED:
      'Já existe um aviso ativo para esta intimação; o anterior não pode ser reenviado.',
  }),
);

@Catch()
export class JudicialErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const code = error instanceof Error ? error.message : '';
    if (error instanceof HttpException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    if (code === 'JUDICIAL_ACCESS_DENIED') {
      response
        .status(403)
        .json({ message: 'Acesso ao processo não autorizado.' });
      return;
    }
    if (code === 'JUDICIAL_CASE_ALREADY_REGISTERED') {
      response.status(409).json({
        message:
          'Este processo já está cadastrado no escritório. Abra-o em Processos para autorizar o contato.',
      });
      return;
    }
    if (
      [
        'QUERY_NOT_FOUND',
        'DELIVERY_NOT_FOUND',
        'JUDICIAL_CASE_NOT_FOUND',
      ].includes(code)
    ) {
      response.status(404).json({ message: 'Registro não encontrado.' });
      return;
    }
    // Conflitos com instrução: aparecem em botões do painel (Consultar,
    // Tentar novamente, Reenviar), onde a pessoa precisa saber o próximo
    // passo — não em chamada de sistema.
    const conflict = conflictMessages.get(code);
    if (conflict) {
      response.status(409).json({ message: conflict });
      return;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    ) {
      response
        .status(409)
        .json({ message: 'Registro ou consulta já existente.' });
      return;
    }
    response
      .status(500)
      .json({ message: 'Não foi possível concluir a operação.' });
  }
}
