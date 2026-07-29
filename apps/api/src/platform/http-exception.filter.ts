import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { logger } from '@pacec/logger';
import type { Response } from 'express';

import type { RequestWithContext } from './request.middleware.js';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestWithContext>();
    const response = context.getResponse<Response>();
    const isHttpException = exception instanceof HttpException;
    const status = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse = isHttpException
      ? exception.getResponse()
      : { message: 'Internal server error.' };
    const body =
      typeof exceptionResponse === 'string'
        ? { message: exceptionResponse }
        : exceptionResponse;

    if (status >= 500) {
      logger.error('http.request.failed', {
        requestId: request.requestId,
        method: request.method,
        path: request.path,
        status,
        errorCode:
          exception instanceof Error ? exception.name : 'UNKNOWN_ERROR',
        stack:
          process.env.NODE_ENV === 'production' || !(exception instanceof Error)
            ? undefined
            : exception.stack,
      });
    }
    response.status(status).json({
      statusCode: status,
      requestId: request.requestId,
      ...(status >= 500 ? { message: 'Internal server error.' } : body),
    });
  }
}
