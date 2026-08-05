export type User = {
  id: string;
  organizationId: string;
  organizationName?: string;
  name: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';
};

export type Contact = {
  id: string;
  name: string | null;
  phone: string;
  email?: string | null;
  optedOutAt?: string | null;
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
  internalNotes?: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { name: string };
  }>;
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
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELED';
  amountInCents: number;
  setupFeeInCents: number;
  discountInCents: number;
  firstChargeAmountInCents: number;
  billingCycle: 'ONE_TIME' | 'MONTHLY';
  notes?: string | null;
  validUntil?: string | null;
  sentAt?: string | null;
  acceptedAt?: string | null;
  createdAt: string;
  sale?: Sale | null;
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
};

export type LeadDocument = {
  id: string;
  documentType: string;
  status: 'RECEIVED' | 'VALIDATED' | 'REJECTED';
  ocrStatus:
    'NOT_REQUESTED' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  confidence?: number | null;
  reviewNotes?: string | null;
  createdAt: string;
  messageMedia?: {
    id: string;
    fileName?: string | null;
    mimeType: string;
    status: string;
  } | null;
  requirement?: ServiceDocumentRequirement | null;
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
