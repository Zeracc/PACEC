import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  AppointmentSchedulingService,
  AppointmentsController,
  AppointmentsService,
  ContactsController,
  ContactsService,
  ConversationsController,
  ConversationsService,
  CrmSettingsController,
  CrmSettingsService,
  DashboardController,
  DashboardService,
  LeadsController,
  LeadsService,
  NotificationsController,
  NotificationsService,
  UsersController,
  UsersService,
} from '@pacec/crm';
import { DjenClient } from '@pacec/djen-collector';
import {
  configureJudicialDatabase,
  JudicialStore,
} from '@pacec/judicial-store';
import { JudicialCaseUpdateStore } from '@pacec/judicial-store/case-updates';
import { JudicialDjenStore } from '@pacec/judicial-store/djen';
import {
  AuthController,
  AuthenticationGuard,
  AuthorizationGuard,
  AuthService,
  PasswordService,
  TokenService,
} from '@pacec/juridico-auth';

import { JudicialController, StatusController } from './judicial.controller.js';
import { JudicialCaseIntimationsController } from './judicial-case-intimations.controller.js';
import { JudicialDjenController } from './judicial-djen.controller.js';
import { JudicialOfficesController } from './judicial-offices.controller.js';
import { JudicialServicesController } from './judicial-services.controller.js';
import {
  JudicialMetaWhatsAppController,
  JudicialWhatsAppController,
} from './whatsapp.controller.js';
import { JudicialWhatsAppSettingsController } from './whatsapp-settings.controller.js';

// The generic CRM (leads, conversations, agenda, funnel, alerts, team and org
// settings) is shared with the accounting product via @pacec/crm, the same way
// authentication is shared via @pacec/juridico-auth — see
// docs/architecture/juridico.md. "Processos" and the service catalog stay
// product-specific: judicial case tracking here, business-process/service
// delivery in apps/api. Neither product imports the other's app internals.
// Follow-ups stay out: the judicial worker never runs them (entrega 009).
@Module({
  controllers: [
    AuthController,
    AppointmentsController,
    ContactsController,
    ConversationsController,
    CrmSettingsController,
    DashboardController,
    LeadsController,
    NotificationsController,
    UsersController,
    JudicialController,
    JudicialDjenController,
    JudicialCaseIntimationsController,
    JudicialServicesController,
    JudicialOfficesController,
    StatusController,
    JudicialWhatsAppController,
    JudicialMetaWhatsAppController,
    JudicialWhatsAppSettingsController,
  ],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    AppointmentSchedulingService,
    AppointmentsService,
    ConversationsService,
    ContactsService,
    CrmSettingsService,
    DashboardService,
    LeadsService,
    NotificationsService,
    UsersService,
    {
      provide: JudicialStore,
      useFactory: () => new JudicialStore(configureJudicialDatabase()),
    },
    {
      provide: JudicialDjenStore,
      useFactory: (store: JudicialStore) => new JudicialDjenStore(store),
      inject: [JudicialStore],
    },
    {
      provide: JudicialCaseUpdateStore,
      useFactory: (store: JudicialStore) => new JudicialCaseUpdateStore(store),
      inject: [JudicialStore],
    },
    // Um cliente por processo: o limitador de taxa do DJEN (20 requisições por
    // janela) precisa ser compartilhado entre as requisições da API.
    { provide: DjenClient, useFactory: () => new DjenClient() },
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class JudicialAppModule {}
