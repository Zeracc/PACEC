export type User = {
  id: string;
  organizationId: string;
  organizationName?: string;
  name: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';
  // WhatsApp pessoal, opcional — usado só pra alertas internos de processo
  // jurídico (advogado responsável vinculado a um caso).
  phone?: string | null;
};

export type Contact = {
  id: string;
  name: string | null;
  phone: string;
  email?: string | null;
  optedOutAt?: string | null;
  whatsappConsents?: Array<{
    id: string;
    action: 'GRANTED' | 'REVOKED';
    source: string;
    categories: Array<'SERVICE' | 'UTILITY' | 'MARKETING'>;
    evidence?: string | null;
    occurredAt: string;
    recordedByUser?: { id: string; name: string } | null;
  }>;
};

export type Message = {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  type: string;
  status: string;
  content: string | null;
  createdAt: string;
  failureCode?: string | null;
  createdByUser?: { id: string; name: string } | null;
  media?: Array<{
    id: string;
    url?: string | null;
    mimeType: string;
    fileName?: string | null;
    status?: string;
  }>;
};

export type Conversation = {
  id: string;
  contact: Contact;
  status: string;
  automationState: string;
  unreadCount: number;
  lastMessageAt: string | null;
  assignedUser?: { id: string; name: string } | null;
  assignedUserId?: string | null;
  lead?: Lead | null;
  messages?: Message[];
  messagePagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  internalNotes?: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { name: string };
  }>;
};

export type PaginatedConversations = {
  items: Conversation[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export type Lead = {
  id: string;
  contact: Contact;
  service?: {
    id: string;
    name: string;
    prices?: ServicePrice[];
    documentRequirements?: ServiceDocumentRequirement[];
  } | null;
  pipelineStage: {
    id: string;
    name: string;
    pipelineId?: string;
    position?: number;
  };
  pipelineStageId: string;
  owner?: { id: string; name: string } | null;
  ownerId?: string | null;
  status: string;
  source?: string | null;
  automationActive: boolean;
  nextActionAt?: string | null;
  lostReason?: string | null;
  createdAt: string;
  updatedAt: string;
  qualification?: { answers?: Record<string, unknown> } | null;
  alerts?: Array<{
    id: string;
    category: string;
    severity: string;
    content: string;
    source: string;
    resolvedAt?: string | null;
    createdAt: string;
  }>;
  history?: Array<{
    id: string;
    action: string;
    createdAt: string;
    before?: unknown;
    after?: unknown;
  }>;
  conversations?: Conversation[];
  followUps?: FollowUp[];
  appointments?: Array<{
    id: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
    status: 'SCHEDULED' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';
    meetingUrl?: string | null;
    meetingLocation?: string | null;
    assignedUser?: { id: string; name: string; email: string } | null;
  }>;
  internalNotes?: Array<{
    id: string;
    content: string;
    createdAt: string;
  }>;
  proposals?: Proposal[];
  sales?: Sale[];
  documents?: LeadDocument[];
  businessProcesses?: BusinessProcess[];
};

export type ServicePrice = {
  id: string;
  amountInCents: number;
  setupFeeInCents: number;
  billingCycle: 'ONE_TIME' | 'MONTHLY';
  version: number;
};

export type ServiceDocumentRequirement = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isRequired: boolean;
  ocrEnabled: boolean;
  acceptedMimeTypes?: string[] | null;
  position: number;
};

export type Proposal = {
  id: string;
  status:
    | 'DRAFT'
    | 'SENT'
    | 'ACCEPTED'
    | 'AWAITING_PAYMENT'
    | 'PAID'
    | 'REJECTED'
    | 'EXPIRED'
    | 'CANCELED';
  amountInCents: number;
  setupFeeInCents: number;
  discountInCents: number;
  firstChargeAmountInCents: number;
  billingCycle: 'ONE_TIME' | 'MONTHLY';
  notes?: string | null;
  scope?: string | null;
  estimatedCompletionDays?: number | null;
  validUntil?: string | null;
  sentAt?: string | null;
  acceptedAt?: string | null;
  createdAt: string;
  sale?: Sale | null;
  payments?: Payment[];
  events?: Array<{
    id: string;
    action: string;
    data?: Record<string, unknown> | null;
    createdAt: string;
    user?: { id: string; name: string } | null;
  }>;
};

export type Payment = {
  id: string;
  provider: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELED' | 'FAILED' | 'REFUNDED';
  amountInCents: number;
  dueAt: string;
  checkoutUrl?: string | null;
  externalReference: string;
  confirmedAt?: string | null;
};

export type Sale = {
  id: string;
  status: 'CONFIRMED' | 'CANCELED' | 'REFUNDED';
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  firstChargeAmountInCents: number;
  recurringAmountInCents: number;
  setupFeeInCents: number;
  billingCycle: 'ONE_TIME' | 'MONTHLY';
  soldAt: string;
  paidAt?: string | null;
  payments?: Payment[];
};

export type LeadDocument = {
  id: string;
  documentType: string;
  personName?: string | null;
  status: 'RECEIVED' | 'VALIDATED' | 'REJECTED';
  ocrStatus:
    'NOT_REQUESTED' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  confidence?: number | null;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: { id: string; name: string } | null;
  extractedData?: Record<string, unknown> | null;
  extractedText?: string | null;
  processId?: string | null;
  checklistItemId?: string | null;
  createdAt: string;
  messageMedia?: {
    id: string;
    fileName?: string | null;
    mimeType: string;
    status: string;
  } | null;
  requirement?: ServiceDocumentRequirement | null;
};

export type BusinessProcess = {
  id: string;
  leadId: string;
  saleId?: string | null;
  type: string;
  status:
    | 'DOCUMENTS_PENDING'
    | 'AWAITING_DOCUMENTS'
    | 'DOCUMENTS_UNDER_REVIEW'
    | 'READY_FOR_OPENING'
    | 'IN_OPENING'
    | 'IN_PROGRESS'
    | 'WAITING_CLIENT'
    | 'WAITING_GOVERNMENT'
    | 'COMPLETED'
    | 'CANCELED';
  deadlineAt?: string | null;
  notes?: string | null;
  corporateData?: Record<string, unknown> | null;
  lastActivityAt: string;
  createdAt: string;
  lead: { id: string; contact: Contact };
  service: { id: string; name: string };
  responsible?: { id: string; name: string; email: string } | null;
  checklist: Array<{
    id: string;
    code: string;
    name: string;
    description?: string | null;
    isRequired: boolean;
    ocrEnabled: boolean;
    position: number;
    status:
      | 'PENDING'
      | 'REQUESTED'
      | 'RECEIVED'
      | 'UNDER_REVIEW'
      | 'APPROVED'
      | 'REJECTED'
      | 'NOT_APPLICABLE';
    dueAt?: string | null;
    rejectionReason?: string | null;
    notes?: string | null;
    updatedAt?: string;
    responsible?: { id: string; name: string; email: string } | null;
    documents?: LeadDocument[];
  }>;
  documents?: LeadDocument[];
  history?: Array<{
    id: string;
    action: string;
    createdAt: string;
    user?: { id: string; name: string } | null;
  }>;
  companyOnboarding?: CompanyOnboarding | null;
};

export type CompanyOnboarding = {
  id: string;
  status:
    | 'PENDING'
    | 'IN_PROGRESS'
    | 'SUBMITTED'
    | 'UNDER_REVIEW'
    | 'CHANGES_REQUESTED'
    | 'APPROVED'
    | 'COMPLETED';
  desiredCompanyName?: string | null;
  primaryActivity?: string | null;
  secondaryActivities?: string[] | null;
  businessAddress?: string | null;
  businessCity?: string | null;
  businessState?: string | null;
  capitalSocialInCents?: number | null;
  observations?: string | null;
  submittedAt?: string | null;
  partners: Array<{
    id: string;
    name: string;
    cpf: string;
    rg: string;
    maritalStatus: string;
    profession: string;
    email: string;
    phone: string;
    residentialAddress: string;
    participationBasisPoints: number;
    documents: Array<{
      id: string;
      partnerId: string;
      type: 'IDENTITY' | 'ADDRESS_PROOF';
      status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'REPLACED';
      fileName: string;
      rejectionReason?: string | null;
      messageMediaId: string;
      leadDocumentId: string;
      leadDocument: LeadDocument;
    }>;
  }>;
  issues: Array<{
    id: string;
    partnerId?: string | null;
    documentId?: string | null;
    fieldKey?: string | null;
    description: string;
    status: 'OPEN' | 'RESOLVED';
    createdAt: string;
  }>;
};

export type FollowUp = {
  id: string;
  status: string;
  scheduledAt: string;
  cancellationReason?: string | null;
  lastError?: string | null;
  sequence?: { name: string } | null;
  lead?: { contact: Contact } | null;
  conversation?: { contact: Contact } | null;
};

export type Appointment = {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';
  meetingUrl?: string | null;
  meetingLocation?: string | null;
  cancellationReason?: string | null;
  contact: Contact;
  service: { id: string; name: string };
  lead: { id: string; status: string };
  conversation: { id: string; status: string };
  assignedUser?: { id: string; name: string; email: string } | null;
};

export type Pipeline = {
  id: string;
  name: string;
  stages: Array<{
    id: string;
    name: string;
    position: number;
    isFinal: boolean;
  }>;
};
