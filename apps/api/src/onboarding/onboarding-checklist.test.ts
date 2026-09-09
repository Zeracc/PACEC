import { describe, expect, test } from 'bun:test';

import { onboardingChecklistState } from './onboarding-checklist.js';

const partner = (overrides: Record<string, unknown> = {}) => ({
  cpf: '52998224725',
  maritalStatus: 'Solteiro',
  profession: 'Contador',
  residentialAddress: 'Rua Um, 10',
  participationBasisPoints: 5_000,
  documents: [],
  ...overrides,
});

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  status: 'IN_PROGRESS',
  primaryActivity: 'Serviços contábeis',
  businessAddress: 'Rua Empresa, 20',
  businessCity: 'São Paulo',
  businessState: 'SP',
  capitalSocialInCents: 100_000,
  partners: [partner(), partner({ cpf: '11144477735' })],
  issues: [],
  ...overrides,
});

describe('onboarding checklist synchronization', () => {
  test('marks portal data as waiting for human review and approves it later', () => {
    const item = {
      code: 'estado_civil',
      status: 'REQUESTED' as const,
      notes: null,
      rejectionReason: null,
    };
    expect(onboardingChecklistState(item, snapshot())).toMatchObject({
      status: 'UNDER_REVIEW',
      notes: expect.stringContaining('aguardando conferência'),
    });
    expect(
      onboardingChecklistState(item, snapshot({ status: 'APPROVED' })),
    ).toMatchObject({ status: 'APPROVED' });
  });

  test('keeps participation pending until all partners total 100 percent', () => {
    const item = {
      code: 'participacao_socios',
      status: 'REQUESTED' as const,
    };
    expect(
      onboardingChecklistState(
        item,
        snapshot({ partners: [partner({ participationBasisPoints: 5_000 })] }),
      ),
    ).toMatchObject({ status: 'REQUESTED' });
    expect(onboardingChecklistState(item, snapshot())).toMatchObject({
      status: 'UNDER_REVIEW',
    });
  });

  test('tracks every partner document and reacts to replacement or rejection', () => {
    const item = {
      code: 'documento_pessoal',
      status: 'REQUESTED' as const,
    };
    const identity = (status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED') => ({
      type: 'IDENTITY' as const,
      status,
      isCurrent: true,
      rejectionReason: status === 'REJECTED' ? 'Documento cortado.' : undefined,
    });
    expect(
      onboardingChecklistState(
        item,
        snapshot({
          partners: [
            partner({ documents: [identity('PENDING_REVIEW')] }),
            partner({ cpf: '11144477735', documents: [] }),
          ],
        }),
      ),
    ).toMatchObject({
      status: 'REQUESTED',
      notes: expect.stringContaining('1 de 2'),
    });
    expect(
      onboardingChecklistState(
        item,
        snapshot({
          partners: [
            partner({ documents: [identity('PENDING_REVIEW')] }),
            partner({
              cpf: '11144477735',
              documents: [identity('PENDING_REVIEW')],
            }),
          ],
        }),
      ),
    ).toMatchObject({ status: 'UNDER_REVIEW' });
    expect(
      onboardingChecklistState(
        item,
        snapshot({
          partners: [
            partner({ documents: [identity('APPROVED')] }),
            partner({
              cpf: '11144477735',
              documents: [identity('REJECTED')],
            }),
          ],
        }),
      ),
    ).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Documento cortado.',
    });
    expect(
      onboardingChecklistState(
        item,
        snapshot({
          partners: [
            partner({ documents: [identity('APPROVED')] }),
            partner({
              cpf: '11144477735',
              documents: [identity('APPROVED')],
            }),
          ],
        }),
      ),
    ).toMatchObject({ status: 'APPROVED' });
  });

  test('shows an open data correction directly on the related item', () => {
    expect(
      onboardingChecklistState(
        { code: 'capital_social', status: 'UNDER_REVIEW' },
        snapshot({
          issues: [
            {
              status: 'OPEN',
              fieldKey: 'capitalSocialInCents',
              description: 'Confirme o valor do capital social.',
            },
          ],
        }),
      ),
    ).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Confirme o valor do capital social.',
    });
  });
});
