import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { getPrismaClient } from '@pacec/database';

import { Public } from './auth/decorators.js';
import { loadApiEnvironment } from './config/env.js';
import { checkSecurityDependencies } from './platform/dependency-readiness.js';

@ApiTags('system')
@Controller()
export class AppController {
  private readonly environment = loadApiEnvironment();

  @ApiOperation({ summary: 'Verifica a disponibilidade da API' })
  @ApiOkResponse({
    description: 'A API está disponível.',
    schema: { example: { status: 'ok', service: 'api' } },
  })
  @Public()
  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'api',
      timestamp: new Date().toISOString(),
    };
  }

  @ApiOperation({
    summary: 'Verifica se a API está pronta para receber tráfego',
  })
  @Public()
  @Get('ready')
  async ready() {
    try {
      const securityChecks = await Promise.race<Record<string, string>>([
        Promise.all([
          getPrismaClient().$queryRaw`SELECT 1`,
          checkSecurityDependencies(this.environment),
        ]).then(([, checks]) => checks),
        new Promise<Record<string, string>>((_, reject) =>
          setTimeout(() => reject(new Error('Database timeout.')), 2_000),
        ),
      ]);
      return {
        status: 'ready',
        service: 'api',
        checks: {
          database: 'up',
          configuration: 'valid',
          ...securityChecks,
        },
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        service: 'api',
        checks: { database: 'down', configuration: 'valid' },
      });
    }
  }
}
