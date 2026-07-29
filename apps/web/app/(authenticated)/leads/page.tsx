'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import type { Lead, Pipeline, User } from '../../../src/lib/types';

type LeadResult = {
  items: Lead[];
  total: number;
  page: number;
  pages: number;
};

export default function LeadsPage() {
  const currentUser = useCurrentUser();
  const canWrite = currentUser.role !== 'VIEWER';
  const [result, setResult] = useState<LeadResult | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [services, setServices] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [query, setQuery] = useState({
    search: '',
    status: '',
    serviceId: '',
    pipelineStageId: '',
    ownerId: '',
    automationActive: '',
    page: 1,
  });
  const [error, setError] = useState('');

  async function load() {
    const parameters = new URLSearchParams({
      page: String(query.page),
      ...(query.search ? { search: query.search } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      ...(query.pipelineStageId
        ? { pipelineStageId: query.pipelineStageId }
        : {}),
      ...(query.ownerId ? { ownerId: query.ownerId } : {}),
      ...(query.automationActive
        ? { automationActive: query.automationActive }
        : {}),
    });
    const [leads, nextPipelines, nextUsers, nextServices] = await Promise.all([
      api<LeadResult>(`/leads?${parameters}`),
      api<Pipeline[]>('/pipelines'),
      api<User[]>('/users').catch(() => []),
      api<Array<{ id: string; name: string }>>('/services'),
    ]);
    setResult(leads);
    setPipelines(nextPipelines);
    setUsers(nextUsers.filter((user) => user.role !== 'VIEWER'));
    setServices(nextServices);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [query]);

  async function patch(id: string, path: string, body: unknown) {
    try {
      await api(`/leads/${id}/${path}`, {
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

  const stages = pipelines.flatMap((pipeline) => pipeline.stages);
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">CRM</p>
          <h1>Leads</h1>
          <p>Consulte, filtre e atualize as oportunidades comerciais.</p>
        </div>
        <span className="badge">{result?.total ?? 0} oportunidades</span>
      </header>
      <div className="toolbar">
        <input
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              search: event.target.value,
              page: 1,
            }))
          }
          placeholder="Buscar nome ou telefone"
          value={query.search}
        />
        <select
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              status: event.target.value,
              page: 1,
            }))
          }
          value={query.status}
        >
          <option value="">Todos os status</option>
          {['NEW', 'QUALIFYING', 'QUALIFIED', 'NURTURING', 'WON', 'LOST'].map(
            (status) => (
              <option key={status}>{status}</option>
            ),
          )}
        </select>
        <select
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              serviceId: event.target.value,
              page: 1,
            }))
          }
          value={query.serviceId}
        >
          <option value="">Todos os serviços</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
        </select>
        <select
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              pipelineStageId: event.target.value,
              page: 1,
            }))
          }
          value={query.pipelineStageId}
        >
          <option value="">Todas as etapas</option>
          {pipelines.flatMap((pipeline) =>
            pipeline.stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name}
              </option>
            )),
          )}
        </select>
        <select
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              ownerId: event.target.value,
              page: 1,
            }))
          }
          value={query.ownerId}
        >
          <option value="">Todos os responsáveis</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name}
            </option>
          ))}
        </select>
        <select
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              automationActive: event.target.value,
              page: 1,
            }))
          }
          value={query.automationActive}
        >
          <option value="">Toda automação</option>
          <option value="true">Ativa</option>
          <option value="false">Pausada</option>
        </select>
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="table-wrap lead-table">
        <table>
          <thead>
            <tr>
              <th>Contato</th>
              <th>Serviço</th>
              <th>Etapa</th>
              <th>Responsável</th>
              <th>Status</th>
              <th>Automação</th>
              <th>Próxima ação</th>
            </tr>
          </thead>
          <tbody>
            {result?.items.map((lead) => (
              <tr key={lead.id}>
                <td>
                  <Link className="table-link" href={`/leads/${lead.id}`}>
                    <strong>{lead.contact.name ?? 'Sem nome'}</strong>
                    <small>{lead.contact.phone}</small>
                  </Link>
                </td>
                <td>{lead.service?.name ?? '—'}</td>
                <td>
                  {canWrite ? (
                    <select
                      onChange={(event) =>
                        void patch(lead.id, 'stage', {
                          pipelineStageId: event.target.value,
                        })
                      }
                      value={lead.pipelineStageId}
                    >
                      {stages.map((stage) => (
                        <option key={stage.id} value={stage.id}>
                          {stage.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    lead.pipelineStage.name
                  )}
                </td>
                <td>
                  {canWrite ? (
                    <select
                      onChange={(event) =>
                        void patch(lead.id, 'owner', {
                          ownerId: event.target.value || undefined,
                        })
                      }
                      value={lead.ownerId ?? ''}
                    >
                      <option value="">Não atribuído</option>
                      {users.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    (lead.owner?.name ?? 'Não atribuído')
                  )}
                </td>
                <td>
                  <span
                    className={
                      lead.status === 'LOST'
                        ? 'badge danger'
                        : lead.status === 'WON'
                          ? 'badge'
                          : 'badge warning'
                    }
                  >
                    {lead.status}
                  </span>
                </td>
                <td>{lead.automationActive ? 'Ativa' : 'Pausada'}</td>
                <td>
                  {lead.nextActionAt
                    ? new Date(lead.nextActionAt).toLocaleString('pt-BR')
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!result?.items.length && (
          <div className="empty-state">Nenhum lead encontrado.</div>
        )}
      </div>
      {!!result?.pages && result.pages > 1 && (
        <div className="pagination">
          <button
            className="secondary-button"
            disabled={query.page <= 1}
            onClick={() =>
              setQuery((current) => ({ ...current, page: current.page - 1 }))
            }
          >
            Anterior
          </button>
          <span>
            Página {query.page} de {result.pages}
          </span>
          <button
            className="secondary-button"
            disabled={query.page >= result.pages}
            onClick={() =>
              setQuery((current) => ({ ...current, page: current.page + 1 }))
            }
          >
            Próxima
          </button>
        </div>
      )}
    </>
  );
}
