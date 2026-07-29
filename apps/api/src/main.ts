import 'reflect-metadata';

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { disconnectPrisma } from '@pacec/database';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module.js';
import { loadApiEnvironment } from './config/env.js';
import { HttpExceptionFilter } from './platform/http-exception.filter.js';
import {
  httpsEnforcementMiddleware,
  rateLimitMiddleware,
  requestContextMiddleware,
} from './platform/request.middleware.js';

async function bootstrap() {
  const environment = loadApiEnvironment();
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
  app.use(rateLimitMiddleware(environment));
  app.use(express.json({ limit: environment.REQUEST_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('PACEC API')
    .setDescription('API de automação comercial para escritórios contábeis.')
    .setVersion('1.0.0')
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, swaggerDocument, {
    jsonDocumentUrl: 'docs-json',
  });

  await app.listen(environment.API_PORT);

  const shutdown = async () => {
    await disconnectPrisma();
    await app.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

void bootstrap();
