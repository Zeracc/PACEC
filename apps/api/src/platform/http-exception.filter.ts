import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { logger } from '@pacec/logger';
import type { Response } from 'express';

import {
  type RequestWithContext,
  safeRequestPath,
} from './request.middleware.js';

type ErrorDetails = {
  name: string;
  code?: string;
  category: 'database.unavailable' | 'database.error' | 'application.error';
  retryable: boolean;
  clientVersion?: string;
  message?: string;
  stack?: string;
  meta?: Record<string, unknown>;
};

const unavailableDatabaseCodes = new Set([
  'P1000',
  'P1001',
  'P1002',
  'P1003',
  'P1017',
  'P2024',
]);

export function describeError(exception: unknown): ErrorDetails {
  if (!isRecord(exception)) {
    return {
      name: 'UnknownError',
      category: 'application.error',
      retryable: false,
    };
  }

  const name =
    typeof exception.name === 'string' ? exception.name : 'UnknownError';
  const code =
    typeof exception.code === 'string' && /^P\d{4}$/.test(exception.code)
      ? exception.code
      : undefined;
  const databaseUnavailable = code ? unavailableDatabaseCodes.has(code) : false;

  return {
    name,
    code,
    category: databaseUnavailable
      ? 'database.unavailable'
      : code
        ? 'database.error'
        : 'application.error',
    retryable: databaseUnavailable,
    clientVersion:
      typeof exception.clientVersion === 'string'
        ? exception.clientVersion
        : undefined,
    message:
      typeof exception.message === 'string' ? exception.message : undefined,
    stack: typeof exception.stack === 'string' ? exception.stack : undefined,
    meta: safePrismaMeta(exception.meta),
  };
}

function safePrismaMeta(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  const allowedKeys = [
    'modelName',
    'target',
    'constraint',
    'field_name',
    'table',
    'column',
  ];
  const entries = allowedKeys
    .filter((key) => value[key] !== undefined)
    .map((key) => [key, value[key]]);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function publicErrorDetails(value: unknown) {
  if (!isRecord(value)) return {};
  const rawMessage = value.message;
  const message =
    typeof rawMessage === 'string'
      ? rawMessage
      : Array.isArray(rawMessage) &&
          rawMessage.every((item) => typeof item === 'string')
        ? rawMessage.join('; ')
        : undefined;
  return {
    errorCode: typeof value.code === 'string' ? value.code : undefined,
    errorField: typeof value.field === 'string' ? value.field : undefined,
    errorMessage: message,
  };
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestWithContext>();
    const response = context.getResponse<Response>();
    const isHttpException = exception instanceof HttpException;
    const details = describeError(exception);
    const status = isHttpException
      ? exception.getStatus()
      : details.category === 'database.unavailable'
        ? HttpStatus.SERVICE_UNAVAILABLE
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
        path: safeRequestPath(request.path),
        status,
        errorName: details.name,
        errorCode: details.code ?? details.name,
        errorCategory: details.category,
        retryable: details.retryable,
        prismaClientVersion: details.clientVersion,
        errorMeta: details.meta,
        errorMessage:
          process.env.NODE_ENV === 'production' ? undefined : details.message,
        stack:
          process.env.NODE_ENV === 'production' ? undefined : details.stack,
      });
    } else if (status >= 400) {
      logger.info('http.request.rejected', {
        requestId: request.requestId,
        method: request.method,
        path: safeRequestPath(request.path),
        status,
        ...publicErrorDetails(body),
      });
    }
    response.status(status).json({
      statusCode: status,
      requestId: request.requestId,
      ...(status >= 500
        ? {
            message:
              status === HttpStatus.SERVICE_UNAVAILABLE
                ? 'Service temporarily unavailable.'
                : 'Internal server error.',
          }
        : body),
    });
  }
}
