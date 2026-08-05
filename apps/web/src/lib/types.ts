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
  service?: { id: string; name: string } | null;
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
