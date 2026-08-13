'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import { api, apiBaseUrl, jsonBody } from '../../../../src/lib/api';
import {
  businessProcessStatuses,
  businessProcessStatusLabels,
  checklistItemStatusLabels,
  getProcessHistoryActionLabel,
  leadDocumentStatusLabels,
  ocrStatusLabels,
} from '../../../../src/lib/process-labels';
import type { BusinessProcess, LeadDocument } from '../../../../src/lib/types';

export default function ProcessDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const user = useCurrentUser();
  const canWrite = user.role !== 'VIEWER';
  const [process, setProcess] = useState<BusinessProcess | null>(null);
  const [error, setError] = useState('');
  const [reviewingDocumentId, setReviewingDocumentId] = useState<string | null>(
    null,
  );
  const [reviewDraft, setReviewDraft] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');

  async function load() {
    setProcess(await api<BusinessProcess>(`/processes/${id}`));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [id]);

  async function mutate(
    path: string,
    method: 'POST' | 'PATCH',
    body?: unknown,
  ) {
    setError('');
    try {
      await api(path, { method, ...(body ? jsonBody(body) : {}) });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao atualizar.',
      );
    }
  }

  async function updateProcess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    let corporateData: Record<string, unknown> | null = null;
    const corporateDataText = String(data.get('corporateData') ?? '').trim();
    if (corporateDataText) {
      try {
        corporateData = JSON.parse(corporateDataText) as Record<
          string,
          unknown
        >;
      } catch {
        setError('Os dados societários devem estar em JSON válido.');
        return;
      }
    }
    await mutate(`/processes/${id}`, 'PATCH', {
      status: data.get('status'),
      deadlineAt: data.get('deadlineAt') || null,
      notes: data.get('notes'),
      corporateData,
    });
  }

  function beginReview(document: LeadDocument) {
    setError('');
    setReviewingDocumentId(document.id);
    setReviewDraft(JSON.stringify(document.extractedData ?? {}, null, 2));
    setReviewNotes(document.reviewNotes ?? '');
  }

  async function submitReview(document: LeadDocument, approved: boolean) {
    let correctedData: Record<string, unknown> | undefined;
    if (approved) {
      try {
        correctedData = JSON.parse(reviewDraft) as Record<string, unknown>;
      } catch {
        setError('Os campos revisados precisam estar em JSON válido.');
        return;
      }
    } else if (!reviewNotes.trim()) {
      setError('Informe o motivo da rejeição antes de concluir.');
      return;
    }
    try {
      setError('');
      await api(`/lead-documents/${document.id}/ocr-review`, {
        method: 'PATCH',
        ...jsonBody({
          status: approved ? 'VALIDATED' : 'REJECTED',
          correctedData,
          reviewNotes: approved ? undefined : reviewNotes.trim(),
        }),
      });
      setReviewingDocumentId(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Falha ao validar documento.',
      );
    }
  }

  if (!process) {
    return (
      <div className="empty-state">{error || <span className="spinner" />}</div>
    );
  }

  const completed = process.checklist.filter((item) =>
    ['APPROVED', 'NOT_APPLICABLE'].includes(item.status),
  ).length;
  const progress = process.checklist.length
    ? Math.round((completed / process.checklist.length) * 100)
    : 100;

  return (
    <>
      <header className="page-header">
        <div>
          <Link className="eyebrow" href="/processes">
            ← Voltar para processos
          </Link>
          <h1>{process.lead.contact.name ?? process.lead.contact.phone}</h1>
          <p>
            {process.service.name} ·{' '}
            {businessProcessStatusLabels[process.status]}
          </p>
        </div>
        {canWrite && (
          <button
            className="primary-button"
            onClick={() =>
              void mutate(`/processes/${id}/request-next-document`, 'POST')
            }
          >
            Solicitar itens pendentes
          </button>
        )}
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="grid lead-detail-grid">
        <article className="panel">
          <h2>Operação</h2>
          <dl>
            <dt>Responsável</dt>
            <dd>{process.responsible?.name ?? 'Não atribuído'}</dd>
            <dt>Prazo</dt>
            <dd>
              {process.deadlineAt
                ? new Date(process.deadlineAt).toLocaleDateString('pt-BR')
                : '—'}
            </dd>
            <dt>Última atividade</dt>
            <dd>{new Date(process.lastActivityAt).toLocaleString('pt-BR')}</dd>
          </dl>
        </article>
        <article className="panel">
          <h2>Atualizar processo</h2>
          <form className="stack-form" onSubmit={updateProcess}>
            <label>
              Status
              <select
                defaultValue={process.status}
                disabled={!canWrite}
                name="status"
              >
                {businessProcessStatuses
                  .filter(
                    (value) =>
                      process.type === 'ABERTURA_DE_EMPRESA' ||
                      !['READY_FOR_OPENING', 'IN_OPENING'].includes(value),
                  )
                  .map((value) => (
                    <option key={value} value={value}>
                      {businessProcessStatusLabels[value]}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Prazo
              <input
                defaultValue={process.deadlineAt?.slice(0, 10) ?? ''}
                disabled={!canWrite}
                name="deadlineAt"
                type="date"
              />
            </label>
            <label>
              {process.type === 'ABERTURA_DE_EMPRESA'
                ? 'Dados societários (JSON)'
                : 'Dados do processo (JSON)'}
              <textarea
                defaultValue={JSON.stringify(
                  process.corporateData ?? {},
                  null,
                  2,
                )}
                disabled={!canWrite}
                name="corporateData"
                rows={6}
              />
            </label>
            <label>
              Observações
              <textarea
                defaultValue={process.notes ?? ''}
                disabled={!canWrite}
                name="notes"
                rows={3}
              />
            </label>
            {canWrite && (
              <button className="primary-button" type="submit">
                Salvar
              </button>
            )}
          </form>
        </article>
        <article className="panel full-span">
          <h2>Checklist de documentos e dados</h2>
          <div className="checklist-summary">
            <span>
              <strong>{progress}% concluído</strong>
              <small>
                {completed} de {process.checklist.length} itens
              </small>
            </span>
            <progress max={100} value={progress} />
          </div>
          <div className="checklist-items section-gap">
            {process.checklist.map((item) => (
              <div className="checklist-item" key={item.id}>
                <span aria-hidden="true">
                  {item.status === 'APPROVED'
                    ? '✓'
                    : item.status === 'REQUESTED'
                      ? '→'
                      : '○'}
                </span>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {checklistItemStatusLabels[item.status]}
                    {item.ocrEnabled ? ' · OCR' : ''}
                    {item.dueAt
                      ? ` · prazo ${new Date(item.dueAt).toLocaleDateString('pt-BR')}`
                      : ''}
                  </small>
                  {item.description && (
                    <small className="muted">{item.description}</small>
                  )}
                  {item.notes && <small className="muted">{item.notes}</small>}
                </div>
                {canWrite &&
                  !item.isRequired &&
                  !['APPROVED', 'NOT_APPLICABLE'].includes(item.status) && (
                    <button
                      className="secondary-button"
                      onClick={() =>
                        void mutate(
                          `/processes/${id}/checklist/${item.id}`,
                          'PATCH',
                          { status: 'NOT_APPLICABLE' },
                        )
                      }
                      type="button"
                    >
                      Não se aplica
                    </button>
                  )}
                {canWrite && item.status === 'REJECTED' && (
                  <button
                    className="primary-button"
                    onClick={() =>
                      void mutate(
                        `/processes/${id}/checklist/${item.id}/request-again`,
                        'POST',
                      )
                    }
                    type="button"
                  >
                    Solicitar novamente
                  </button>
                )}
              </div>
            ))}
          </div>
        </article>
        <article className="panel full-span">
          <h2>Revisão de OCR</h2>
          <p className="muted">
            Compare a imagem privada com a extração antes de validar. A decisão
            fica registrada no processo.
          </p>
          <div className="document-review-list section-gap">
            {process.documents?.map((document) => (
              <article className="document-review-card" key={document.id}>
                <div className="document-preview">
                  {document.messageMedia?.id &&
                  document.messageMedia.mimeType.startsWith('image/') ? (
                    <img
                      alt={`Prévia de ${document.documentType}`}
                      src={`${apiBaseUrl}/media/${document.messageMedia.id}`}
                    />
                  ) : document.messageMedia?.id &&
                    document.messageMedia.mimeType === 'application/pdf' ? (
                    <iframe
                      src={`${apiBaseUrl}/media/${document.messageMedia.id}`}
                      title={`Prévia de ${document.documentType}`}
                    />
                  ) : (
                    <p className="muted">
                      Prévia indisponível para este formato.
                    </p>
                  )}
                  {document.messageMedia?.id && (
                    <a
                      href={`${apiBaseUrl}/media/${document.messageMedia.id}`}
                      rel="noreferrer"
                      target="_blank"
                    >
                      Abrir arquivo em tamanho original
                    </a>
                  )}
                </div>
                <div className="document-review-content">
                  <div className="document-review-heading">
                    <div>
                      <h3>{document.documentType}</h3>
                      <p className="muted">
                        OCR: {ocrStatusLabels[document.ocrStatus]} · Documento:{' '}
                        {leadDocumentStatusLabels[document.status]}
                        {document.confidence != null
                          ? ` · confiança ${(document.confidence * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
                          : ''}
                      </p>
                    </div>
                    <span
                      className={
                        document.status === 'VALIDATED'
                          ? 'badge success'
                          : document.status === 'REJECTED'
                            ? 'badge danger'
                            : 'badge'
                      }
                    >
                      {leadDocumentStatusLabels[document.status]}
                    </span>
                  </div>

                  {document.extractedText && (
                    <details className="ocr-raw-text" open>
                      <summary>Texto reconhecido pelo OCR</summary>
                      <pre>{document.extractedText}</pre>
                    </details>
                  )}

                  {document.ocrStatus === 'FAILED' && canWrite && (
                    <div className="document-review-result">
                      <p className="form-error">
                        O OCR não foi concluído. Verifique a saúde do serviço
                        antes de reenfileirar.
                      </p>
                      <button
                        className="primary-button"
                        onClick={() =>
                          void mutate(
                            `/lead-documents/${document.id}/ocr-retry`,
                            'POST',
                          )
                        }
                        type="button"
                      >
                        Reprocessar OCR
                      </button>
                    </div>
                  )}

                  {document.status === 'RECEIVED' &&
                  ['COMPLETED', 'NOT_REQUESTED'].includes(document.ocrStatus) &&
                  canWrite ? (
                    reviewingDocumentId === document.id ? (
                      <div className="document-review-form">
                        <label>
                          Campos revisados (JSON)
                          <textarea
                            onChange={(event) =>
                              setReviewDraft(event.target.value)
                            }
                            rows={9}
                            value={reviewDraft}
                          />
                        </label>
                        <label>
                          Motivo da rejeição (obrigatório apenas ao rejeitar)
                          <textarea
                            onChange={(event) =>
                              setReviewNotes(event.target.value)
                            }
                            rows={3}
                            value={reviewNotes}
                          />
                        </label>
                        <div className="actions">
                          <button
                            className="secondary-button"
                            onClick={() => setReviewingDocumentId(null)}
                            type="button"
                          >
                            Cancelar
                          </button>
                          <button
                            className="secondary-button"
                            onClick={() => void submitReview(document, false)}
                            type="button"
                          >
                            Rejeitar documento
                          </button>
                          <button
                            className="primary-button"
                            onClick={() => void submitReview(document, true)}
                            type="button"
                          >
                            Confirmar validação
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className="primary-button"
                        onClick={() => beginReview(document)}
                        type="button"
                      >
                        Revisar documento
                      </button>
                    )
                  ) : (
                    <div className="document-review-result">
                      {document.extractedData && (
                        <pre>
                          {JSON.stringify(document.extractedData, null, 2)}
                        </pre>
                      )}
                      {document.reviewedAt && (
                        <p className="muted">
                          Revisado em{' '}
                          {new Date(document.reviewedAt).toLocaleString(
                            'pt-BR',
                          )}
                          {document.reviewedBy
                            ? ` por ${document.reviewedBy.name}`
                            : ''}
                          {document.reviewNotes
                            ? ` · ${document.reviewNotes}`
                            : ''}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          {!process.documents?.length && (
            <div className="empty-state compact-empty">
              Nenhum documento recebido.
            </div>
          )}
        </article>
        <article className="panel full-span">
          <h2>Histórico</h2>
          <div className="lead-history">
            {process.history?.map((event) => (
              <div key={event.id}>
                <i />
                <span>
                  <strong>{getProcessHistoryActionLabel(event.action)}</strong>
                  <small>
                    {new Date(event.createdAt).toLocaleString('pt-BR')} ·{' '}
                    {event.user?.name ?? 'Automação'}
                  </small>
                </span>
              </div>
            ))}
          </div>
        </article>
      </section>
    </>
  );
}
