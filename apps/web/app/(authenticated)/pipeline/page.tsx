'use client';

import Link from 'next/link';
import { type DragEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import type { Lead, Pipeline, User } from '../../../src/lib/types';

type LeadResult = { items: Lead[]; total: number };

export default function PipelinePage() {
  const user = useCurrentUser();
  const canWrite = user.role !== 'VIEWER';
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [services, setServices] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [filters, setFilters] = useState({ ownerId: '', serviceId: '' });
  const [error, setError] = useState('');

  async function load() {
    const query = new URLSearchParams({
      pageSize: '100',
      ...(filters.ownerId ? { ownerId: filters.ownerId } : {}),
      ...(filters.serviceId ? { serviceId: filters.serviceId } : {}),
    });
    const [nextPipelines, result, nextUsers, nextServices] = await Promise.all([
      api<Pipeline[]>('/pipelines'),
      api<LeadResult>(`/leads?${query}`),
      api<User[]>('/users').catch(() => []),
      api<Array<{ id: string; name: string }>>('/services'),
    ]);
    setPipelines(nextPipelines);
    setLeads(result.items);
    setUsers(nextUsers);
    setServices(nextServices);
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, [filters]);

  async function drop(event: DragEvent, pipelineStageId: string) {
    event.preventDefault();
    if (!canWrite) return;
    const leadId = event.dataTransfer.getData('text/lead-id');
    const original = leads;
    setLeads((current) =>
      current.map((lead) =>
        lead.id === leadId
          ? {
              ...lead,
              pipelineStageId,
              pipelineStage: { ...lead.pipelineStage, id: pipelineStageId },
            }
          : lead,
      ),
    );
    try {
      await api(`/leads/${leadId}/stage`, {
        method: 'PATCH',
        ...jsonBody({ pipelineStageId }),
      });
      await load();
    } catch (caught) {
      setLeads(original);
      setError(
        caught instanceof Error ? caught.message : 'Transição inválida.',
      );
    }
  }

  const pipeline = pipelines[0];
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Funil comercial</p>
          <h1>{pipeline?.name ?? 'Pipeline'}</h1>
          <p>Arraste oportunidades entre etapas para registrar o avanço.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <div className="toolbar">
        <select
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              serviceId: event.target.value,
            }))
          }
          value={filters.serviceId}
        >
          <option value="">Todos os serviços</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
        </select>
        {!!users.length && (
          <select
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                ownerId: event.target.value,
              }))
            }
            value={filters.ownerId}
          >
            <option value="">Todos os responsáveis</option>
            {users.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {!pipeline ? (
        <div className="empty-state">Nenhum pipeline configurado.</div>
      ) : (
        <section className="kanban section-gap">
          {pipeline.stages.map((stage) => {
            const stageLeads = leads.filter(
              (lead) => lead.pipelineStageId === stage.id,
            );
            return (
              <article
                className="kanban-column"
                key={stage.id}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => void drop(event, stage.id)}
              >
                <header>
                  <strong>{stage.name}</strong>
                  <span>{stageLeads.length}</span>
                </header>
                <div>
                  {stageLeads.map((lead) => (
                    <Link
                      className="lead-card"
                      draggable={canWrite}
                      href={`/leads/${lead.id}`}
                      key={lead.id}
                      onDragStart={(event) =>
                        event.dataTransfer.setData('text/lead-id', lead.id)
                      }
                    >
                      <strong>{lead.contact.name ?? lead.contact.phone}</strong>
                      <small>{lead.service?.name ?? 'Sem serviço'}</small>
                      <div>
                        <span>{lead.owner?.name ?? 'Não atribuído'}</span>
                        <span>{lead.status}</span>
                      </div>
                    </Link>
                  ))}
                  {!stageLeads.length && (
                    <p className="column-empty">Solte um lead aqui</p>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </>
  );
}
