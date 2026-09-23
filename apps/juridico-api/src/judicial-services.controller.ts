import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  JUDICIAL_SERVICE_DESCRIPTION_LIMIT,
  JUDICIAL_SERVICE_NAME_LIMIT,
} from '@pacec/judicial';
import { JudicialMessagingStore, JudicialStore } from '@pacec/judicial-store';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { CurrentUser } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/juridico-database';
import { BusinessCalendar } from '@pacec/scheduling';
import { z } from 'zod';

import { isSystemAdmin, requireSystemAdmin } from './system-admin.js';

// Name and description travel to WhatsApp as list rows, so they are limited
// to what Meta renders (packages/judicial/src/messaging.ts).
const serviceInput = z
  .object({
    name: z.string().trim().min(2).max(JUDICIAL_SERVICE_NAME_LIMIT),
    description: z
      .string()
      .trim()
      .max(JUDICIAL_SERVICE_DESCRIPTION_LIMIT)
      .optional()
      .or(z.literal('')),
    meetingDurationMinutes: z.number().int().min(15).max(240),
    meetingLeadTimeHours: z.number().int().min(0).max(168),
    isActive: z.boolean().default(true),
  })
  .strict();
const serviceUpdate = serviceInput.partial().strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException('Dados inválidos.');
  return result.data;
}

type CatalogService = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
};

@ApiTags('catálogo jurídico')
@ApiCookieAuth('access_token')
@Controller('judicial-services')
export class JudicialServicesController {
  constructor(private readonly store: JudicialStore) {}

  @Get('preview')
  @ApiOperation({
    summary:
      'Mostra o menu, os serviços e os horários como o cliente veria no WhatsApp agora, sem enviar nada',
  })
  @ApiResponse({ status: 200, description: 'Prévia do atendimento' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  preview(@CurrentUser() user: AuthenticatedUser) {
    requireSystemAdmin(user);
    return new JudicialMessagingStore(this.store).preview(user.organizationId);
  }

  @Get('access')
  @ApiOperation({
    summary: 'Informa se o usuário autenticado administra o catálogo',
  })
  @ApiResponse({ status: 200, description: 'Permissão do usuário atual' })
  access(@CurrentUser() user: AuthenticatedUser) {
    return { systemAdmin: isSystemAdmin(user) };
  }

  @Get()
  @ApiOperation({
    summary:
      'Lista os serviços oferecidos no WhatsApp e o estado do horário de atendimento',
  })
  @ApiResponse({ status: 200, description: 'Catálogo do escritório' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  async list(@CurrentUser() user: AuthenticatedUser) {
    requireSystemAdmin(user);
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: user.organizationId };
    const [services, organization] = await Promise.all([
      repositories.services.list(scope),
      repositories.organizations.findById(user.organizationId),
    ]);
    return {
      // Without business hours there is no slot to offer, so the panel warns
      // instead of letting the client reach an empty agenda.
      businessHoursConfigured: new BusinessCalendar(
        organization?.timezone ?? 'America/Sao_Paulo',
        organization?.businessHours,
      ).isConfigured(),
      services: services.map((service): CatalogService => ({
        id: service.id,
        name: service.name,
        description: service.description,
        isActive: service.isActive,
        meetingDurationMinutes: service.meetingDurationMinutes,
        meetingLeadTimeHours: service.meetingLeadTimeHours,
      })),
    };
  }

  @Post()
  @ApiOperation({ summary: 'Cadastra um serviço que leva a agendamento' })
  @ApiResponse({ status: 201, description: 'Serviço cadastrado' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    requireSystemAdmin(user);
    const input = parse(serviceInput, body);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const service = await repositories.services.create(scope, {
        name: input.name,
        description: input.description || undefined,
        // Every catalogue entry ends in a meeting; the accounting flows
        // (abertura de empresa, checklists) do not exist in this product.
        processType: 'GENERAL',
        requiresMeeting: true,
        meetingDurationMinutes: input.meetingDurationMinutes,
        meetingLeadTimeHours: input.meetingLeadTimeHours,
        isActive: input.isActive,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Service',
        entityId: service.id,
        action: 'JUDICIAL_SERVICE_CREATED',
        after: { name: service.name, isActive: service.isActive },
      });
      return service;
    });
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Altera ou ativa/desativa um serviço do catálogo' })
  @ApiResponse({ status: 200, description: 'Serviço alterado' })
  @ApiResponse({ status: 403, description: 'Usuário não administra o sistema' })
  @ApiResponse({ status: 404, description: 'Serviço não encontrado' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    requireSystemAdmin(user);
    const input = parse(serviceUpdate, body);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const existing = await repositories.services.findById(scope, id);
      if (!existing) throw new NotFoundException('Serviço não encontrado.');
      await repositories.services.update(scope, id, {
        name: input.name,
        description:
          input.description === undefined
            ? undefined
            : input.description || null,
        meetingDurationMinutes: input.meetingDurationMinutes,
        meetingLeadTimeHours: input.meetingLeadTimeHours,
        isActive: input.isActive,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Service',
        entityId: id,
        action: 'JUDICIAL_SERVICE_UPDATED',
        before: { name: existing.name, isActive: existing.isActive },
        after: {
          name: input.name ?? existing.name,
          isActive: input.isActive ?? existing.isActive,
        },
      });
      return repositories.services.findById(scope, id);
    });
  }
}
