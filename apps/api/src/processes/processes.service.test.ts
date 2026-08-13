import type { Repositories } from '@pacec/database';
import { describe, expect, mock, test } from 'bun:test';

import {
  isValidProcessTransition,
  ProcessesService,
  statusAfterDocumentCollection,
} from './processes.service.js';

describe('business process transitions', () => {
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
  });
});
