import { createHash } from 'node:crypto';

export type JudicialScope = {
  organizationId: string;
  contactId: string;
  caseId: string;
};

export type CaseAccessGrant = JudicialScope & {
  id: string;
  verifiedContactId: string;
  approvedByUserId: string;
  approvedAt: Date;
  revokedAt: Date | null;
};

export type JudicialQueryRequest = JudicialScope & {
  id: string;
  inboundMessageId: string;
  conversationId: string;
  grantId: string;
};

export type JudicialMovement = {
  occurredAt: string;
  description: string;
  documentReference: string | null;
};

export type JudicialDocument = {
  id: string;
  title: string;
  text: string;
};

// Sistema onde o processo tramita de verdade. As duas comarcas MG usam o
// mesmo padrão de número CNJ independentemente do sistema — não dá pra
// distinguir PJe de eproc só olhando o número (o TJMG migra comarcas pro
// eproc gradualmente, e processos abertos antes da migração continuam no
// PJe indefinidamente). Ver apps/juridico-worker/src/auto-collector.ts.
export type JudicialTribunal = 'TJMG_1G' | 'TJMG_1G_EPROC';

// Nível do processo (judicial.cases.tribunal), não do snapshot: 'TJMG_AUTO'
// significa "não sabemos ainda qual sistema" — o worker tenta descobrir e
// grava o resultado concreto de volta no caso na primeira consulta bem
// sucedida. Um snapshot já coletado nunca é 'TJMG_AUTO': ele sempre reflete
// o sistema que respondeu de verdade.
export type JudicialCaseTribunal = JudicialTribunal | 'TJMG_AUTO';

export type JudicialSnapshot = {
  caseId: string;
  organizationId: string;
  tribunal: JudicialTribunal;
  processNumber: string;
  collectedAt: string;
  complete: boolean;
  movements: JudicialMovement[];
  documents: JudicialDocument[];
};

export interface JudicialCollector {
  collect(input: {
    processNumber: string;
    signal: AbortSignal;
  }): Promise<Omit<JudicialSnapshot, 'caseId' | 'organizationId'>>;
}

// Código estável que um collector lança quando o tribunal responde
// positivamente "esse processo não existe aqui" — nunca para falha técnica
// (timeout, layout mudou, captcha não resolveu). É o único sinal que
// autoriza tentar outro sistema; qualquer outro erro deve propagar como
// falha de verdade, não como "deve ser o outro tribunal".
export const JUDICIAL_PROCESS_NOT_FOUND = 'JUDICIAL_PROCESS_NOT_FOUND';

// Grants must be loaded from trusted persistence using the authenticated scope.
// A supplied CPF, CNJ number or a newly observed WhatsApp number is not a grant.
export function authorizeCaseAccess(
  scope: JudicialScope,
  grant: CaseAccessGrant | null,
): void {
  if (
    !grant ||
    grant.organizationId !== scope.organizationId ||
    grant.contactId !== scope.contactId ||
    grant.caseId !== scope.caseId ||
    grant.verifiedContactId !== scope.contactId ||
    !grant.approvedByUserId ||
    !Number.isFinite(grant.approvedAt.getTime()) ||
    grant.revokedAt !== null
  ) {
    throw new Error('JUDICIAL_ACCESS_DENIED');
  }
}

const normalize = (text: string) =>
  text.normalize('NFC').replace(/\s+/g, ' ').trim();

export const documentContentHash = (text: string) =>
  createHash('sha256').update(normalize(text)).digest('hex');

const movementKey = (movement: JudicialMovement) =>
  JSON.stringify([
    normalize(movement.occurredAt),
    normalize(movement.description),
    normalize(movement.documentReference ?? ''),
  ]);

function difference(
  current: JudicialMovement[],
  previous: JudicialMovement[],
): JudicialMovement[] {
  const counts = new Map<string, number>();
  for (const movement of previous) {
    const key = movementKey(movement);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return current.filter((movement) => {
    const key = movementKey(movement);
    const count = counts.get(key) ?? 0;
    if (count === 0) return true;
    counts.set(key, count - 1);
    return false;
  });
}

function validateSnapshot(snapshot: JudicialSnapshot): void {
  if (!snapshot.complete) throw new Error('JUDICIAL_SNAPSHOT_INCOMPLETE');
  const ids = snapshot.documents.map((document) => document.id);
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new Error('JUDICIAL_DOCUMENT_IDS_INVALID');
  }
}

export function compareSnapshots(
  current: JudicialSnapshot,
  previous: JudicialSnapshot | null,
) {
  validateSnapshot(current);
  if (previous) {
    validateSnapshot(previous);
    if (
      current.organizationId !== previous.organizationId ||
      current.caseId !== previous.caseId ||
      current.tribunal !== previous.tribunal ||
      current.processNumber !== previous.processNumber
    ) {
      throw new Error('JUDICIAL_SNAPSHOT_SCOPE_MISMATCH');
    }
  }
  const oldDocuments = new Map(
    previous?.documents.map((document) => [document.id, document]) ?? [],
  );
  const currentIds = new Set(current.documents.map((document) => document.id));
  const addedMovements = previous
    ? difference(current.movements, previous.movements)
    : [];
  // Without stable movement IDs a correction is an absent + added observation,
  // never an inferred legal deletion or reversal.
  const absentMovements = previous
    ? difference(previous.movements, current.movements)
    : [];
  const addedDocuments = previous
    ? current.documents.filter((document) => !oldDocuments.has(document.id))
    : [];
  const changedDocuments = previous
    ? current.documents.filter((document) => {
        const old = oldDocuments.get(document.id);
        return (
          old &&
          documentContentHash(old.text) !== documentContentHash(document.text)
        );
      })
    : [];
  const absentDocumentIds = previous
    ? previous.documents
        .filter((document) => !currentIds.has(document.id))
        .map((document) => document.id)
    : [];
  return {
    baseline: previous === null,
    changed: [
      addedMovements,
      absentMovements,
      addedDocuments,
      changedDocuments,
      absentDocumentIds,
    ].some((items) => items.length > 0),
    addedMovements,
    absentMovements,
    addedDocuments,
    changedDocuments,
    absentDocumentIds,
  };
}

export * from './case-update.js';
export * from './client-document.js';
export * from './document-ocr.js';
export * from './messaging.js';
