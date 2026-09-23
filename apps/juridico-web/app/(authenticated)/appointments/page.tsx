'use client';

import { Fragment, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import {
  type AppointmentSlot,
  officeNowForInput,
  officeTimeToUtc,
} from '../../../src/lib/reschedule';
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
  // Remarcar abre um cartão na própria linha, com os horários que o
  // escritório tem livres. O campo de data e hora fica ao lado, para o
  // horário combinado fora do expediente — o `window.prompt` antigo aceitava
  // qualquer texto e não mostrava nenhum horário.
  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [slotsBusy, setSlotsBusy] = useState(false);
  const [rescheduleError, setRescheduleError] = useState('');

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
      return true;
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao atualizar.',
      );
      return false;
    }
  }

  async function openReschedule(appointment: Appointment) {
    if (reschedulingId === appointment.id) {
      setReschedulingId(null);
      return;
    }
    setReschedulingId(appointment.id);
    setSlots([]);
    setRescheduleError('');
    setSlotsBusy(true);
    try {
      setSlots(
        await api<AppointmentSlot[]>(`/appointments/${appointment.id}/slots`),
      );
    } catch (caught) {
      setRescheduleError(
        caught instanceof Error
          ? caught.message
          : 'Falha ao carregar os horários livres.',
      );
    } finally {
      setSlotsBusy(false);
    }
  }

  async function confirmReschedule(appointment: Appointment, startsAt: string) {
    setRescheduleError('');
    const moved = await update(appointment.id, 'reschedule', { startsAt });
    if (moved) setReschedulingId(null);
  }

  async function rescheduleTyped(
    appointment: Appointment,
    form: HTMLFormElement,
  ) {
    const value = String(new FormData(form).get('startsAt') ?? '');
    const startsAt = officeTimeToUtc(value, appointment.timezone);
    if (!startsAt) {
      setRescheduleError('Informe a data e o horário.');
      return;
    }
    await confirmReschedule(appointment, startsAt.toISOString());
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
                return (
                  <Fragment key={appointment.id}>
                    <tr>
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
                      <td>
                        {appointment.assignedUser?.name ?? 'Não atribuído'}
                      </td>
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
                                onClick={() => void openReschedule(appointment)}
                              >
                                {reschedulingId === appointment.id
                                  ? 'Fechar'
                                  : 'Reagendar'}
                              </button>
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
                            </div>
                          )}
                      </td>
                    </tr>
                    {reschedulingId === appointment.id && (
                      <tr>
                        <td colSpan={6}>
                          <div className="card">
                            <h3>
                              Reagendar com{' '}
                              {appointment.contact.name ??
                                appointment.contact.phone}
                            </h3>
                            {slotsBusy && <p>Procurando horários livres…</p>}
                            {!slotsBusy && !slots.length && (
                              <p className="muted">
                                Nenhum horário livre nos próximos dias dentro do
                                expediente. Use o campo abaixo para um horário
                                combinado com o cliente.
                              </p>
                            )}
                            {!!slots.length && (
                              <div className="inline-actions">
                                {slots.map((slot) => (
                                  <button
                                    className="secondary-button"
                                    key={slot.startsAt}
                                    onClick={() =>
                                      void confirmReschedule(
                                        appointment,
                                        slot.startsAt,
                                      )
                                    }
                                  >
                                    {slot.title} · {slot.description}
                                  </button>
                                ))}
                              </div>
                            )}
                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                void rescheduleTyped(
                                  appointment,
                                  event.currentTarget,
                                );
                              }}
                            >
                              <label>
                                Outro horário ({appointment.timezone})
                                <input
                                  min={officeNowForInput(
                                    new Date(),
                                    appointment.timezone,
                                  )}
                                  name="startsAt"
                                  required
                                  step={1800}
                                  type="datetime-local"
                                />
                              </label>
                              <button className="secondary-button">
                                Mover para este horário
                              </button>
                            </form>
                            {rescheduleError && (
                              <p className="form-error">{rescheduleError}</p>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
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
