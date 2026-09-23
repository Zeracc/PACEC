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
import { JudicialMessagingStore, JudicialStore } from '@pacec/judicial-store';
import {
  loadJudicialWhatsAppEnvironment,
  resolveJudicialWhatsApp,
} from '@pacec/judicial-whatsapp';
import {
  type AuthenticatedUser,
  CurrentUser,
  Public,
} from '@pacec/juridico-auth';
import { createRepositories, getPrismaClient } from '@pacec/juridico-database';
import { z } from 'zod';

import {
  clientWithoutPhoneApiSchema,
  invalidClientDocumentMessage,
  withoutWhatsAppFields,
} from './judicial-client.js';
import { parseCasesCsv } from './judicial-import.js';

type UploadedCsv = { buffer: Buffer; mimetype: string; originalname: string };

function parse<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  body: unknown,
): T {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new BadRequestException(
      invalidClientDocumentMessage(result.error) ?? 'Dados inválidos.',
    );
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
    // Todo processo cadastrado por este endpoint já nasce com um contato
    // autorizado — cria o caso e aprova o acesso num único commit (ver
    // JudicialStore.createCaseWithGrant). Sem isso o processo ficava
    // "morto": cadastrado mas sem ninguém pra consultá-lo até um segundo
    // passo manual, o que não fazia sentido pro fluxo do escritório. A
    // importação em lote (POST cases/import) segue a mesma regra, mas
    // resolve o contato linha a linha antes de chegar aqui — ver
    // importCases() abaixo. identityVerified precisa vir explicitamente
    // true — quem está enviando (MANAGER/ADMIN/OWNER, ver writer()) é quem
    // responde pela verificação, o mesmo padrão de POST
    // /judicial/cases/:id/grants.
    contactId: z.string().uuid(),
    identityVerified: z.literal(true),
  })
  .strict();
// Cliente sem WhatsApp: o processo nasce com o vínculo por CPF ou RG, só
// para consulta (entrega 010).
const caseWithoutWhatsAppSchema = z
  .object({
    number: z.string().regex(/^\d{7}-\d{2}\.\d{4}\.8\.13\.\d{4}$/),
    title: z.string().trim().min(1).max(200),
    ...withoutWhatsAppFields,
  })
  .strict();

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

  @Post('deliveries/:id/retry')
  @ApiOperation({
    summary:
      'Devolve à fila uma mensagem bloqueada, com falha ou com envio incerto',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        confirmUncertain: {
          type: 'boolean',
          description:
            'Obrigatório para envio incerto: confirma que o reenvio pode duplicar a mensagem.',
        },
      },
    },
  })
  retryDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z.object({ confirmUncertain: z.boolean().optional() }).strict(),
      body ?? {},
    );
    return new JudicialMessagingStore(this.store).retryDelivery(
      user.organizationId,
      user.id,
      id,
      input,
    );
  }

  @Get('contacts')
  @ApiOperation({ summary: 'Lista contatos do escritório para vinculação' })
  contacts(@CurrentUser() user: AuthenticatedUser) {
    return this.store.listContacts(user.organizationId);
  }

  @Get('contacts/cases')
  @ApiOperation({
    summary: 'Lista, por contato, os processos que ele já pode acompanhar',
  })
  contactCases(@CurrentUser() user: AuthenticatedUser) {
    return this.store.listContactCases(user.organizationId);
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
      'Cadastra processo judicial TJMG de primeiro grau e já aprova o acesso do cliente: pelo contato com WhatsApp (contactId) ou, sem WhatsApp, por CPF ou RG só para consulta (client)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['number', 'title', 'identityVerified'],
      properties: {
        number: { type: 'string' },
        title: { type: 'string' },
        contactId: { type: 'string', format: 'uuid' },
        client: clientWithoutPhoneApiSchema,
        identityVerified: { type: 'boolean', enum: [true] },
        withoutWhatsAppAcknowledged: { type: 'boolean', enum: [true] },
      },
    },
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    writer(user);
    if (body && typeof body === 'object' && 'client' in body) {
      const input = parse(caseWithoutWhatsAppSchema, body);
      return this.store.createCaseWithClientDocument(
        user.organizationId,
        user.id,
        input.number,
        input.title,
        input.client,
      );
    }
    const input = parse(caseSchema, body);
    return this.store.createCaseWithGrant(
      user.organizationId,
      user.id,
      input.number,
      input.title,
      input.contactId,
    );
  }

  @Post('cases/import')
  @ApiOperation({
    summary:
      'Importa processos em lote via CSV (4 colunas: número CNJ, título, nome do cliente, WhatsApp do cliente). Cada linha já nasce com o acesso do cliente aprovado, mesma regra do cadastro avulso.',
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
  async importCases(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: UploadedCsv,
  ) {
    writer(user);
    if (!file) throw new BadRequestException('Envie um arquivo CSV.');
    const rows = parseCasesCsv(file.buffer.toString('utf8'));
    if (!rows.length) {
      throw new BadRequestException(
        'Nenhuma linha válida encontrada no arquivo (esperado: número CNJ, título, nome do cliente, WhatsApp do cliente por linha).',
      );
    }
    // Assim como no cadastro avulso: sem cliente vinculado o processo não
    // serve pra nada, então nome + telefone são resolvidos linha a linha
    // ANTES de tentar criar o processo (upsert do contato, igual ao
    // endpoint POST /judicial/contacts) — uma linha com cliente incompleto
    // ou telefone inválido falha isolada, sem derrubar as outras.
    const repositories = createRepositories(getPrismaClient());
    const resolved: { number: string; title: string; contactId: string }[] = [];
    const failed: { number: string; title: string; reason: string }[] = [];
    for (const row of rows) {
      if (!row.clientName || row.clientName.length < 2) {
        failed.push({
          number: row.number,
          title: row.title,
          reason: 'CLIENTE_INCOMPLETO',
        });
        continue;
      }
      if (!/^\+[1-9]\d{9,14}$/.test(row.clientPhone)) {
        failed.push({
          number: row.number,
          title: row.title,
          reason: 'TELEFONE_INVALIDO',
        });
        continue;
      }
      try {
        const contact = await repositories.contacts.upsert(
          { organizationId: user.organizationId },
          { name: row.clientName, phone: row.clientPhone },
        );
        resolved.push({
          number: row.number,
          title: row.title,
          contactId: contact.id,
        });
      } catch {
        failed.push({
          number: row.number,
          title: row.title,
          reason: 'ERRO_INESPERADO',
        });
      }
    }
    const result = await this.store.importCases(
      user.organizationId,
      user.id,
      resolved,
    );
    return { created: result.created, failed: [...failed, ...result.failed] };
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
      'Aprova contato cuja identidade e telefone foram verificados pelo escritório, ou cliente sem WhatsApp por CPF ou RG, só para consulta',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['identityVerified'],
      properties: {
        contactId: { type: 'string', format: 'uuid' },
        client: clientWithoutPhoneApiSchema,
        identityVerified: { type: 'boolean', enum: [true] },
        withoutWhatsAppAcknowledged: { type: 'boolean', enum: [true] },
      },
    },
  })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    writer(user);
    if (body && typeof body === 'object' && 'client' in body) {
      const input = parse(z.object(withoutWhatsAppFields).strict(), body);
      return this.store.approveClientDocument(
        user.organizationId,
        user.id,
        id,
        input.client,
      );
    }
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

  @Post('grants/:id/replace')
  @ApiOperation({
    summary:
      'Troca o número autorizado de um processo (ex.: cliente mudou de WhatsApp) ou cadastra o WhatsApp do cliente que não tinha: revoga o acesso atual e aprova o novo, com o mesmo CPF/RG, mesma exigência de verificação do cadastro inicial',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'phone', 'identityVerified'],
      properties: {
        name: { type: 'string' },
        phone: { type: 'string' },
        identityVerified: { type: 'boolean', enum: [true] },
      },
    },
  })
  async replaceGrant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z
        .object({
          name: z.string().trim().min(2).max(120),
          phone: z.string().regex(/^\+[1-9]\d{9,14}$/),
          identityVerified: z.literal(true),
        })
        .strict(),
      body,
    );
    const contact = await createRepositories(getPrismaClient()).contacts.upsert(
      { organizationId: user.organizationId },
      { name: input.name, phone: input.phone },
    );
    return this.store.replaceGrant(
      user.organizationId,
      user.id,
      id,
      contact.id,
    );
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
  @Post('queries/:id/retry')
  @ApiOperation({
    summary: 'Reprocessa uma consulta que falhou, sem criar outra solicitação',
  })
  retryQuery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    writer(user);
    return this.store.retryQuery(user.organizationId, user.id, id);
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

  @Post('cases/:id/lawyer')
  @ApiOperation({
    summary:
      'Vincula (ou remove, com userId=null) o advogado responsável pelo processo',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['userId'],
      properties: {
        userId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  assignLawyer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z.object({ userId: z.string().uuid().nullable() }).strict(),
      body,
    );
    return this.store.assignLawyer(
      user.organizationId,
      user.id,
      id,
      input.userId,
    );
  }

  @Get('cases/:id/alerts')
  @ApiOperation({ summary: 'Lista alertas de urgência do processo' })
  alerts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.store.listAlerts(user.organizationId, id);
  }

  @Post('cases/:id/alerts')
  @ApiOperation({
    summary:
      'Registra um alerta de urgência (prazo, pendência, retorno) — notifica o advogado responsável em Alertas e, se tiver telefone cadastrado, por WhatsApp',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['category', 'content'],
      properties: {
        category: {
          type: 'string',
          enum: ['PRAZO', 'PENDENCIA', 'RETORNO', 'OUTRO'],
        },
        content: { type: 'string' },
        dueAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  async createAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) caseId: string,
    @Body() body: unknown,
  ) {
    writer(user);
    const input = parse(
      z
        .object({
          category: z.enum(['PRAZO', 'PENDENCIA', 'RETORNO', 'OUTRO']),
          content: z.string().trim().min(1).max(1000),
          dueAt: z.string().datetime().optional(),
        })
        .strict(),
      body,
    );
    const alert = await this.store.createAlert(
      user.organizationId,
      user.id,
      caseId,
      input.category,
      input.content,
      input.dueAt ?? null,
    );
    // Melhor-esforço: um alerta já foi gravado mesmo se notificação/WhatsApp
    // falharem — o advogado ainda vê o alerta na tela do processo.
    await this.notifyAssignedLawyer(user.organizationId, caseId, input);
    return alert;
  }

  @Post('alerts/:id/resolve')
  @ApiOperation({ summary: 'Marca um alerta como resolvido' })
  resolveAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    writer(user);
    return this.store.resolveAlert(user.organizationId, user.id, id);
  }

  private async notifyAssignedLawyer(
    organizationId: string,
    caseId: string,
    input: { category: string; content: string },
  ) {
    try {
      const cases = await this.store.listCases(organizationId);
      const current = cases.find((c) => c.id === caseId);
      const lawyerId: string | null = current?.assigned_lawyer_id ?? null;
      if (!lawyerId) return;
      const title = `${categoryLabels[input.category] ?? input.category} · ${current!.title} (${current!.process_number})`;
      const prisma = getPrismaClient();
      await prisma.notification.create({
        data: {
          organizationId,
          userId: lawyerId,
          type: 'JUDICIAL_CASE_ALERT',
          entityType: 'JUDICIAL_CASE',
          entityId: caseId,
          title,
        },
      });
      const lawyer = await prisma.user.findUnique({ where: { id: lawyerId } });
      const environment = loadJudicialWhatsAppEnvironment();
      const instance = environment
        ? await this.store.findActiveWhatsAppInstanceForOrganization(
            organizationId,
          )
        : null;
      if (environment && instance && lawyer?.phone) {
        const whatsapp = resolveJudicialWhatsApp(environment, instance);
        await whatsapp.provider.sendText({
          organizationId,
          recipientPhone: lawyer.phone,
          text: `⚠️ ${title}\n\n${input.content}`,
          clientMessageId: `judicial-alert:${caseId}:${Date.now()}`,
        });
      }
    } catch (error) {
      // Notificação/WhatsApp são melhor-esforço — o alerta em si já foi
      // gravado (ver createAlert) e continua visível na tela do processo
      // mesmo se isto falhar.
      console.error(
        JSON.stringify({
          event: 'judicial.alert.notify_failed',
          caseId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
}
const categoryLabels: Record<string, string> = {
  PRAZO: 'Prazo processual',
  PENDENCIA: 'Pendência',
  RETORNO: 'Aguardando retorno',
  OUTRO: 'Alerta',
};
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
