import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  AuthController,
  AuthenticationGuard,
  AuthorizationGuard,
  AuthService,
  PasswordService,
  TokenService,
} from '@pacec/auth';
import {
  AppointmentSchedulingService,
  AppointmentsController,
  AppointmentsService,
  ConversationsController,
  ConversationsService,
  CrmSettingsController,
  CrmSettingsService,
  DashboardController,
  DashboardService,
  FollowUpsController,
  FollowUpsService,
  LeadsController,
  LeadsService,
  NotificationsController,
  NotificationsService,
  UsersController,
  UsersService,
} from '@pacec/crm';
import {
  configureJudicialDatabase,
  JudicialStore,
} from '@pacec/judicial-store';

import { JudicialController, StatusController } from './judicial.controller.js';
import { JudicialServicesController } from './judicial-services.controller.js';
import {
  JudicialMetaWhatsAppController,
  JudicialWhatsAppController,
} from './whatsapp.controller.js';
import { JudicialWhatsAppSettingsController } from './whatsapp-settings.controller.js';

// The generic CRM (leads, conversations, agenda, funnel, follow-ups, alerts,
// team and org settings) is shared with the accounting product via
// @pacec/crm, the same way authentication is shared via @pacec/auth — see
// docs/architecture/juridico.md. "Processos" and the service catalog stay
// product-specific: judicial case tracking here, business-process/service
// delivery in apps/api. Neither product imports the other's app internals.
@Module({
  controllers: [
    AuthController,
    AppointmentsController,
    ConversationsController,
    CrmSettingsController,
    DashboardController,
    FollowUpsController,
    LeadsController,
    NotificationsController,
    UsersController,
    JudicialController,
    JudicialServicesController,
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
    CrmSettingsService,
    DashboardService,
    FollowUpsService,
    LeadsService,
    NotificationsService,
    UsersService,
    {
      provide: JudicialStore,
      useFactory: () => new JudicialStore(configureJudicialDatabase()),
    },
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class JudicialAppModule {}
