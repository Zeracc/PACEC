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
  configureJudicialDatabase,
  JudicialStore,
} from '@pacec/judicial-store';

import { JudicialController, StatusController } from './judicial.controller.js';
import { JudicialWhatsAppController } from './whatsapp.controller.js';

@Module({
  controllers: [
    AuthController,
    JudicialController,
    StatusController,
    JudicialWhatsAppController,
  ],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    {
      provide: JudicialStore,
      useFactory: () => new JudicialStore(configureJudicialDatabase()),
    },
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class JudicialAppModule {}
