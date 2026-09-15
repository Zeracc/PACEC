import 'reflect-metadata';

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { hydrateEnvironmentFiles } from '@pacec/config/environment-files';
import { disconnectPrisma } from '@pacec/database';
import { verifyUazapiWebhookHmac } from '@pacec/whatsapp';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module.js';
import { loadApiEnvironment } from './config/env.js';
import { HttpExceptionFilter } from './platform/http-exception.filter.js';
import { originProtectionMiddleware } from './platform/origin.middleware.js';
import {
  MemoryRateLimitStore,
  type RateLimitStore,
  RedisRateLimitStore,
} from './platform/rate-limit.store.js';
import {
  httpsEnforcementMiddleware,
  loginAccountRateLimitMiddleware,
  rateLimitMiddleware,
  requestContextMiddleware,
} from './platform/request.middleware.js';
import { SecurityNotifier } from './platform/security-notifier.js';

async function bootstrap() {
  hydrateEnvironmentFiles([
    'DATABASE_URL',
    'JWT_SECRET',
    'ENCRYPTION_KEY',
    'META_APP_SECRET',
    'META_WEBHOOK_VERIFY_TOKEN',
    'UAZAPI_TOKEN',
    'UAZAPI_WEBHOOK_SECRET',
    'UAZAPI_WEBHOOK_HMAC_SECRET',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'PADDLEOCR_API_TOKEN',
    'DISCORD_ALERT_WEBHOOK_URL',
  ]);
  const environment = loadApiEnvironment();
  const securityNotifier = new SecurityNotifier(environment);
  const rateLimitStore: RateLimitStore = environment.REDIS_URL
    ? await new RedisRateLimitStore(environment.REDIS_URL).connect()
    : new MemoryRateLimitStore();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  if (environment.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(requestContextMiddleware);
  app.use(httpsEnforcementMiddleware(environment));
  app.use(helmet());
  app.enableCors({
    origin: environment.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.use(
    rateLimitMiddleware(environment, rateLimitStore, () => {
      void securityNotifier.alert('security.rate_limit_store_unavailable');
    }),
  );
  app.use((request: Request, _response: Response, next: NextFunction) => {
    delete request.headers['x-pacec-uazapi-hmac-valid'];
    next();
  });
  app.use(
    express.json({
      limit: environment.REQUEST_BODY_LIMIT,
      verify: (request, _response, buffer) => {
        if (request.url?.includes('/webhooks/whatsapp/meta')) {
          (request as Request & { rawBody?: Buffer }).rawBody =
            Buffer.from(buffer);
        }
        if (request.url?.includes('/webhooks/whatsapp/uazapi/')) {
          const signature = request.headers['x-uazapi-signature'];
          const valid = verifyUazapiWebhookHmac(
            buffer,
            Array.isArray(signature) ? signature[0] : signature,
            environment.UAZAPI_WEBHOOK_HMAC_SECRET ?? '',
          );
          request.headers['x-pacec-uazapi-hmac-valid'] = valid
            ? 'true'
            : 'false';
        }
      },
    }),
  );
  app.use(
    loginAccountRateLimitMiddleware(environment, rateLimitStore, () => {
      void securityNotifier.alert('security.login.account_rate_limited');
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(cookieParser());
  app.use(originProtectionMiddleware(environment));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  if (environment.ENABLE_API_DOCS) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('PACEC API')
      .setDescription('API de automação comercial para escritórios contábeis.')
      .setVersion('1.0.0')
      .build();
    const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, swaggerDocument, {
      jsonDocumentUrl: 'docs-json',
    });
  }

  await app.listen(environment.API_PORT);

  const shutdown = async () => {
    await rateLimitStore.close?.();
    await disconnectPrisma();
    await app.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

void bootstrap();
