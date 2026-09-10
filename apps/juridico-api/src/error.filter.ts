import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';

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
    if (
      ['QUERY_ALREADY_PENDING', 'IDEMPOTENCY_CONFLICT'].includes(code) ||
      (typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505')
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
