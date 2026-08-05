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

  if (!lead) {
    return (
      <div className="empty-state">{error || <span className="spinner" />}</div>
    );
  }

  const answers = lead.qualification?.answers ?? {};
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
