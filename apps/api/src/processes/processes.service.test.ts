import type { Repositories } from '@pacec/database';
import { describe, expect, mock, test } from 'bun:test';

import {
  isProcessPaymentReleased,
  isValidProcessTransition,
  ProcessesService,
  statusAfterDocumentCollection,
} from './processes.service.js';

describe('business process transitions', () => {
  test('keeps processes locked without a paid sale', () => {
    expect(isProcessPaymentReleased({ sale: null })).toBe(false);
    expect(
      isProcessPaymentReleased({ sale: { paymentStatus: 'PENDING' } }),
    ).toBe(false);
    expect(
      isProcessPaymentReleased({ sale: { paymentStatus: 'REFUNDED' } }),
    ).toBe(false);
    expect(isProcessPaymentReleased({ sale: { paymentStatus: 'PAID' } })).toBe(
      true,
    );
  });

  test('allows the expected operational progression', () => {
    expect(isValidProcessTransition('DOCUMENTS_PENDING', 'IN_PROGRESS')).toBe(
      true,
    );
    expect(isValidProcessTransition('IN_PROGRESS', 'WAITING_GOVERNMENT')).toBe(
      true,
    );
    expect(isValidProcessTransition('WAITING_GOVERNMENT', 'COMPLETED')).toBe(
      true,
    );
  });

  test('keeps terminal states terminal', () => {
    expect(isValidProcessTransition('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(isValidProcessTransition('CANCELED', 'DOCUMENTS_PENDING')).toBe(
      false,
    );
  });

  test('uses opening-only status only for company opening services', () => {
    expect(statusAfterDocumentCollection('ABERTURA_DE_EMPRESA')).toBe(
      'READY_FOR_OPENING',
    );
    expect(statusAfterDocumentCollection('GENERAL')).toBe('IN_PROGRESS');
  });
});

describe('inbound document association', () => {
  test('associates media only to the single requested checklist item', async () => {
    const create = mock(async () => ({ id: 'document-id' }));
    const enqueue = mock(async () => ({ id: 'outbox-id' }));
    const updateItemStatus = mock(async () => ({ count: 1 }));
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [
          {
            id: 'item-id',
            processId: 'process-id',
            requirementId: 'requirement-id',
            name: 'Documento pessoal',
            ocrEnabled: true,
            acceptedMimeTypes: ['image/jpeg'],
          },
        ],
        updateItemStatus,
        update: mock(async () => ({ count: 1 })),
        findById: async () => ({
          responsibleId: null,
          lead: { conversations: [] },
        }),
        touch: mock(async () => ({ count: 1 })),
        recordHistory: mock(async () => ({ id: 'history-id' })),
      },
      leadDocuments: { create },
      organizations: {
        findById: async () => ({
          postClosingFollowUpsEnabled: true,
          postClosingFollowUpSettings: null,
        }),
      },
      outbox: { enqueue },
    } as unknown as Repositories;

    const document = await new ProcessesService().associateInboundMedia(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        messageMediaId: 'media-id',
        mimeType: 'image/jpeg',
      },
    );

    expect(document).toMatchObject({ id: 'document-id', associated: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(updateItemStatus).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      'item-id',
      'UNDER_REVIEW',
    );
  });

  test('leaves ambiguous media for human classification', async () => {
    const create = mock(async () => ({ id: 'document-id' }));
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [{ id: 'one' }, { id: 'two' }],
        findActiveForLead: async () => ({ id: 'process-id' }),
        findById: async () => ({
          id: 'process-id',
          sale: { paymentStatus: 'PAID' },
        }),
        recordHistory: mock(async () => ({ id: 'history-id' })),
      },
      leadDocuments: { create },
    } as unknown as Repositories;

    const document = await new ProcessesService().associateInboundMedia(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        messageMediaId: 'media-id',
        mimeType: 'image/jpeg',
      },
    );

    expect(document).toMatchObject({ id: 'document-id', associated: false });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      expect.objectContaining({ processId: 'process-id' }),
    );
  });

  test('does not attach ambiguous media to an unpaid legacy process', async () => {
    const create = mock(
      async (_scope: unknown, data: Record<string, unknown>) => ({
        id: 'document-id',
        ...data,
      }),
    );
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [],
        findActiveForLead: async () => ({ id: 'legacy-process-id' }),
        findById: async () => ({ id: 'legacy-process-id', sale: null }),
        recordHistory: mock(async () => ({ id: 'history-id' })),
      },
      leadDocuments: { create },
    } as unknown as Repositories;

    const document = await new ProcessesService().associateInboundMedia(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        messageMediaId: 'media-id',
        mimeType: 'image/jpeg',
      },
    );

    expect(document).toMatchObject({ associated: false });
    expect(create).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      expect.objectContaining({ processId: undefined }),
    );
    expect(repositories.businessProcesses.recordHistory).not.toHaveBeenCalled();
  });
});
