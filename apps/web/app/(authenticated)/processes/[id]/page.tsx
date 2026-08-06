'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import { api, apiBaseUrl, jsonBody } from '../../../../src/lib/api';
import type { BusinessProcess, LeadDocument } from '../../../../src/lib/types';

export default function ProcessDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const user = useCurrentUser();
  const canWrite = user.role !== 'VIEWER';
  const [process, setProcess] = useState<BusinessProcess | null>(null);
  const [error, setError] = useState('');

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

  async function review(document: LeadDocument, approved: boolean) {
    let correctedData = document.extractedData ?? {};
    if (approved) {
      const edited = window.prompt(
        'Revise os campos extraídos em JSON antes de aprovar:',
        JSON.stringify(correctedData, null, 2),
      );
      if (edited === null) return;
      try {
        correctedData = JSON.parse(edited) as Record<string, unknown>;
      } catch {
        setError('O JSON corrigido é inválido.');
        return;
      }
    }
    const reviewNotes = approved
      ? undefined
      : window.prompt('Informe o motivo da rejeição:');
    if (!approved && !reviewNotes) return;
    await mutate(`/lead-documents/${document.id}/ocr-review`, 'PATCH', {
      status: approved ? 'VALIDATED' : 'REJECTED',
      correctedData: approved ? correctedData : undefined,
      reviewNotes,
    });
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
            {process.service.name} · {process.status.replaceAll('_', ' ')}
          </p>
        </div>
        {canWrite && (
          <button
            className="primary-button"
            onClick={() =>
              void mutate(`/processes/${id}/request-next-document`, 'POST')
            }
          >
            Solicitar próximo documento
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
                {[
                  'AWAITING_DOCUMENTS',
                  'DOCUMENTS_UNDER_REVIEW',
                  'DOCUMENTS_PENDING',
                  'READY_FOR_OPENING',
                  'IN_OPENING',
                  'IN_PROGRESS',
                  'WAITING_CLIENT',
                  'WAITING_GOVERNMENT',
                  'COMPLETED',
                  'CANCELED',
                ].map((value) => (
                  <option key={value} value={value}>
                    {value.replaceAll('_', ' ')}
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
              Dados societários (JSON)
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
          <h2>Checklist documental</h2>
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
                    {item.status.replaceAll('_', ' ')}
                    {item.ocrEnabled ? ' · OCR' : ''}
                    {item.dueAt
                      ? ` · prazo ${new Date(item.dueAt).toLocaleDateString('pt-BR')}`
                      : ''}
                  </small>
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
          <div className="setting-list">
            {process.documents?.map((document) => (
              <div key={document.id}>
                <span>
                  <strong>{document.documentType}</strong>
                  <small>
                    {document.ocrStatus} · {document.status}
                  </small>
                  {document.extractedData && (
                    <pre>{JSON.stringify(document.extractedData, null, 2)}</pre>
                  )}
                  {document.messageMedia?.id && (
                    <a
                      href={`${apiBaseUrl}/media/${document.messageMedia.id}`}
                      rel="noreferrer"
                      target="_blank"
                    >
                      Visualizar documento com acesso autorizado
                    </a>
                  )}
                </span>
                {canWrite &&
                  ['COMPLETED', 'NOT_REQUESTED'].includes(document.ocrStatus) &&
                  document.status === 'RECEIVED' && (
                    <div className="actions">
                      <button
                        className="secondary-button"
                        onClick={() => void review(document, false)}
                      >
                        Rejeitar
                      </button>
                      <button
                        className="primary-button"
                        onClick={() => void review(document, true)}
                      >
                        Revisar e aprovar
                      </button>
                    </div>
                  )}
              </div>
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
                  <strong>{event.action.replaceAll('_', ' ')}</strong>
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
