'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import {
  HumanReadableData,
  OcrReviewFieldsEditor,
  OcrReviewFieldsSummary,
} from '../../../../src/components/ocr-review-fields';
import { OnboardingReview } from '../../../../src/components/onboarding-review';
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
  const [reviewFields, setReviewFields] = useState<Record<string, unknown>>({});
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
    await mutate(`/processes/${id}`, 'PATCH', {
      status: data.get('status'),
      deadlineAt: data.get('deadlineAt') || null,
      notes: data.get('notes'),
    });
  }

  function beginReview(document: LeadDocument) {
    setError('');
    setReviewingDocumentId(document.id);
    setReviewFields({ ...(document.extractedData ?? {}) });
    setReviewNotes(document.reviewNotes ?? '');
  }

  async function submitReview(document: LeadDocument, approved: boolean) {
    if (!approved && !reviewNotes.trim()) {
      setError('Informe o motivo da rejeição antes de concluir.');
      return;
    }
    try {
      setError('');
      await api(`/lead-documents/${document.id}/ocr-review`, {
        method: 'PATCH',
        ...jsonBody({
          status: approved ? 'VALIDATED' : 'REJECTED',
          correctedData: approved ? reviewFields : undefined,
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
  const awaitingReview = process.checklist.filter((item) =>
    ['RECEIVED', 'UNDER_REVIEW'].includes(item.status),
  ).length;
  const rejected = process.checklist.filter(
    (item) => item.status === 'REJECTED',
  ).length;
  const pending = process.checklist.filter((item) =>
    ['PENDING', 'REQUESTED'].includes(item.status),
  ).length;

  return (
    <>
      <header className="page-header">
        <div>
          <Link className="back-link" href="/processes">
            ← Voltar para processos
          </Link>
          <h1>{process.lead.contact.name ?? process.lead.contact.phone}</h1>
          <p>
            {process.service.name} ·{' '}
            {businessProcessStatusLabels[process.status]}
          </p>
        </div>
        {canWrite && !process.companyOnboarding && (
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
        {process.companyOnboarding && (
          <OnboardingReview
            onboarding={process.companyOnboarding}
            canWrite={canWrite}
            reload={load}
            setError={setError}
          />
        )}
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
          <div className="section-gap">
            <h3>
              {process.type === 'ABERTURA_DE_EMPRESA'
                ? 'Dados societários consolidados'
                : 'Dados consolidados do processo'}
            </h3>
            <p className="muted">
              Estes dados são formados pelo cadastro e pelas validações. Não é
              necessário editar código ou JSON.
            </p>
            <HumanReadableData data={process.corporateData} />
          </div>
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
            <div className="checklist-status-counts">
              <span>{pending} pendente(s)</span>
              <span>{awaitingReview} em conferência</span>
              <span className={rejected ? 'danger-text' : ''}>
                {rejected} com correção
              </span>
            </div>
          </div>
          <div className="checklist-items section-gap">
            {process.checklist.map((item) => (
              <div
                className={`checklist-item checklist-${item.status.toLocaleLowerCase('pt-BR').replaceAll('_', '-')}`}
                key={item.id}
              >
                <span aria-hidden="true">
                  {item.status === 'APPROVED'
                    ? '✓'
                    : item.status === 'REJECTED'
                      ? '×'
                      : ['RECEIVED', 'UNDER_REVIEW'].includes(item.status)
                        ? '◔'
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
                  {item.rejectionReason && (
                    <small className="form-error">{item.rejectionReason}</small>
                  )}
                  {item.updatedAt && (
                    <small className="muted">
                      Atualizado em{' '}
                      {new Date(item.updatedAt).toLocaleString('pt-BR')}
                    </small>
                  )}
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
        <article className="panel full-span" id="ocr-review">
          <h2>Revisão de OCR</h2>
          <div className="ocr-operator-guide">
            <strong>Como conferir</strong>
            <ol>
              <li>Abra o arquivo e confira se ele está legível.</li>
              <li>Compare os campos sugeridos pelo OCR com o documento.</li>
              <li>Corrija os valores na tela, se necessário.</li>
              <li>Confirme ou rejeite informando o motivo.</li>
            </ol>
            <p>
              O OCR apenas sugere informações. A validação humana é obrigatória
              e atualiza automaticamente o checklist.
            </p>
          </div>
          <div className="document-review-list section-gap">
            {process.documents?.map((document) => (
              <article
                className="document-review-card"
                id={`ocr-document-${document.id}`}
                key={document.id}
              >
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
                      {document.personName && (
                        <p className="document-owner">
                          Titular: <strong>{document.personName}</strong>
                        </p>
                      )}
                      <p className="muted">
                        OCR: {ocrStatusLabels[document.ocrStatus]} · Documento:{' '}
                        {leadDocumentStatusLabels[document.status]}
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

                  <div
                    className={`ocr-status-explanation ocr-${document.ocrStatus.toLocaleLowerCase('pt-BR')}`}
                  >
                    <strong>{ocrStatusTitle(document)}</strong>
                    <span>{ocrStatusInstruction(document)}</span>
                    {document.confidence != null && (
                      <small>
                        Confiança média da leitura:{' '}
                        {(document.confidence * 100).toLocaleString('pt-BR', {
                          maximumFractionDigits: 1,
                        })}
                        %. Esse percentual não substitui a conferência humana.
                      </small>
                    )}
                  </div>

                  {document.extractedText && (
                    <details className="ocr-raw-text">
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

                  {!process.companyOnboarding &&
                  document.status === 'RECEIVED' &&
                  ['COMPLETED', 'NOT_REQUESTED'].includes(document.ocrStatus) &&
                  canWrite ? (
                    reviewingDocumentId === document.id ? (
                      <div className="document-review-form">
                        <div>
                          <h4>Campos encontrados</h4>
                          <p className="muted">
                            Ajuste somente o que estiver diferente do arquivo.
                            Campos vazios significam que o OCR não conseguiu
                            identificar o valor.
                          </p>
                        </div>
                        <OcrReviewFieldsEditor
                          data={reviewFields}
                          onChange={setReviewFields}
                        />
                        <label>
                          Motivo da rejeição
                          <textarea
                            onChange={(event) =>
                              setReviewNotes(event.target.value)
                            }
                            placeholder="Ex.: imagem cortada, documento ilegível ou dados divergentes"
                            rows={3}
                            value={reviewNotes}
                          />
                          <small className="muted">
                            Obrigatório somente para solicitar um novo arquivo.
                          </small>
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
                            className="secondary-button danger-action"
                            onClick={() => void submitReview(document, false)}
                            type="button"
                          >
                            Rejeitar e solicitar correção
                          </button>
                          <button
                            className="primary-button"
                            onClick={() => void submitReview(document, true)}
                            type="button"
                          >
                            Confirmar dados e aprovar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className="primary-button"
                        onClick={() => beginReview(document)}
                        type="button"
                      >
                        Conferir campos extraídos
                      </button>
                    )
                  ) : (
                    <div className="document-review-result">
                      {process.companyOnboarding &&
                        document.status === 'RECEIVED' && (
                          <p className="muted">
                            A decisão deste arquivo é registrada no cartão do
                            respectivo sócio, em Cadastro societário, no início
                            desta página.
                          </p>
                        )}
                      {document.extractedData && (
                        <OcrReviewFieldsSummary data={document.extractedData} />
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

function ocrStatusTitle(document: LeadDocument) {
  if (document.status === 'VALIDATED') return 'Conferência concluída';
  if (document.status === 'REJECTED') return 'Documento rejeitado';
  switch (document.ocrStatus) {
    case 'PENDING':
      return 'Aguardando leitura automática';
    case 'PROCESSING':
      return 'OCR processando o arquivo';
    case 'COMPLETED':
      return 'Pronto para conferência humana';
    case 'FAILED':
      return 'Falha na leitura automática';
    default:
      return 'Documento sem leitura automática';
  }
}

function ocrStatusInstruction(document: LeadDocument) {
  if (document.status === 'VALIDATED') {
    return 'Os campos foram conferidos por um colaborador e o checklist foi atualizado.';
  }
  if (document.status === 'REJECTED') {
    return 'O motivo foi registrado. Solicite ou aguarde o novo arquivo do cliente.';
  }
  switch (document.ocrStatus) {
    case 'PENDING':
      return 'O arquivo está na fila. Nenhuma ação do colaborador é necessária agora.';
    case 'PROCESSING':
      return 'Aguarde a conclusão. A página mostrará os campos assim que estiverem disponíveis.';
    case 'COMPLETED':
      return 'Abra a conferência, compare os valores com o arquivo e registre sua decisão.';
    case 'FAILED':
      return 'Confira se o arquivo abre normalmente e use Reprocessar OCR. Se falhar novamente, solicite outra cópia.';
    default:
      return 'Confira o arquivo manualmente antes de aprovar ou rejeitar.';
  }
}
