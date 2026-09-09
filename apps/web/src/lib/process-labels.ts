import type { BusinessProcess, LeadDocument } from './types';

export type BusinessProcessStatus = BusinessProcess['status'];
export type ChecklistItemStatus =
  BusinessProcess['checklist'][number]['status'];
export type LeadDocumentStatus = LeadDocument['status'];
export type OcrStatus = LeadDocument['ocrStatus'];

export const businessProcessStatusLabels: Record<
  BusinessProcessStatus,
  string
> = {
  AWAITING_DOCUMENTS: 'Aguardando documentos',
  DOCUMENTS_UNDER_REVIEW: 'Documentos em análise',
  DOCUMENTS_PENDING: 'Documentos pendentes',
  READY_FOR_OPENING: 'Pronto para abertura',
  IN_OPENING: 'Em abertura',
  IN_PROGRESS: 'Em andamento',
  WAITING_CLIENT: 'Aguardando cliente',
  WAITING_GOVERNMENT: 'Aguardando órgão público',
  COMPLETED: 'Concluído',
  CANCELED: 'Cancelado',
};

export const businessProcessStatuses = Object.keys(
  businessProcessStatusLabels,
) as BusinessProcessStatus[];

export const checklistItemStatusLabels: Record<ChecklistItemStatus, string> = {
  PENDING: 'Pendente',
  REQUESTED: 'Solicitado',
  RECEIVED: 'Recebido',
  UNDER_REVIEW: 'Em análise',
  APPROVED: 'Aprovado',
  REJECTED: 'Rejeitado',
  NOT_APPLICABLE: 'Não se aplica',
};

export const leadDocumentStatusLabels: Record<LeadDocumentStatus, string> = {
  RECEIVED: 'Recebido',
  VALIDATED: 'Validado',
  REJECTED: 'Rejeitado',
};

export const ocrStatusLabels: Record<OcrStatus, string> = {
  NOT_REQUESTED: 'Não solicitado',
  PENDING: 'Pendente',
  PROCESSING: 'Em processamento',
  COMPLETED: 'Concluído',
  FAILED: 'Falhou',
};

const processTypeLabels: Record<string, string> = {
  GENERAL: 'Serviço geral',
  ABERTURA_DE_EMPRESA: 'Abertura de empresa',
  ALTERACAO_CONTRATUAL: 'Alteração contratual',
  TROCA_DE_CONTADOR: 'Troca de contador',
};

const processHistoryActionLabels: Record<string, string> = {
  PROCESS_CREATED: 'Processo criado',
  BUSINESS_PROCESS_CREATED: 'Processo operacional criado',
  PROCESS_CREATED_AFTER_PAYMENT:
    'Processo criado após a confirmação do pagamento',
  PROCESS_LINKED_AFTER_PAYMENT:
    'Pagamento confirmado e associado ao processo legado',
  PROCESS_UPDATED: 'Processo atualizado',
  DOCUMENT_REQUESTED: 'Documento solicitado',
  DOCUMENT_REQUESTED_AGAIN: 'Documento solicitado novamente',
  DOCUMENT_REQUEST_DEFERRED: 'Solicitação de documento adiada',
  DOCUMENT_RECEIVED: 'Documento recebido',
  UNASSOCIATED_DOCUMENT_RECEIVED: 'Documento não associado recebido',
  DOCUMENT_APPROVED: 'Documento aprovado',
  DOCUMENT_REJECTED: 'Documento rejeitado',
  OCR_EXTRACTED: 'Texto extraído por OCR',
  OCR_FAILED: 'Falha no processamento OCR',
  OCR_REQUEUED: 'OCR reenfileirado',
  CHECKLIST_ITEM_NOT_APPLICABLE: 'Item marcado como não aplicável',
  READY_WITHOUT_RESPONSIBLE_NOTIFIED:
    'Processo pronto e sem responsável — equipe notificada',
  PIPELINE_STAGE_CHANGED_AUTOMATICALLY: 'Etapa alterada automaticamente',
};

const unassociatedDocumentReasonLabels: Record<string, string> = {
  NO_SINGLE_REQUESTED_ITEM:
    'Não foi possível identificar um único documento solicitado',
  MIME_TYPE_NOT_ACCEPTED: 'Formato de arquivo não aceito para o documento',
};

export function getProcessTypeLabel(type: string) {
  return processTypeLabels[type] ?? 'Processo operacional';
}

export function getProcessHistoryActionLabel(action: string) {
  return processHistoryActionLabels[action] ?? 'Atualização do processo';
}

export function getUnassociatedDocumentReasonLabel(reason?: string | null) {
  if (!reason) return 'Revisão necessária';
  return unassociatedDocumentReasonLabels[reason] ?? reason;
}
