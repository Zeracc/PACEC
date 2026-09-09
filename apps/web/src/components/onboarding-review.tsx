'use client';

import { useState } from 'react';

import { api, apiBaseUrl, jsonBody } from '../lib/api';
import { ocrStatusLabels } from '../lib/process-labels';
import type { CompanyOnboarding } from '../lib/types';
import { OcrReviewFieldsSummary } from './ocr-review-fields';

const statusLabels: Record<CompanyOnboarding['status'], string> = {
  PENDING: 'Aguardando preenchimento',
  IN_PROGRESS: 'Preenchimento iniciado',
  SUBMITTED: 'Enviado para conferência',
  UNDER_REVIEW: 'Em conferência',
  CHANGES_REQUESTED: 'Correção solicitada',
  APPROVED: 'Aprovado',
  COMPLETED: 'Concluído',
};

export function OnboardingReview({
  onboarding,
  canWrite,
  reload,
  setError,
}: {
  onboarding: CompanyOnboarding;
  canWrite: boolean;
  reload: () => Promise<void>;
  setError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fieldKey, setFieldKey] = useState('desiredCompanyName');
  const [description, setDescription] = useState('');
  const [rejectingDocumentId, setRejectingDocumentId] = useState<string | null>(
    null,
  );
  const [rejectionReason, setRejectionReason] = useState('');

  async function mutate(path: string, method: 'POST' | 'PATCH', body: unknown) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method, ...jsonBody(body) });
      await reload();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Falha ao atualizar cadastro.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function rejectDocument(documentId: string, partnerId: string) {
    const reason = rejectionReason.trim();
    if (!reason) return;
    await mutate(
      `/onboardings/${onboarding.id}/documents/${documentId}`,
      'PATCH',
      { status: 'REJECTED', reason, partnerId },
    );
    setRejectingDocumentId(null);
    setRejectionReason('');
  }

  const currentDocuments = onboarding.partners.flatMap(
    (partner) => partner.documents,
  );
  const allApproved =
    currentDocuments.length >= onboarding.partners.length * 2 &&
    currentDocuments.every((document) => document.status === 'APPROVED');

  return (
    <article className="panel full-span onboarding-review-panel">
      <div className="panel-heading">
        <div>
          <h2>Cadastro societário</h2>
          <p className="muted">{statusLabels[onboarding.status]}</p>
        </div>
        <span
          className={`badge ${onboarding.status === 'APPROVED' || onboarding.status === 'COMPLETED' ? 'success' : onboarding.status === 'CHANGES_REQUESTED' ? 'danger' : ''}`}
        >
          {statusLabels[onboarding.status]}
        </span>
      </div>
      <dl className="onboarding-company-summary">
        <dt>Nome desejado</dt>
        <dd>{onboarding.desiredCompanyName ?? '—'}</dd>
        <dt>Atividade principal</dt>
        <dd>{onboarding.primaryActivity ?? '—'}</dd>
        <dt>Endereço</dt>
        <dd>
          {[
            onboarding.businessAddress,
            onboarding.businessCity,
            onboarding.businessState,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </dd>
        <dt>Capital social</dt>
        <dd>
          {onboarding.capitalSocialInCents
            ? new Intl.NumberFormat('pt-BR', {
                style: 'currency',
                currency: 'BRL',
              }).format(onboarding.capitalSocialInCents / 100)
            : '—'}
        </dd>
      </dl>
      {canWrite && onboarding.status === 'SUBMITTED' && (
        <button
          className="primary-button"
          disabled={busy}
          onClick={() =>
            void mutate(`/onboardings/${onboarding.id}/status`, 'PATCH', {
              status: 'UNDER_REVIEW',
            })
          }
        >
          Iniciar conferência
        </button>
      )}
      <div className="partner-review-grid section-gap">
        {onboarding.partners.map((partner) => (
          <section className="partner-review" key={partner.id}>
            <h3>{partner.name}</h3>
            <p className="muted">
              CPF {partner.cpf} · RG {partner.rg} · {partner.maritalStatus} ·{' '}
              {partner.profession} ·{' '}
              {(partner.participationBasisPoints / 100).toLocaleString('pt-BR')}
              %
            </p>
            <p>
              {partner.email} · {partner.phone}
              <br />
              {partner.residentialAddress}
            </p>
            <div className="internal-document-grid">
              {partner.documents.map((document) => (
                <article
                  id={`onboarding-document-${document.id}`}
                  key={document.id}
                >
                  <strong>
                    {document.type === 'IDENTITY'
                      ? 'Identificação'
                      : 'Comprovante de endereço'}
                  </strong>
                  <small>
                    {document.fileName} · OCR{' '}
                    {ocrStatusLabels[document.leadDocument.ocrStatus]}
                    {document.leadDocument.confidence != null
                      ? ` · confiança ${(document.leadDocument.confidence * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
                      : ''}
                  </small>
                  <a
                    href={`${apiBaseUrl}/media/${document.messageMediaId}`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    Abrir arquivo privado
                  </a>
                  <span
                    className={`badge ${document.status === 'APPROVED' ? 'success' : document.status === 'REJECTED' ? 'danger' : ''}`}
                  >
                    {document.status === 'APPROVED'
                      ? 'Aprovado'
                      : document.status === 'REJECTED'
                        ? 'Correção solicitada'
                        : 'Aguardando conferência'}
                  </span>
                  {document.leadDocument.ocrStatus === 'COMPLETED' && (
                    <div className="onboarding-ocr-summary">
                      <strong>Campos sugeridos pelo OCR</strong>
                      <OcrReviewFieldsSummary
                        data={document.leadDocument.extractedData}
                      />
                      {document.leadDocument.extractedText && (
                        <details className="ocr-raw-text">
                          <summary>Ver texto reconhecido</summary>
                          <pre>{document.leadDocument.extractedText}</pre>
                        </details>
                      )}
                    </div>
                  )}
                  {['PENDING', 'PROCESSING'].includes(
                    document.leadDocument.ocrStatus,
                  ) && (
                    <p className="muted">
                      Aguarde o OCR terminar para conferir e aprovar este
                      documento.
                    </p>
                  )}
                  {document.leadDocument.ocrStatus === 'FAILED' && (
                    <p className="form-error">
                      A leitura falhou. Use a seção Revisão de OCR para
                      reprocessar antes de aprovar.
                    </p>
                  )}
                  {canWrite &&
                    ['SUBMITTED', 'UNDER_REVIEW'].includes(onboarding.status) &&
                    document.status === 'PENDING_REVIEW' && (
                      <div className="actions">
                        <button
                          className="secondary-button"
                          disabled={busy}
                          onClick={() => setRejectingDocumentId(document.id)}
                          type="button"
                        >
                          Solicitar correção
                        </button>
                        <button
                          className="primary-button"
                          disabled={
                            busy ||
                            !['COMPLETED', 'NOT_REQUESTED'].includes(
                              document.leadDocument.ocrStatus,
                            )
                          }
                          onClick={() =>
                            void mutate(
                              `/onboardings/${onboarding.id}/documents/${document.id}`,
                              'PATCH',
                              { status: 'APPROVED' },
                            )
                          }
                        >
                          Conferi arquivo e OCR — Aprovar
                        </button>
                      </div>
                    )}
                  {rejectingDocumentId === document.id && (
                    <div className="onboarding-document-rejection">
                      <label>
                        O que o cliente precisa corrigir?
                        <textarea
                          onChange={(event) =>
                            setRejectionReason(event.target.value)
                          }
                          placeholder="Ex.: envie a CNH completa, sem cortes e com texto legível"
                          required
                          rows={3}
                          value={rejectionReason}
                        />
                      </label>
                      <div className="actions">
                        <button
                          className="secondary-button"
                          onClick={() => {
                            setRejectingDocumentId(null);
                            setRejectionReason('');
                          }}
                          type="button"
                        >
                          Cancelar
                        </button>
                        <button
                          className="primary-button"
                          disabled={busy || !rejectionReason.trim()}
                          onClick={() =>
                            void rejectDocument(document.id, partner.id)
                          }
                          type="button"
                        >
                          Enviar solicitação ao cliente
                        </button>
                      </div>
                    </div>
                  )}
                  {document.rejectionReason && (
                    <p className="form-error">{document.rejectionReason}</p>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
      {canWrite &&
        ['SUBMITTED', 'UNDER_REVIEW'].includes(onboarding.status) && (
          <form
            className="onboarding-issue-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!description.trim()) return;
              void mutate(`/onboardings/${onboarding.id}/issues`, 'POST', {
                fieldKey,
                description,
              }).then(() => setDescription(''));
            }}
          >
            <h3>Solicitar correção em um dado</h3>
            <select
              onChange={(event) => setFieldKey(event.target.value)}
              value={fieldKey}
            >
              <option value="desiredCompanyName">Nome empresarial</option>
              <option value="primaryActivity">Atividade principal</option>
              <option value="businessAddress">Endereço empresarial</option>
              <option value="capitalSocialInCents">Capital social</option>
              <option value="participationPercentage">
                Participação dos sócios
              </option>
            </select>
            <textarea
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Explique objetivamente o que precisa ser corrigido"
              required
              rows={3}
              value={description}
            />
            <button className="secondary-button" disabled={busy}>
              Enviar solicitação pelo WhatsApp
            </button>
          </form>
        )}
      {canWrite && onboarding.status === 'UNDER_REVIEW' && (
        <button
          className="primary-button section-gap"
          disabled={
            busy ||
            !allApproved ||
            onboarding.issues.some((issue) => issue.status === 'OPEN')
          }
          onClick={() =>
            void mutate(`/onboardings/${onboarding.id}/status`, 'PATCH', {
              status: 'APPROVED',
            })
          }
        >
          Aprovar cadastro completo
        </button>
      )}
      {canWrite && onboarding.status === 'APPROVED' && (
        <button
          className="primary-button section-gap"
          disabled={busy}
          onClick={() =>
            void mutate(`/onboardings/${onboarding.id}/status`, 'PATCH', {
              status: 'COMPLETED',
            })
          }
        >
          Marcar abertura como concluída
        </button>
      )}
      {onboarding.issues.length > 0 && (
        <details className="section-gap">
          <summary>Histórico de pendências</summary>
          <ul>
            {onboarding.issues.map((issue) => (
              <li key={issue.id}>
                {issue.description} · {issue.status}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
