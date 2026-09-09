import type { ProcessChecklistItemStatus } from '@pacec/database';

type ChecklistItem = {
  code: string;
  status: ProcessChecklistItemStatus;
  notes?: string | null;
  rejectionReason?: string | null;
};

type ChecklistSnapshot = {
  status: string;
  primaryActivity?: string | null;
  businessAddress?: string | null;
  businessCity?: string | null;
  businessState?: string | null;
  capitalSocialInCents?: number | null;
  partners: Array<{
    cpf: string;
    maritalStatus: string;
    profession: string;
    residentialAddress: string;
    participationBasisPoints: number;
    documents: Array<{
      type: 'IDENTITY' | 'ADDRESS_PROOF';
      status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'REPLACED';
      isCurrent: boolean;
      rejectionReason?: string | null;
    }>;
  }>;
  issues: Array<{
    status: 'OPEN' | 'RESOLVED';
    partnerId?: string | null;
    documentId?: string | null;
    fieldKey?: string | null;
    description: string;
  }>;
};

export type ChecklistSynchronization = {
  status: ProcessChecklistItemStatus;
  notes: string | null;
  rejectionReason: string | null;
};

const dataFieldsByCode: Record<string, string[]> = {
  cpf: ['cpf'],
  estado_civil: ['maritalStatus'],
  estado_civil_profissao: ['maritalStatus', 'profession'],
  profissao: ['profession'],
  dados_socios: [
    'name',
    'cpf',
    'rg',
    'maritalStatus',
    'profession',
    'email',
    'phone',
    'residentialAddress',
  ],
  endereco_empresarial: ['businessAddress', 'businessCity', 'businessState'],
  atividade_cnae: ['primaryActivity'],
  capital_social: ['capitalSocialInCents'],
  capital_participacao: ['capitalSocialInCents', 'participationPercentage'],
  participacao_socios: ['participationPercentage'],
};

const documentTypeByCode = {
  documento_pessoal: 'IDENTITY',
  comprovante_endereco: 'ADDRESS_PROOF',
} as const;

function pendingStatus(item: ChecklistItem): ProcessChecklistItemStatus {
  return ['REQUESTED', 'REJECTED', 'RECEIVED', 'UNDER_REVIEW'].includes(
    item.status,
  )
    ? 'REQUESTED'
    : 'PENDING';
}

function openIssueForCode(snapshot: ChecklistSnapshot, code: string) {
  const fields = dataFieldsByCode[code] ?? [];
  return snapshot.issues.find(
    (issue) =>
      issue.status === 'OPEN' &&
      !issue.documentId &&
      (fields.includes(issue.fieldKey ?? '') ||
        (code === 'dados_socios' && Boolean(issue.partnerId))),
  );
}

function dataReady(snapshot: ChecklistSnapshot, code: string) {
  const partners = snapshot.partners;
  switch (code) {
    case 'cpf':
      return partners.length > 0 && partners.every((partner) => partner.cpf);
    case 'estado_civil':
      return (
        partners.length > 0 &&
        partners.every((partner) => partner.maritalStatus)
      );
    case 'estado_civil_profissao':
      return (
        partners.length > 0 &&
        partners.every((partner) => partner.maritalStatus && partner.profession)
      );
    case 'profissao':
      return (
        partners.length > 0 && partners.every((partner) => partner.profession)
      );
    case 'dados_socios':
      return partners.length > 0;
    case 'endereco_empresarial':
      return Boolean(
        snapshot.businessAddress &&
        snapshot.businessCity &&
        snapshot.businessState,
      );
    case 'atividade_cnae':
      return Boolean(snapshot.primaryActivity);
    case 'capital_social':
      return Boolean(
        snapshot.capitalSocialInCents && snapshot.capitalSocialInCents > 0,
      );
    case 'capital_participacao':
      return (
        Boolean(
          snapshot.capitalSocialInCents && snapshot.capitalSocialInCents > 0,
        ) &&
        partners.length > 0 &&
        partners.reduce(
          (total, partner) => total + partner.participationBasisPoints,
          0,
        ) === 10_000
      );
    case 'participacao_socios':
      return (
        partners.length > 0 &&
        partners.reduce(
          (total, partner) => total + partner.participationBasisPoints,
          0,
        ) === 10_000
      );
    default:
      return false;
  }
}

export function onboardingChecklistState(
  item: ChecklistItem,
  snapshot: ChecklistSnapshot,
): ChecklistSynchronization | null {
  if (item.status === 'NOT_APPLICABLE') return null;
  const documentType =
    documentTypeByCode[item.code as keyof typeof documentTypeByCode];
  if (documentType) {
    const expected = snapshot.partners.length;
    const documents = snapshot.partners.flatMap((partner) =>
      partner.documents.filter(
        (document) => document.isCurrent && document.type === documentType,
      ),
    );
    const rejected = documents.find(
      (document) => document.status === 'REJECTED',
    );
    const approved = documents.filter(
      (document) => document.status === 'APPROVED',
    ).length;
    const received = documents.length;
    const notes = expected
      ? `${received} de ${expected} documento(s) recebido(s); ${approved} aprovado(s).`
      : 'Nenhum sócio cadastrado.';
    if (rejected) {
      return {
        status: 'REJECTED',
        notes,
        rejectionReason:
          rejected.rejectionReason ?? 'Documento precisa ser corrigido.',
      };
    }
    if (expected > 0 && approved === expected) {
      return { status: 'APPROVED', notes, rejectionReason: null };
    }
    if (expected > 0 && received === expected) {
      return { status: 'UNDER_REVIEW', notes, rejectionReason: null };
    }
    return {
      status: pendingStatus(item),
      notes,
      rejectionReason: null,
    };
  }

  if (!dataFieldsByCode[item.code]) return null;
  const issue = openIssueForCode(snapshot, item.code);
  if (issue) {
    return {
      status: 'REJECTED',
      notes: 'Dado devolvido ao cliente para correção.',
      rejectionReason: issue.description,
    };
  }
  const ready = dataReady(snapshot, item.code);
  if (ready && ['APPROVED', 'COMPLETED'].includes(snapshot.status)) {
    return {
      status: 'APPROVED',
      notes: 'Dado conferido e aprovado no cadastro societário.',
      rejectionReason: null,
    };
  }
  if (ready) {
    return {
      status: 'UNDER_REVIEW',
      notes: 'Dado preenchido; aguardando conferência do colaborador.',
      rejectionReason: null,
    };
  }
  return {
    status: pendingStatus(item),
    notes: 'Dado ainda não preenchido por completo.',
    rejectionReason: null,
  };
}
