import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AppController } from './app.controller.js';
import { AppointmentSchedulingService } from './appointments/appointment-scheduling.service.js';
import { AppointmentsController } from './appointments/appointments.controller.js';
import { AppointmentsService } from './appointments/appointments.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { AuthenticationGuard, AuthorizationGuard } from './auth/guards.js';
import { PasswordService } from './auth/password.service.js';
import { TokenService } from './auth/token.service.js';
import { SalesController } from './commercial/sales.controller.js';
import { SalesService } from './commercial/sales.service.js';
import { CommercialSettingsController } from './commercial/settings.controller.js';
import { CommercialSettingsService } from './commercial/settings.service.js';
import { ComplianceController } from './compliance/compliance.controller.js';
import { ComplianceService } from './compliance/compliance.service.js';
import { loadApiEnvironment } from './config/env.js';
import { ConversationsController } from './conversations/conversations.controller.js';
import { ConversationsService } from './conversations/conversations.service.js';
import { DashboardController } from './dashboard/dashboard.controller.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { FollowUpsController } from './followups/followups.controller.js';
import { FollowUpsService } from './followups/followups.service.js';
import { LeadsController } from './leads/leads.controller.js';
import { LeadsService } from './leads/leads.service.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { OnboardingController } from './onboarding/onboarding.controller.js';
import { OnboardingService } from './onboarding/onboarding.service.js';
import { MockPaymentProvider } from './payments/mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payments/payment.tokens.js';
import { PaymentsController } from './payments/payments.controller.js';
import { PaymentsService } from './payments/payments.service.js';
import { ProcessesController } from './processes/processes.controller.js';
import { ProcessesService } from './processes/processes.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';
import { WhatsAppModule } from './whatsapp/whatsapp.module.js';

@Module({
  imports: [WhatsAppModule],
  controllers: [
    AppController,
    AppointmentsController,
    AuthController,
    CommercialSettingsController,
    SalesController,
    ComplianceController,
    ConversationsController,
    DashboardController,
    FollowUpsController,
    LeadsController,
    NotificationsController,
    OnboardingController,
    PaymentsController,
    ProcessesController,
    UsersController,
  ],
  providers: [
    AuthService,
    AppointmentSchedulingService,
    AppointmentsService,
    CommercialSettingsService,
    SalesService,
    ComplianceService,
    ConversationsService,
    DashboardService,
    FollowUpsService,
    LeadsService,
    NotificationsService,
    OnboardingService,
    PaymentsService,
    ProcessesService,
    PasswordService,
    TokenService,
    UsersService,
    {
      provide: PAYMENT_PROVIDER,
      useFactory: () => {
        const environment = loadApiEnvironment();
        return new MockPaymentProvider(
          environment.PUBLIC_APP_URL,
          environment.MOCK_PAYMENT_WEBHOOK_SECRET,
        );
      },
    },
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class AppModule {}
