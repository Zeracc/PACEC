'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import { api, jsonBody } from '../../../../src/lib/api';
import type { Lead } from '../../../../src/lib/types';

export default function LeadDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const user = useCurrentUser();
  const canWrite = user.role !== 'VIEWER';
  const [lead, setLead] = useState<Lead | null>(null);
  const [error, setError] = useState('');

  async function load() {
    setLead(await api<Lead>(`/leads/${id}`));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [id]);

  async function outcome(value: 'WON' | 'LOST') {
    const lostReason =
      value === 'LOST'
        ? window.prompt('Informe o motivo da perda:')
        : undefined;
    if (value === 'LOST' && !lostReason) return;
    try {
      await api(`/leads/${id}/outcome`, {
        method: 'PATCH',
        ...jsonBody({ outcome: value, lostReason }),
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao atualizar.',
      );
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const conversation = lead?.conversations?.[0];
    if (!conversation) return;
    const data = new FormData(form);
    try {
      await api(`/conversations/${conversation.id}/notes`, {
        method: 'POST',
        ...jsonBody({ content: data.get('content') }),
      });
      form.reset();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao salvar.');
    }
  }

  async function createProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await mutate(`/leads/${id}/proposals`, 'POST', {
      amountInCents: moneyToCents(data.get('amount')),
      setupFeeInCents: moneyToCents(data.get('setupFee')),
      discountInCents: moneyToCents(data.get('discount')),
      billingCycle: data.get('billingCycle'),
      validUntil: data.get('validUntil') || undefined,
      notes: data.get('notes'),
    });
    form.reset();
  }

  async function sendProposal(proposalId: string) {
    await mutate(`/proposals/${proposalId}/send`, 'POST');
  }

  async function acceptProposal(proposalId: string) {
    const paid = window.confirm(
      'O pagamento inicial já foi confirmado?\n\nOK = pago; Cancelar = venda com pagamento pendente.',
    );
    await mutate(`/proposals/${proposalId}/accept`, 'POST', {
      paymentStatus: paid ? 'PAID' : 'PENDING',
    });
  }

  async function markSalePaid(saleId: string) {
    await mutate(`/sales/${saleId}/payment`, 'PATCH', {
      paymentStatus: 'PAID',
    });
  }

  async function attachDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await mutate(`/leads/${id}/documents`, 'POST', {
      messageMediaId: data.get('messageMediaId'),
      requirementId: data.get('requirementId') || undefined,
      documentType: data.get('documentType'),
    });
    form.reset();
  }

  async function reviewDocument(
    documentId: string,
    status: 'VALIDATED' | 'REJECTED',
  ) {
    const reviewNotes =
      status === 'REJECTED'
        ? window.prompt('Informe o motivo da rejeição:')
        : undefined;
    if (status === 'REJECTED' && !reviewNotes) return;
    await mutate(`/lead-documents/${documentId}/review`, 'PATCH', {
      status,
      reviewNotes,
    });
  }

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

  if (!lead) {
    return (
      <div className="empty-state">{error || <span className="spinner" />}</div>
    );
  }

  const answers = lead.qualification?.answers ?? {};
  const currentPrice = lead.service?.prices?.[0];
  const attachedMediaIds = new Set(
    lead.documents
      ?.map((document) => document.messageMedia?.id)
      .filter((mediaId): mediaId is string => Boolean(mediaId)),
  );
  const availableMedia =
    lead.conversations
      ?.flatMap(
        (conversation) =>
          conversation.messages?.flatMap((message) => message.media ?? []) ??
          [],
      )
      .filter((media) => !attachedMediaIds.has(media.id)) ?? [];
  const requirements = lead.service?.documentRequirements ?? [];
  const requiredRequirements = requirements.filter(
    (requirement) => requirement.isRequired,
  );
  const completedRequired = requiredRequirements.filter((requirement) =>
    lead.documents?.some(
      (document) =>
        document.requirement?.id === requirement.id &&
        document.status !== 'REJECTED',
    ),
  ).length;
  const checklistProgress = requiredRequirements.length
    ? Math.round((completedRequired / requiredRequirements.length) * 100)
    : 100;
  return (
    <>
      <header className="page-header">
        <div>
          <Link className="eyebrow" href="/leads">
            ← Voltar para leads
          </Link>
          <h1>{lead.contact.name ?? lead.contact.phone}</h1>
          <p>
            {lead.service?.name ?? 'Serviço não definido'} ·{' '}
            {lead.pipelineStage.name}
          </p>
        </div>
        {canWrite && !['WON', 'LOST'].includes(lead.status) && (
          <div className="actions">
            <button
              className="secondary-button"
              onClick={() => void outcome('LOST')}
            >
              Marcar perdido
            </button>
            <button
              className="primary-button"
              onClick={() => void outcome('WON')}
            >
              Marcar ganho
            </button>
          </div>
        )}
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="grid lead-detail-grid">
        <article className="panel">
          <h2>Contato e oportunidade</h2>
          <dl>
            <dt>Telefone</dt>
            <dd>{lead.contact.phone}</dd>
            <dt>E-mail</dt>
            <dd>{lead.contact.email ?? '—'}</dd>
            <dt>Status</dt>
            <dd>
              <span className="badge">{lead.status}</span>
            </dd>
            <dt>Responsável</dt>
            <dd>{lead.owner?.name ?? 'Não atribuído'}</dd>
            <dt>Origem</dt>
            <dd>{lead.source ?? '—'}</dd>
            <dt>Criado em</dt>
            <dd>{new Date(lead.createdAt).toLocaleString('pt-BR')}</dd>
            <dt>Próxima ação</dt>
            <dd>
              {lead.nextActionAt
                ? new Date(lead.nextActionAt).toLocaleString('pt-BR')
                : '—'}
            </dd>
            {lead.lostReason && (
              <>
                <dt>Motivo da perda</dt>
                <dd>{lead.lostReason}</dd>
              </>
            )}
          </dl>
        </article>
        <article className="panel">
          <h2>Qualificação</h2>
          {!Object.keys(answers).length ? (
            <p className="muted">Nenhuma resposta registrada.</p>
          ) : (
            <dl>
              {Object.entries(answers).map(([key, value]) => (
                <span className="qualification-row" key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value)}</dd>
                </span>
              ))}
            </dl>
          )}
        </article>
        <article className="panel full-span">
          <h2>Propostas e venda</h2>
          {canWrite && !['WON', 'LOST'].includes(lead.status) && (
            <form className="grid commercial-form" onSubmit={createProposal}>
              <label>
                Valor do serviço (R$)
                <input
                  defaultValue={
                    currentPrice
                      ? (currentPrice.amountInCents / 100).toFixed(2)
                      : ''
                  }
                  inputMode="decimal"
                  name="amount"
                  required
                />
              </label>
              <label>
                Taxa inicial (R$)
                <input
                  defaultValue={
                    currentPrice
                      ? (currentPrice.setupFeeInCents / 100).toFixed(2)
                      : '0.00'
                  }
                  inputMode="decimal"
                  name="setupFee"
                  required
                />
              </label>
              <label>
                Desconto (R$)
                <input
                  defaultValue="0.00"
                  inputMode="decimal"
                  name="discount"
                  required
                />
              </label>
              <label>
                Cobrança
                <select
                  defaultValue={currentPrice?.billingCycle ?? 'ONE_TIME'}
                  name="billingCycle"
                >
                  <option value="ONE_TIME">Pagamento único</option>
                  <option value="MONTHLY">Mensalidade</option>
                </select>
              </label>
              <label>
                Validade
                <input name="validUntil" type="date" />
              </label>
              <label className="commercial-notes">
                Condições e observações
                <textarea name="notes" rows={2} />
              </label>
              <button className="primary-button" type="submit">
                Criar proposta
              </button>
            </form>
          )}
          <div className="table-wrap section-gap">
            <table>
              <thead>
                <tr>
                  <th>Criada em</th>
                  <th>Condição</th>
                  <th>Primeira cobrança</th>
                  <th>Status</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {lead.proposals?.map((proposal) => (
                  <tr key={proposal.id}>
                    <td>
                      {new Date(proposal.createdAt).toLocaleString('pt-BR')}
                    </td>
                    <td>
                      {formatMoney(proposal.amountInCents)}
                      {proposal.billingCycle === 'MONTHLY' ? '/mês' : ''}
                    </td>
                    <td>{formatMoney(proposal.firstChargeAmountInCents)}</td>
                    <td>
                      <span className="badge">{proposal.status}</span>
                    </td>
                    <td>
                      {canWrite &&
                        ['DRAFT', 'SENT'].includes(proposal.status) && (
                          <div className="actions">
                            <button
                              className="secondary-button"
                              onClick={() => void sendProposal(proposal.id)}
                              type="button"
                            >
                              Enviar WhatsApp
                            </button>
                            <button
                              className="primary-button"
                              onClick={() => void acceptProposal(proposal.id)}
                              type="button"
                            >
                              Registrar aceite
                            </button>
                          </div>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!lead.proposals?.length && (
              <div className="empty-state compact-empty">
                Nenhuma proposta criada.
              </div>
            )}
          </div>
          {lead.sales?.map((sale) => (
            <div className="sale-summary" key={sale.id}>
              <span>
                <strong>
                  Venda de {formatMoney(sale.firstChargeAmountInCents)}
                </strong>
                <small>
                  {new Date(sale.soldAt).toLocaleString('pt-BR')} · pagamento{' '}
                  {sale.paymentStatus}
                </small>
              </span>
              {canWrite && sale.paymentStatus !== 'PAID' && (
                <button
                  className="primary-button"
                  onClick={() => void markSalePaid(sale.id)}
                  type="button"
                >
                  Confirmar pagamento
                </button>
              )}
            </div>
          ))}
        </article>
        <article className="panel full-span">
          <h2>Documentos para onboarding</h2>
          <p className="muted">
            Documentos recebidos ficam preparados para classificação e OCR em
            uma etapa futura.
          </p>
          <div className="checklist-summary section-gap">
            <span>
              <strong>{checklistProgress}% concluído</strong>
              <small>
                {completedRequired} de {requiredRequirements.length} documentos
                obrigatórios recebidos
              </small>
            </span>
            <progress max={100} value={checklistProgress} />
          </div>
          <div className="checklist-items section-gap">
            {requirements.map((requirement) => {
              const documents =
                lead.documents?.filter(
                  (document) => document.requirement?.id === requirement.id,
                ) ?? [];
              const satisfied = documents.some(
                (document) => document.status !== 'REJECTED',
              );
              const validated = documents.some(
                (document) => document.status === 'VALIDATED',
              );
              return (
                <div className="checklist-item" key={requirement.id}>
                  <span aria-hidden="true">
                    {validated ? '✓' : satisfied ? '●' : '○'}
                  </span>
                  <div>
                    <strong>{requirement.name}</strong>
                    <small>
                      {requirement.isRequired ? 'Obrigatório' : 'Opcional'}
                      {requirement.ocrEnabled ? ' · candidato a OCR' : ''}
                      {requirement.description
                        ? ` · ${requirement.description}`
                        : ''}
                    </small>
                  </div>
                </div>
              );
            })}
            {!requirements.length && (
              <p className="muted">
                O serviço ainda não possui checklist configurado.
              </p>
            )}
          </div>
          {canWrite && availableMedia.length > 0 && (
            <form className="form-row section-gap" onSubmit={attachDocument}>
              <label>
                Arquivo recebido
                <select name="messageMediaId" required>
                  <option value="">Selecione</option>
                  {availableMedia.map((media) => (
                    <option key={media.id} value={media.id}>
                      {media.fileName ?? media.mimeType}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Item do checklist
                <select name="requirementId">
                  <option value="">Outro documento</option>
                  {requirements.map((requirement) => (
                    <option key={requirement.id} value={requirement.id}>
                      {requirement.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Tipo personalizado, se necessário
                <input name="documentType" placeholder="Outro documento" />
              </label>
              <button className="primary-button" type="submit">
                Classificar documento
              </button>
            </form>
          )}
          <div className="setting-list section-gap">
            {lead.documents?.map((document) => (
              <div key={document.id}>
                <span>
                  <strong>{document.documentType}</strong>
                  <small>
                    {document.messageMedia?.fileName ??
                      document.messageMedia?.mimeType ??
                      'Sem arquivo'}{' '}
                    · OCR {document.ocrStatus}
                  </small>
                </span>
                <div className="actions">
                  <span
                    className={
                      document.status === 'REJECTED' ? 'badge danger' : 'badge'
                    }
                  >
                    {document.status}
                  </span>
                  {canWrite && document.status === 'RECEIVED' && (
                    <>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          void reviewDocument(document.id, 'REJECTED')
                        }
                        type="button"
                      >
                        Rejeitar
                      </button>
                      <button
                        className="primary-button"
                        onClick={() =>
                          void reviewDocument(document.id, 'VALIDATED')
                        }
                        type="button"
                      >
                        Validar
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
          {!lead.documents?.length && (
            <div className="empty-state compact-empty">
              Nenhum documento classificado.
            </div>
          )}
        </article>
        <article className="panel lead-history">
          <h2>Histórico</h2>
          {!lead.history?.length ? (
            <p className="muted">Ainda não há alterações registradas.</p>
          ) : (
            lead.history.map((event) => (
              <div key={event.id}>
                <i />
                <span>
                  <strong>{event.action.replaceAll('_', ' ')}</strong>
                  <small>
                    {new Date(event.createdAt).toLocaleString('pt-BR')}
                  </small>
                </span>
              </div>
            ))
          )}
        </article>
        <article className="panel">
          <h2>Anotações internas</h2>
          <div className="note-list">
            {lead.internalNotes?.map((note) => (
              <blockquote key={note.id}>
                {note.content}
                <small>
                  {new Date(note.createdAt).toLocaleString('pt-BR')}
                </small>
              </blockquote>
            ))}
          </div>
          {canWrite && lead.conversations?.[0] && (
            <form className="form-row" onSubmit={addNote}>
              <input
                name="content"
                placeholder="Adicionar anotação…"
                required
              />
              <button className="primary-button" type="submit">
                Salvar
              </button>
            </form>
          )}
        </article>
        <article className="panel full-span">
          <h2>Reuniões</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data e horário</th>
                  <th>Status</th>
                  <th>Responsável</th>
                </tr>
              </thead>
              <tbody>
                {lead.appointments?.map((appointment) => (
                  <tr key={appointment.id}>
                    <td>
                      {new Intl.DateTimeFormat('pt-BR', {
                        timeZone: appointment.timezone,
                        dateStyle: 'short',
                        timeStyle: 'short',
                      }).format(new Date(appointment.startsAt))}
                    </td>
                    <td>{appointment.status}</td>
                    <td>{appointment.assignedUser?.name ?? 'Não atribuído'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!lead.appointments?.length && (
              <div className="empty-state">Nenhuma reunião agendada.</div>
            )}
          </div>
        </article>
        <article className="panel full-span">
          <h2>Follow-ups</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Status</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {lead.followUps?.map((followUp) => (
                  <tr key={followUp.id}>
                    <td>
                      {new Date(followUp.scheduledAt).toLocaleString('pt-BR')}
                    </td>
                    <td>{followUp.status}</td>
                    <td>{followUp.cancellationReason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </section>
    </>
  );
}

function moneyToCents(value: FormDataEntryValue | null) {
  const normalized = String(value ?? '')
    .trim()
    .replace(/\s/g, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(',', '.');
  return Math.round(Number(normalized) * 100);
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value / 100);
}
