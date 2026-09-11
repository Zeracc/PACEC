import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { type AuthenticatedUser, CurrentUser, Public } from '@pacec/auth';
import { createRepositories, getPrismaClient } from '@pacec/database';
import { JudicialMessagingStore, JudicialStore } from '@pacec/judicial-store';
import { z } from 'zod';

import { parseCasesCsv } from './judicial-import.js';

type UploadedCsv = { buffer: Buffer; mimetype: string; originalname: string };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException('Dados inválidos.');
  return result.data;
}
function writer(user: AuthenticatedUser) {
  if (!['OWNER', 'ADMIN', 'MANAGER'].includes(user.role))
    throw new ForbiddenException();
}
const caseSchema = z
  .object({
    number: z.string().regex(/^\d{7}-\d{2}\.\d{4}\.8\.13\.\d{4}$/),
    title: z.string().trim().min(1).max(200),
    // Atalho "cadastrar processo jurídico" a partir de um lead do CRM já
    // existente: quando presentes, cria o caso e já aprova o acesso desse
    // contato num único commit (ver JudicialStore.createCaseWithGrant).
    // identityVerified precisa vir explicitamente true — mesma exigência
    // de POST /judicial/cases/:id/grants, não é dado como certo só porque
    // o contato veio de um lead comercial.
    contactId: z.string().uuid().optional(),
    identityVerified: z.literal(true).optional(),
  })
  .strict()
  .refine((v) => !v.contactId || v.identityVerified, {
    message: 'identityVerified é obrigatório junto de contactId.',
  });

@ApiTags('juridico')
@ApiCookieAuth('access_token')
@Controller('judicial')
export class JudicialController {
  constructor(private readonly store: JudicialStore) {}
  @Get('cases')
  @ApiOperation({ summary: 'Lista processos do escritório autenticado' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.store.listCases(user.organizationId);
  }

  @Get('deliveries')
  @ApiOperation({
    summary:
      'Lista aceitação, cancelamento e envios incertos do WhatsApp jurídico',
  })
  deliveries(@CurrentUser() user: AuthenticatedUser) {
    return new JudicialMessagingStore(this.store).listDeliveries(
      user.organizationId,
    );
  }

  @Get('contacts')
  @ApiOperation({ summary: 'Lista contatos do escritório para vinculação' })
  contacts(@CurrentUser() user: AuthenticatedUser) {
    return this.store.listContacts(user.organizationId);
  }

  @Post('contacts')
  @ApiOperation({
    summary: 'Cadastra contato; o cadastro não concede acesso a processos',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'phone'],
      properties: {
        name: { type: 'string' },
        phone: { type: 'string' },
        // Opcional — não usado pra nada ainda, mas guarda caminho pra
        // follow-up por e-mail no futuro sem precisar de mais um campo
        // depois.
        email: { type: 'string', format: 'email' },
      },
    },
  })
  contact(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    writer(user);
    const input = parse(
      z
        .object({
          name: z.string().trim().min(2).max(120),
          phone: z.string().regex(/^\+[1-9]\d{9,14}$/),
          email: z
            .string()
            .trim()
            .email()
            .max(200)
            .optional()
            .or(z.literal('')),
        })
        .strict(),
      body,
    );
    return createRepositories(getPrismaClient()).contacts.upsert(
      { organizationId: user.organizationId },
      { ...input, email: input.email || null },
    );
  }

  @Post('cases')
  @ApiOperation({
    summary:
      'Cadastra processo judicial TJMG de primeiro grau; opcionalmente já aprova o acesso de um contato (ex.: a partir de um lead do CRM)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['number', 'title'],
      properties: {
        number: { type: 'string' },
        title: { type: 'string' },
        contactId: { type: 'string', format: 'uuid' },
        identityVerified: { type: 'boolean', enum: [true] },
      },
    },
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    writer(user);
    const input = parse(caseSchema, body);
    if (input.contactId) {
      return this.store.createCaseWithGrant(
        user.organizationId,
        user.id,
        input.number,
        input.title,
        input.contactId,
      );
    }
    return this.store.createCase(
      user.organizationId,
      user.id,
      input.number,
      input.title,
    );
  }

  @Post('cases/import')
  @ApiOperation({
    summary:
      'Importa processos em lote via CSV (2 colunas: número CNJ, título). Não vincula contato — o processo fica pra autorizar acesso depois, um por um ou pela tela de Leads.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    }),
  )
  importCases(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: UploadedCsv,
  ) {
    writer(user);
    if (!file) throw new BadRequestException('Envie um arquivo CSV.');
    const rows = parseCasesCsv(file.buffer.toString('utf8'));
    if (!rows.length) {
      throw new BadRequestException(
        'Nenhuma linha válida encontrada no arquivo (esperado: número CNJ, título por linha).',
      );
    }
    return this.store.importCases(user.organizationId, user.id, rows);
  }
  @Get('cases/:id/grants')
  @ApiOperation({ summary: 'Lista autorizações do processo' })
  grants(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.store.listGrants(user.organizationId, id);
  }

  @Post('cases/:id/grants')
  @ApiOperation({
    summary:
      'Aprova contato cuja identidade e telefone foram verificados pelo escritório',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['contactId', 'identityVerified'],
      properties: {
        contactId: { type: 'string', format: 'uuid' },
        identityVerified: { type: 'boolean', enum: [true] },
      },
    },
  })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z
        .object({
          contactId: z.string().uuid(),
          identityVerified: z.literal(true),
        })
        .strict(),
      body,
    );
    return this.store.approve(
      user.organizationId,
      user.id,
      id,
      input.contactId,
    );
  }
  @Post('grants/:id/revoke')
  @ApiOperation({ summary: 'Revoga acesso e cancela consultas pendentes' })
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    writer(user);
    return this.store.revoke(user.organizationId, user.id, id);
  }
  @Post('queries')
  @ApiOperation({
    summary: 'Solicita consulta assíncrona para uma autorização vigente',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['grantId', 'requestKey'],
      properties: {
        grantId: { type: 'string', format: 'uuid' },
        requestKey: { type: 'string', format: 'uuid' },
      },
    },
  })
  request(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    writer(user);
    const input = parse(
      z
        .object({ grantId: z.string().uuid(), requestKey: z.string().uuid() })
        .strict(),
      body,
    );
    return this.store.request(
      user.organizationId,
      user.id,
      input.grantId,
      input.requestKey,
    );
  }
  @Get('cases/:id/queries')
  @ApiOperation({ summary: 'Lista execução e falhas das consultas' })
  queries(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.store.listQueries(user.organizationId, id);
  }
  @Get('cases/:id/latest')
  @ApiOperation({
    summary: 'Retorna última coleta completa para a equipe do escritório',
  })
  latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.store.latest(user.organizationId, id);
  }
}
@Controller()
export class StatusController {
  constructor(private readonly store: JudicialStore) {}
  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Verifica processo da API jurídica' })
  health() {
    return { status: 'ok', product: 'juridico' };
  }
  @Get('ready')
  @ApiOperation({ summary: 'Verifica banco jurídico autenticado' })
  async ready() {
    await this.store.pool.query('SELECT id FROM judicial.cases LIMIT 0');
    return { status: 'ok' };
  }
}
