import { expect, test } from 'bun:test';

import {
  authorizeCaseAccess,
  type CaseAccessGrant,
  compareSnapshots,
  type JudicialSnapshot,
} from './index.js';

const scope = {
  organizationId: 'office-a',
  contactId: 'contact-a',
  caseId: 'case-a',
};
const grant: CaseAccessGrant = {
  ...scope,
  id: 'grant-a',
  verifiedContactId: 'contact-a',
  approvedByUserId: 'staff-a',
  approvedAt: new Date('2026-01-01'),
  revokedAt: null,
};
const snapshot: JudicialSnapshot = {
  organizationId: scope.organizationId,
  caseId: scope.caseId,
  tribunal: 'TJMG_1G',
  processNumber: '0000000-00.2026.8.13.0000',
  collectedAt: '2026-01-01T00:00:00Z',
  complete: true,
  movements: [
    {
      occurredAt: '2026-01-01',
      description: 'Movimento de teste',
      documentReference: null,
    },
  ],
  documents: [
    { id: 'doc-a', title: 'Documento de teste', text: 'Texto original' },
  ],
};

test('only the approved scoped contact can consult; revocation is effective', () => {
  expect(() => authorizeCaseAccess(scope, grant)).not.toThrow();
  for (const candidate of [
    null,
    { ...grant, organizationId: 'office-b' },
    { ...grant, caseId: 'case-b' },
    { ...grant, contactId: 'contact-b' },
    { ...grant, verifiedContactId: 'unverified' },
    { ...grant, revokedAt: new Date() },
  ])
    expect(() => authorizeCaseAccess(scope, candidate)).toThrow(
      'JUDICIAL_ACCESS_DENIED',
    );
});

test('initial collection is a baseline and unchanged collections do not notify', () => {
  expect(compareSnapshots(snapshot, null)).toMatchObject({
    baseline: true,
    changed: false,
  });
  expect(
    compareSnapshots(
      { ...snapshot, collectedAt: '2026-01-02T00:00:00Z' },
      snapshot,
    ).changed,
  ).toBe(false);
});

test('duplicate movements retain multiplicity', () => {
  const current = {
    ...snapshot,
    movements: [...snapshot.movements, ...snapshot.movements],
  };
  expect(compareSnapshots(current, snapshot).addedMovements).toHaveLength(1);
  expect(compareSnapshots(snapshot, current).absentMovements).toHaveLength(1);
});

test('same-ID content changes are detected; whitespace does not produce noise', () => {
  const doc = snapshot.documents[0];
  expect(
    compareSnapshots(
      { ...snapshot, documents: [{ ...doc, text: 'Texto   original\n' }] },
      snapshot,
    ).changed,
  ).toBe(false);
  expect(
    compareSnapshots(
      { ...snapshot, documents: [{ ...doc, text: 'Texto alterado' }] },
      snapshot,
    ).changedDocuments,
  ).toHaveLength(1);
});

test('partial or cross-office collections cannot replace a baseline', () => {
  expect(() =>
    compareSnapshots({ ...snapshot, complete: false }, snapshot),
  ).toThrow();
  expect(() =>
    compareSnapshots({ ...snapshot, organizationId: 'office-b' }, snapshot),
  ).toThrow();
  expect(() =>
    compareSnapshots(
      {
        ...snapshot,
        documents: [...snapshot.documents, ...snapshot.documents],
      },
      snapshot,
    ),
  ).toThrow();
});

test('added and absent documents are distinguished', () => {
  expect(
    compareSnapshots({ ...snapshot, documents: [] }, snapshot)
      .absentDocumentIds,
  ).toEqual(['doc-a']);
  expect(
    compareSnapshots(snapshot, { ...snapshot, documents: [] }).addedDocuments,
  ).toHaveLength(1);
});
