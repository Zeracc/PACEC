import { describe, expect, test } from 'bun:test';

import { describeError } from './http-exception.filter.js';

describe('HTTP exception diagnostics', () => {
  test('classifies Prisma connectivity failures as retryable', () => {
    const details = describeError({
      name: 'PrismaClientKnownRequestError',
      code: 'P1001',
      clientVersion: '7.9.1',
      message: 'Cannot reach database server.',
      meta: {
        modelName: 'User',
        databaseUrl: 'postgresql://secret',
      },
    });

    expect(details).toEqual({
      name: 'PrismaClientKnownRequestError',
      code: 'P1001',
      category: 'database.unavailable',
      retryable: true,
      clientVersion: '7.9.1',
      message: 'Cannot reach database server.',
      stack: undefined,
      meta: { modelName: 'User' },
    });
  });

  test('keeps unexpected application errors distinct from database failures', () => {
    const details = describeError(new TypeError('Unexpected value.'));

    expect(details.name).toBe('TypeError');
    expect(details.code).toBeUndefined();
    expect(details.category).toBe('application.error');
    expect(details.retryable).toBe(false);
  });
});
