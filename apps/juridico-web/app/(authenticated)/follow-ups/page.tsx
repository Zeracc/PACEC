'use client';

import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import type { FollowUp } from '../../../src/lib/types';

type DeadLetter = {
  id: string;
  attempts: number;
  lastError?: string | null;
  updatedAt: string;
  message?: { content?: string | null; failureCode?: string | null } | null;
};

export default function FollowUpsPage() {
  const user = useCurrentUser();
  const isAdmin = ['OWNER', 'ADMIN'].includes(user.role);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [deadLetters, setDeadLetters] = useState<DeadLetter[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const [jobs, dead] = await Promise.all([
      api<FollowUp[]>(`/follow-ups${status ? `?status=${status}` : ''}`),
      isAdmin ? api<DeadLetter[]>('/dead-letters') : Promise.resolve([]),
    ]);
    setFollowUps(jobs);
    setDeadLetters(dead);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [status]);

  async function retry(id: string) {
    try {
      await api(`/outbox/${id}/retry`, { method: 'POST' });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao reprocessar.',
      );
    }
  }

  async function cancel(id: string) {
    try {
      await api(`/follow-ups/${id}`, {
        method: 'DELETE',
        ...jsonBody({ reason: 'Cancelado pelo painel' }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao cancelar.');
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Automação</p>
          <h1>Acompanhamentos</h1>
          <p>Jobs programados, cancelados e falhas que exigem atenção.</p>
        </div>
        <select
          onChange={(event) => setStatus(event.target.value)}
          value={status}
        >
          <option value="">Todos os status</option>
          {[
            'PENDING',
            'PROCESSING',
            'QUEUED',
            'SENT',
            'CANCELED',
            'FAILED',
          ].map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="panel">
        <h2>Follow-ups</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Contato</th>
                <th>Sequência</th>
                <th>Agendado</th>
                <th>Status</th>
                <th>Resultado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {followUps.map((followUp) => (
                <tr key={followUp.id}>
                  <td>
                    {followUp.conversation?.contact.name ??
                      followUp.lead?.contact.name ??
                      followUp.conversation?.contact.phone ??
                      '—'}
                  </td>
                  <td>{followUp.sequence?.name ?? 'Manual'}</td>
                  <td>
                    {new Date(followUp.scheduledAt).toLocaleString('pt-BR')}
                  </td>
                  <td>
                    <span className="badge">{followUp.status}</span>
                  </td>
                  <td>
                    {followUp.cancellationReason ?? followUp.lastError ?? '—'}
                  </td>
                  <td>
                    {followUp.status === 'PENDING' &&
                      user.role !== 'VIEWER' && (
                        <button
                          className="secondary-button"
                          onClick={() => void cancel(followUp.id)}
                        >
                          Cancelar
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!followUps.length && (
            <div className="empty-state">Nenhum acompanhamento encontrado.</div>
          )}
        </div>
      </section>
      {isAdmin && (
        <section className="panel section-gap">
          <h2>Dead letters</h2>
          {!deadLetters.length ? (
            <p className="muted">Nenhuma mensagem em falha permanente.</p>
          ) : (
            deadLetters.map((item) => (
              <div className="dead-letter" key={item.id}>
                <div>
                  <strong>
                    {item.message?.content ?? 'Mensagem indisponível'}
                  </strong>
                  <small>
                    {item.message?.failureCode ?? item.lastError} ·{' '}
                    {item.attempts} tentativas
                  </small>
                </div>
                <button
                  className="secondary-button"
                  onClick={() => void retry(item.id)}
                >
                  Reprocessar
                </button>
              </div>
            ))
          )}
        </section>
      )}
    </>
  );
}
