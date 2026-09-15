'use client';

import Link from 'next/link';
import { type DragEvent, useEffect, useRef, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import { getLeadStatus } from '../../../src/lib/display-labels';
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
  const kanbanRef = useRef<HTMLElement>(null);
  const stageScrollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const stageScrollDelayRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const longPressRef = useRef(false);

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
    const refresh = window.setInterval(
      () => void load().catch(() => undefined),
      15_000,
    );
    return () => window.clearInterval(refresh);
  }, [filters]);

  useEffect(
    () => () => {
      if (stageScrollIntervalRef.current) {
        clearInterval(stageScrollIntervalRef.current);
      }
      if (stageScrollDelayRef.current) {
        clearTimeout(stageScrollDelayRef.current);
      }
    },
    [],
  );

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
  const activeFilterCount =
    Number(Boolean(filters.serviceId)) + Number(Boolean(filters.ownerId));

  function navigateStages(direction: 'previous' | 'next') {
    const kanban = kanbanRef.current;
    if (!kanban) return;
    const firstColumn = kanban.querySelector<HTMLElement>('.kanban-column');
    const amount = (firstColumn?.offsetWidth ?? 300) + 15;
    kanban.scrollBy({
      left: direction === 'next' ? amount : -amount,
      behavior: 'smooth',
    });
  }

  function stopContinuousStageScroll(cancelled = false) {
    if (stageScrollDelayRef.current) {
      clearTimeout(stageScrollDelayRef.current);
      stageScrollDelayRef.current = null;
    }
    if (stageScrollIntervalRef.current) {
      clearInterval(stageScrollIntervalRef.current);
      stageScrollIntervalRef.current = null;
    }
    if (cancelled) longPressRef.current = false;
  }

  function startContinuousStageScroll(direction: 'previous' | 'next') {
    stopContinuousStageScroll(true);
    stageScrollDelayRef.current = setTimeout(() => {
      longPressRef.current = true;
      stageScrollIntervalRef.current = setInterval(() => {
        kanbanRef.current?.scrollBy({
          left: direction === 'next' ? 28 : -28,
        });
      }, 32);
    }, 280);
  }

  function handleStageNavigationClick(direction: 'previous' | 'next') {
    if (longPressRef.current) {
      longPressRef.current = false;
      return;
    }
    navigateStages(direction);
  }

  return (
    <div className="pipeline-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Funil comercial</p>
          <h1>{pipeline?.name ?? 'Pipeline'}</h1>
          <p>Arraste oportunidades entre etapas para registrar o avanço.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="pipeline-toolbar">
        <div className="pipeline-summary">
          <span className="pipeline-summary-icon">↗</span>
          <div>
            <strong>{leads.length} oportunidades</strong>
            <small>{pipeline?.stages.length ?? 0} etapas no funil</small>
          </div>
        </div>
        <div className="pipeline-filters">
          <label>
            Serviço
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
          </label>
          {!!users.length && (
            <label>
              Responsável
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
            </label>
          )}
          {activeFilterCount > 0 && (
            <button
              className="filter-clear"
              onClick={() => setFilters({ ownerId: '', serviceId: '' })}
              type="button"
            >
              Limpar {activeFilterCount} filtro(s)
            </button>
          )}
        </div>
      </section>
      {!pipeline ? (
        <div className="empty-state">Nenhum pipeline configurado.</div>
      ) : (
        <div className="kanban-navigation-frame">
          <button
            aria-label="Ver etapas anteriores"
            className="kanban-edge-navigation kanban-edge-navigation-previous"
            onClick={() => handleStageNavigationClick('previous')}
            onPointerCancel={() => stopContinuousStageScroll(true)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              startContinuousStageScroll('previous');
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
              stopContinuousStageScroll();
            }}
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path
                d="m15 5-7 7 7 7"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
              />
            </svg>
          </button>
          <section className="kanban section-gap" ref={kanbanRef}>
            {pipeline.stages.map((stage, stageIndex) => {
              const stageLeads = leads.filter(
                (lead) => lead.pipelineStageId === stage.id,
              );
              return (
                <article
                  className={`kanban-column kanban-column-tone-${stageIndex % 5}`}
                  key={stage.id}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => void drop(event, stage.id)}
                >
                  <header>
                    <div>
                      <small>Etapa {stageIndex + 1}</small>
                      <strong>{stage.name}</strong>
                    </div>
                    <span aria-label={`${stageLeads.length} oportunidades`}>
                      {stageLeads.length}
                    </span>
                  </header>
                  <div>
                    {stageLeads.map((lead) => {
                      const status = getLeadStatus(lead.status);
                      const leadName = lead.contact.name ?? lead.contact.phone;
                      return (
                        <Link
                          className="lead-card"
                          draggable={canWrite}
                          href={`/leads/${lead.id}`}
                          key={lead.id}
                          onDragStart={(event) =>
                            event.dataTransfer.setData('text/lead-id', lead.id)
                          }
                        >
                          <div className="lead-card-heading">
                            <span className="lead-card-avatar">
                              {leadName[0]?.toUpperCase()}
                            </span>
                            <span>
                              <strong>{leadName}</strong>
                              <small>{lead.contact.phone}</small>
                            </span>
                          </div>
                          <span className="lead-service-tag">
                            {lead.service?.name ?? 'Serviço não definido'}
                          </span>
                          <div className="lead-card-footer">
                            <span className="lead-owner">
                              <i />
                              {lead.owner?.name ?? 'Não atribuído'}
                            </span>
                            <span
                              className={`status-tag status-${status.tone}`}
                            >
                              {status.label}
                            </span>
                          </div>
                        </Link>
                      );
                    })}
                    {!stageLeads.length && (
                      <p className="column-empty">Solte um lead aqui</p>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
          <button
            aria-label="Ver próximas etapas"
            className="kanban-edge-navigation kanban-edge-navigation-next"
            onClick={() => handleStageNavigationClick('next')}
            onPointerCancel={() => stopContinuousStageScroll(true)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              startContinuousStageScroll('next');
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
              stopContinuousStageScroll();
            }}
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path
                d="m9 5 7 7-7 7"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
              />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
