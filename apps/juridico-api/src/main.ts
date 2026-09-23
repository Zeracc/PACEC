import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  configureJudicialDatabase,
  JudicialStore,
} from '@pacec/judicial-store';
import { disconnectPrisma } from '@pacec/juridico-database';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

import { JudicialAppModule } from './app.module.js';
import { JudicialErrorFilter } from './error.filter.js';

configureJudicialDatabase();
const jwt = process.env.JURIDICO_JWT_SECRET;
if (!jwt || jwt.length < 32) throw new Error('JURIDICO_JWT_SECRET_REQUIRED');
process.env.JWT_SECRET = jwt;
const origin = process.env.JURIDICO_WEB_ORIGIN ?? 'http://localhost:3102';
if (process.env.NODE_ENV === 'production') {
  throw new Error(
    'JURIDICO_PILOT_ONLY: homologação e infraestrutura de produção pendentes.',
  );
}
const app = await NestFactory.create(JudicialAppModule, { rawBody: true });
app.useGlobalFilters(new JudicialErrorFilter());
app.use(helmet());
app.use(cookieParser());
app.enableCors({ origin, credentials: true });
// Every browser mutation must originate from the configured panel, including login.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    req.headers.origin !== origin &&
    !(
      (req.method === 'POST' &&
        /^\/webhooks\/juridico\/uazapi\/[^/]+\/[^/]+\/?$/.test(req.path)) ||
      (req.method === 'POST' && req.path === '/webhooks/juridico/meta')
    )
  ) {
    res.status(403).json({ message: 'Origem não autorizada.' });
    return;
  }
  next();
});
// Pilot single-instance limit; deliberately not a production distributed limiter.
const attempts = new Map<string, { count: number; until: number }>();
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path !== '/auth/login' || req.method !== 'POST') {
    next();
    return;
  }
  const now = Date.now();
  for (const [key, value] of attempts)
    if (value.until < now) attempts.delete(key);
  const key = req.ip ?? 'unknown';
  const entry = attempts.get(key) ?? { count: 0, until: now + 900_000 };
  entry.count++;
  attempts.set(key, entry);
  if (entry.count > 10) {
    res.status(429).json({ message: 'Aguarde antes de tentar novamente.' });
    return;
  }
  next();
});
const spec = SwaggerModule.createDocument(
  app,
  new DocumentBuilder()
    .setTitle('PACEC Jurídico')
    .setVersion('0.1')
    .addCookieAuth('access_token')
    .build(),
);
SwaggerModule.setup('docs', app, spec);
// Em container, escutar só em 127.0.0.1 torna a API inalcançável de fora dele.
// O padrão continua o loopback: quem publica assume explicitamente a exposição,
// e ela nunca acontece por esquecimento.
const host = process.env.JURIDICO_API_HOST?.trim() || '127.0.0.1';
if (!/^[0-9a-zA-Z.:_-]+$/.test(host))
  throw new Error('JURIDICO_API_HOST inválido.');
await app.listen(Number(process.env.JURIDICO_API_PORT ?? 3101), host);
async function shutdown() {
  await app.get(JudicialStore).close();
  await app.close();
  await disconnectPrisma();
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
