import type {
  CompanyOnboardingStatus,
  OnboardingDocumentStatus,
  OnboardingDocumentType,
  PrismaClient,
} from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';

type DatabaseClient = PrismaClient | Prisma.TransactionClient;
type Scope = { organizationId: string };

const detailsInclude = {
  lead: {
    include: {
      contact: true,
      conversations: {
        include: { whatsappInstance: true },
        orderBy: { lastMessageAt: 'desc' as const },
      },
    },
  },
  process: { include: { service: true, responsible: true, checklist: true } },
  sale: true,
  partners: {
    include: {
      documents: {
        where: { isCurrent: true },
        include: { leadDocument: true },
        orderBy: { createdAt: 'desc' as const },
      },
      issues: { where: { status: 'OPEN' as const } },
    },
    orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  documents: {
    where: { isCurrent: true },
    include: { leadDocument: true },
    orderBy: { createdAt: 'desc' as const },
  },
  issues: { orderBy: { createdAt: 'desc' as const } },
  history: {
    include: { user: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' as const },
  },
} satisfies Prisma.CompanyOnboardingInclude;

export class CompanyOnboardingRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: Scope,
    data: {
      processId: string;
      saleId: string;
      leadId: string;
      publicTokenHash: string;
      publicTokenExpiresAt: Date;
    },
  ) {
    return this.client.companyOnboarding.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findByProcess(scope: Scope, processId: string) {
    return this.client.companyOnboarding.findFirst({
      where: { organizationId: scope.organizationId, processId },
    });
  }

  findIncompleteByLead(scope: Scope, leadId: string) {
    return this.client.companyOnboarding.findFirst({
      where: {
        organizationId: scope.organizationId,
        leadId,
        status: { in: ['PENDING', 'IN_PROGRESS', 'CHANGES_REQUESTED'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findByTokenHash(publicTokenHash: string) {
    return this.client.companyOnboarding.findUnique({
      where: { publicTokenHash },
      include: detailsInclude,
    });
  }

  findById(scope: Scope, id: string) {
    return this.client.companyOnboarding.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: detailsInclude,
    });
  }

  list(scope: Scope, status?: CompanyOnboardingStatus) {
    return this.client.companyOnboarding.findMany({
      where: { organizationId: scope.organizationId, status },
      include: {
        lead: { include: { contact: true } },
        process: { include: { service: true, responsible: true } },
        _count: {
          select: {
            partners: true,
            issues: { where: { status: 'OPEN' } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
  }

  update(
    scope: Scope,
    id: string,
    data: {
      status?: CompanyOnboardingStatus;
      publicTokenHash?: string;
      publicTokenExpiresAt?: Date;
      desiredCompanyName?: string | null;
      primaryActivity?: string | null;
      secondaryActivities?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
      businessAddress?: string | null;
      businessCity?: string | null;
      businessState?: string | null;
      capitalSocialInCents?: number | null;
      observations?: string | null;
      truthAcceptedAt?: Date | null;
      submittedAt?: Date | null;
      approvedAt?: Date | null;
      completedAt?: Date | null;
    },
  ) {
    return this.client.companyOnboarding.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { ...data, lastActivityAt: new Date() },
    });
  }

  createPartner(
    scope: Scope,
    onboardingId: string,
    data: {
      name: string;
      cpf: string;
      rg: string;
      maritalStatus: string;
      profession: string;
      email: string;
      phone: string;
      residentialAddress: string;
      participationBasisPoints: number;
      position: number;
    },
  ) {
    return this.client.onboardingPartner.create({
      data: { organizationId: scope.organizationId, onboardingId, ...data },
    });
  }

  updatePartner(
    scope: Scope,
    onboardingId: string,
    id: string,
    data: Partial<{
      name: string;
      cpf: string;
      rg: string;
      maritalStatus: string;
      profession: string;
      email: string;
      phone: string;
      residentialAddress: string;
      participationBasisPoints: number;
      position: number;
    }>,
  ) {
    return this.client.onboardingPartner.updateMany({
      where: { id, onboardingId, organizationId: scope.organizationId },
      data,
    });
  }

  deletePartner(scope: Scope, onboardingId: string, id: string) {
    return this.client.onboardingPartner.deleteMany({
      where: { id, onboardingId, organizationId: scope.organizationId },
    });
  }

  findPartner(scope: Scope, onboardingId: string, id: string) {
    return this.client.onboardingPartner.findFirst({
      where: { id, onboardingId, organizationId: scope.organizationId },
    });
  }

  findCurrentDocument(
    scope: Scope,
    partnerId: string,
    type: OnboardingDocumentType,
  ) {
    return this.client.onboardingDocument.findFirst({
      where: {
        organizationId: scope.organizationId,
        partnerId,
        type,
        isCurrent: true,
      },
      include: { messageMedia: true, leadDocument: true },
    });
  }

  replaceCurrentDocument(
    scope: Scope,
    partnerId: string,
    type: OnboardingDocumentType,
  ) {
    return this.client.onboardingDocument.updateMany({
      where: {
        organizationId: scope.organizationId,
        partnerId,
        type,
        isCurrent: true,
      },
      data: { isCurrent: false, status: 'REPLACED', replacedAt: new Date() },
    });
  }

  createDocument(
    scope: Scope,
    data: {
      onboardingId: string;
      partnerId: string;
      messageMediaId: string;
      leadDocumentId: string;
      type: OnboardingDocumentType;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      sha256: string;
    },
  ) {
    return this.client.onboardingDocument.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  updateDocument(
    scope: Scope,
    onboardingId: string,
    id: string,
    data: {
      status: OnboardingDocumentStatus;
      rejectionReason?: string | null;
      reviewedAt?: Date | null;
    },
  ) {
    return this.client.onboardingDocument.updateMany({
      where: { id, onboardingId, organizationId: scope.organizationId },
      data,
    });
  }

  createIssue(
    scope: Scope,
    onboardingId: string,
    data: {
      partnerId?: string;
      documentId?: string;
      fieldKey?: string;
      description: string;
      requestedByUserId?: string;
    },
  ) {
    return this.client.onboardingIssue.create({
      data: { organizationId: scope.organizationId, onboardingId, ...data },
    });
  }

  resolveIssues(
    scope: Scope,
    onboardingId: string,
    filter: {
      partnerId?: string | null;
      documentId?: string | null;
      fieldKeys?: string[];
    },
  ) {
    return this.client.onboardingIssue.updateMany({
      where: {
        organizationId: scope.organizationId,
        onboardingId,
        status: 'OPEN',
        partnerId: filter.partnerId,
        documentId: filter.documentId,
        fieldKey: filter.fieldKeys ? { in: filter.fieldKeys } : undefined,
      },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
  }

  recordHistory(
    scope: Scope,
    onboardingId: string,
    data: {
      actorType: 'SYSTEM' | 'PUBLIC_TOKEN' | 'USER';
      action: string;
      userId?: string;
      metadata?: Prisma.InputJsonValue;
    },
  ) {
    return this.client.onboardingHistory.create({
      data: { organizationId: scope.organizationId, onboardingId, ...data },
    });
  }
}
