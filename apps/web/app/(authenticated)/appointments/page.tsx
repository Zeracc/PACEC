'use client';

import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import type { Appointment } from '../../../src/lib/types';

const statusLabels = {
  SCHEDULED: 'Agendada',
  COMPLETED: 'Realizada',
  CANCELED: 'Cancelada',
  NO_SHOW: 'Não compareceu',
} as const;

export default function AppointmentsPage() {
  const user = useCurrentUser();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const query = status ? `?status=${status}` : '';
    setAppointments(await api<Appointment[]>(`/appointments${query}`));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [status]);

  async function update(
    id: string,
    action: 'cancel' | 'outcome' | 'reschedule' | 'lost',
    body: unknown,
  ) {
    setError('');
    try {
      await api(`/appointments/${id}/${action}`, {
        method: 'PATCH',
        ...jsonBody(body),
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao atualizar.',
      );
    }
  }

  async function reschedule(appointment: Appointment) {
    const value = window.prompt('Informe o novo horário (AAAA-MM-DD HH:MM):');
    if (!value) return;
    const startsAt = new Date(value.replace(' ', 'T'));
    if (Number.isNaN(startsAt.getTime())) {
      setError('Data e horário inválidos.');
      return;
    }
    await update(appointment.id, 'reschedule', {
      startsAt: startsAt.toISOString(),
    });
  }

  async function markLost(appointment: Appointment) {
    const reason = window.prompt('Informe o motivo da perda:');
    if (!reason?.trim()) return;
    await update(appointment.id, 'lost', { reason });
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Atendimento</p>
          <h1>Agenda de reuniões</h1>
          <p>Horários reservados pelo WhatsApp e pela equipe comercial.</p>
        </div>
        <select
          onChange={(event) => setStatus(event.target.value)}
          value={status}
        >
          <option value="">Todos os status</option>
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Data e horário</th>
                <th>Contato</th>
                <th>Serviço</th>
                <th>Responsável</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {appointments.map((appointment) => {
                const hasStarted =
                  new Date(appointment.startsAt).getTime() <= Date.now();
                return (
                  <tr key={appointment.id}>
                    <td>
                      <strong>
                        {new Intl.DateTimeFormat('pt-BR', {
                          timeZone: appointment.timezone,
                          dateStyle: 'short',
                          timeStyle: 'short',
                        }).format(new Date(appointment.startsAt))}
                      </strong>
                      <small className="block muted">
                        {appointment.timezone}
                      </small>
                    </td>
                    <td>
                      {appointment.contact.name ?? appointment.contact.phone}
                    </td>
                    <td>{appointment.service.name}</td>
                    <td>{appointment.assignedUser?.name ?? 'Não atribuído'}</td>
                    <td>
                      <span
                        className={
                          appointment.status === 'CANCELED' ||
                          appointment.status === 'NO_SHOW'
                            ? 'badge danger'
                            : 'badge'
                        }
                      >
                        {statusLabels[appointment.status]}
                      </span>
                    </td>
                    <td>
                      {appointment.status === 'SCHEDULED' &&
                        user.role !== 'VIEWER' && (
                          <div className="inline-actions">
                            <button
                              className="secondary-button"
                              onClick={() => void reschedule(appointment)}
                            >
                              Reagendar
                            </button>
                            {hasStarted && (
                              <>
                                <button
                                  className="primary-button"
                                  onClick={() =>
                                    void update(appointment.id, 'outcome', {
                                      status: 'COMPLETED',
                                    })
                                  }
                                >
                                  Realizada
                                </button>
                                <button
                                  className="secondary-button"
                                  onClick={() =>
                                    void update(appointment.id, 'outcome', {
                                      status: 'NO_SHOW',
                                    })
                                  }
                                >
                                  Não compareceu
                                </button>
                                <button
                                  className="danger-button"
                                  onClick={() => void markLost(appointment)}
                                >
                                  Perdido
                                </button>
                              </>
                            )}
                            {!hasStarted && (
                              <button
                                className="danger-button"
                                onClick={() =>
                                  void update(appointment.id, 'cancel', {
                                    reason: 'Cancelada pelo painel',
                                  })
                                }
                              >
                                Cancelar
                              </button>
                            )}
                          </div>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!appointments.length && (
            <div className="empty-state">Nenhuma reunião encontrada.</div>
          )}
        </div>
      </section>
    </>
  );
}
