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
            code: 'documento_pessoal',
            name: 'Documento pessoal',
            ocrEnabled: true,
            acceptedMimeTypes: ['image/jpeg'],
          },
        ],
        updateItemStatus,
        update: mock(async () => ({ count: 1 })),
        findById: async () => ({
          responsibleId: null,
          checklist: [{ isRequired: true, status: 'UNDER_REVIEW' }],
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

    expect(document).toMatchObject({
      id: 'document-id',
      associated: true,
      collectionSubmissionComplete: true,
    });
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
        findRequestedItemForLead: async () => [
          { id: 'one', code: 'documento_pessoal', name: 'Documento pessoal' },
          {
            id: 'two',
            code: 'comprovante_endereco',
            name: 'Comprovante de endereço',
          },
        ],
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

  test('uses the media caption to select among requested documents', async () => {
    const create = mock(async () => ({ id: 'document-id' }));
    const updateItemStatus = mock(async () => ({ count: 1 }));
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [
          {
            id: 'personal-id',
            processId: 'process-id',
            requirementId: 'personal-requirement-id',
            code: 'documento_pessoal',
            name: 'Documento pessoal (RG ou CNH)',
            ocrEnabled: true,
            acceptedMimeTypes: ['application/pdf'],
          },
          {
            id: 'address-id',
            processId: 'process-id',
            requirementId: 'address-requirement-id',
            code: 'comprovante_endereco',
            name: 'Comprovante de endereço',
            ocrEnabled: true,
            acceptedMimeTypes: ['application/pdf'],
          },
        ],
        updateItemStatus,
        update: mock(async () => ({ count: 1 })),
        findById: async () => ({
          responsibleId: 'responsible-id',
          checklist: [
            { isRequired: true, status: 'UNDER_REVIEW' },
            { isRequired: true, status: 'REQUESTED' },
          ],
          lead: { conversations: [] },
        }),
        touch: mock(async () => ({ count: 1 })),
        recordHistory: mock(async () => ({ id: 'history-id' })),
      },
      leadDocuments: { create },
      organizations: { findById: async () => null },
      outbox: { enqueue: mock(async () => ({ id: 'outbox-id' })) },
    } as unknown as Repositories;

    const document = await new ProcessesService().associateInboundMedia(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        messageMediaId: 'media-id',
        mimeType: 'application/pdf',
        fileName: 'arquivo.pdf',
        caption: 'CNH',
      },
    );

    expect(document).toMatchObject({
      id: 'document-id',
      associated: true,
      collectionSubmissionComplete: false,
    });
    expect(create).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      expect.objectContaining({ checklistItemId: 'personal-id' }),
    );
    expect(updateItemStatus).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      'personal-id',
      'UNDER_REVIEW',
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

describe('inbound checklist text', () => {
  test('accepts several declared fields in one WhatsApp message', async () => {
    const updateItemStatus = mock(async () => ({ count: 1 }));
    const update = mock(async () => ({ count: 1 }));
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [
          {
            id: 'cpf-id',
            processId: 'process-id',
            code: 'cpf',
            name: 'CPF',
          },
          {
            id: 'civil-id',
            processId: 'process-id',
            code: 'estado_civil',
            name: 'Estado civil',
          },
          {
            id: 'profession-id',
            processId: 'process-id',
            code: 'profissao',
            name: 'Profissão',
          },
        ],
        updateItemStatus,
        recordHistory: mock(async () => ({ id: 'history-id' })),
        touch: mock(async () => ({ count: 1 })),
        findById: async () => ({
          id: 'process-id',
          leadId: 'lead-id',
          type: 'ABERTURA_DE_EMPRESA',
          responsibleId: 'responsible-id',
          checklist: [
            { isRequired: false, status: 'APPROVED' },
            { isRequired: true, status: 'APPROVED' },
            { isRequired: true, status: 'APPROVED' },
          ],
        }),
        update,
      },
      leads: {
        findById: async () => ({ pipelineStageId: 'old-stage-id' }),
        update: mock(async () => ({ id: 'lead-id' })),
        recordHistory: mock(async () => ({ id: 'lead-history-id' })),
      },
      pipelines: {
        findStageByName: async () => ({ id: 'opening-stage-id' }),
      },
    } as unknown as Repositories;

    const result = await new ProcessesService().associateInboundText(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        text: [
          'CPF: 123.456.789-00',
          'Estado civil: solteiro',
          'Profissão: contador',
        ].join('\n'),
      },
    );

    expect(result).toMatchObject({
      handled: true,
      accepted: 3,
      collectionCompleted: true,
      collectionSubmissionComplete: true,
    });
    expect(updateItemStatus).toHaveBeenCalledTimes(3);
    expect(updateItemStatus).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      'civil-id',
      'APPROVED',
      { notes: 'Informado pelo cliente via WhatsApp: solteiro' },
    );
    expect(update).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      'process-id',
      { status: 'READY_FOR_OPENING' },
    );
  });

  test('accepts a bare CPF when that field is requested', async () => {
    const updateItemStatus = mock(async () => ({ count: 1 }));
    const repositories = {
      businessProcesses: {
        findRequestedItemForLead: async () => [
          {
            id: 'cpf-id',
            processId: 'process-id',
            code: 'cpf',
            name: 'CPF',
          },
        ],
        updateItemStatus,
        recordHistory: mock(async () => ({ id: 'history-id' })),
        touch: mock(async () => ({ count: 1 })),
        findById: async () => ({
          id: 'process-id',
          leadId: 'lead-id',
          type: 'GENERAL',
          responsibleId: 'responsible-id',
          checklist: [{ isRequired: false, status: 'APPROVED' }],
        }),
        update: mock(async () => ({ count: 1 })),
      },
      leads: { findById: async () => null },
      pipelines: { findStageByName: async () => null },
    } as unknown as Repositories;

    const result = await new ProcessesService().associateInboundText(
      repositories,
      {
        organizationId: 'organization-id',
        leadId: 'lead-id',
        text: '123.456.789-00',
      },
    );

    expect(result.accepted).toBe(1);
    expect(updateItemStatus).toHaveBeenCalledWith(
      { organizationId: 'organization-id' },
      'cpf-id',
      'APPROVED',
      { notes: 'Informado pelo cliente via WhatsApp: 12345678900' },
    );
  });
});
