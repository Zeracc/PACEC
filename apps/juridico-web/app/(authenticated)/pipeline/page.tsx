'use client';

import Link from 'next/link';
import {
  type DragEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { Icon } from '../../../src/components/icons';
import { api, jsonBody } from '../../../src/lib/api';
import { getLeadStatus } from '../../../src/lib/display-labels';
import { leadConversationHref } from '../../../src/lib/lead-links';
import {
  canMoveLeadToStage,
  defaultPipelineViewPreferences,
  isStageInScope,
  LOST_STAGE_NAME,
  parsePipelineViewPreferences,
  PIPELINE_VIEW_STORAGE_KEY,
  type PipelineStageScope,
  type PipelineViewPreferences,
} from '../../../src/lib/pipeline-board';
import type { Lead, Pipeline, User } from '../../../src/lib/types';

type LeadResult = { items: Lead[]; total: number };
type PipelineStage = Pipeline['stages'][number];

const scopeOptions: Array<{ value: PipelineStageScope; label: string }> = [
  { value: 'open', label: 'Abertas' },
  { value: 'closed', label: 'Encerradas' },
  { value: 'all', label: 'Todas' },
];

export default function PipelinePage() {
  const user = useCurrentUser();
  const canWrite = user.role !== 'VIEWER';
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadTotal, setLeadTotal] = useState(0);
  const [users, setUsers] = useState<User[]>([]);
  const [services, setServices] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [filters, setFilters] = useState({ ownerId: '', serviceId: '' });
  const [error, setError] = useState('');
  const [preferences, setPreferences] = useState<PipelineViewPreferences>(
    defaultPipelineViewPreferences,
  );
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [draggingLeadId, setDraggingLeadId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [canScrollPrevious, setCanScrollPrevious] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const kanbanRef = useRef<HTMLElement>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    scrollLeft: number;
  } | null>(null);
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
    setLeadTotal(result.total);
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

  // Tipo de etapa e etapas ocultas são preferência deste navegador, no mesmo
  // padrão do tema e da sidebar.
  useEffect(() => {
    setPreferences(
      parsePipelineViewPreferences(
        localStorage.getItem(PIPELINE_VIEW_STORAGE_KEY),
      ),
    );
    setPreferencesLoaded(true);
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    localStorage.setItem(
      PIPELINE_VIEW_STORAGE_KEY,
      JSON.stringify(preferences),
    );
  }, [preferences, preferencesLoaded]);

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

  // Sem lista de dependências de propósito: tipo de etapa, etapas ocultas e
  // filtros mudam a largura do quadro. Os setters ignoram valor igual.
  useEffect(() => {
    updateScrollEdges();
    window.addEventListener('resize', updateScrollEdges);
    return () => window.removeEventListener('resize', updateScrollEdges);
  });

  const pipeline = pipelines[0];
  const stages = pipeline?.stages ?? [];
  const leadsByStage = new Map<string, Lead[]>();
  for (const lead of leads) {
    const stageLeads = leadsByStage.get(lead.pipelineStageId);
    if (stageLeads) stageLeads.push(lead);
    else leadsByStage.set(lead.pipelineStageId, [lead]);
  }
  const leadsInStage = (stageId: string) => leadsByStage.get(stageId) ?? [];
  const closedLeadCount = stages
    .filter((stage) => stage.isFinal)
    .reduce((sum, stage) => sum + leadsInStage(stage.id).length, 0);
  const scopeCounts: Record<PipelineStageScope, number> = {
    open: leads.length - closedLeadCount,
    closed: closedLeadCount,
    all: leads.length,
  };
  const scopedStages = stages.filter((stage) =>
    isStageInScope(stage, preferences.scope),
  );
  const visibleStages = scopedStages.filter(
    (stage) => !preferences.hiddenStageIds.includes(stage.id),
  );
  const hiddenInScope = scopedStages.length - visibleStages.length;
  const visibleLeadCount = visibleStages.reduce(
    (sum, stage) => sum + leadsInStage(stage.id).length,
    0,
  );
  const draggingLead = leads.find((lead) => lead.id === draggingLeadId);
  // Etapas de encerramento fora do quadro viram áreas de soltar durante o
  // arraste, para concluir ou perder sem precisar exibir essas colunas.
  const dropZoneStages = draggingLead
    ? stages.filter(
        (stage) =>
          stage.isFinal &&
          !visibleStages.some((visible) => visible.id === stage.id),
      )
    : [];
  const activeFilterCount =
    Number(Boolean(filters.serviceId)) + Number(Boolean(filters.ownerId));

  function updateScrollEdges() {
    const kanban = kanbanRef.current;
    if (!kanban) return;
    setCanScrollPrevious(kanban.scrollLeft > 4);
    setCanScrollNext(
      kanban.scrollLeft + kanban.clientWidth < kanban.scrollWidth - 4,
    );
  }

  function canDropOn(stage: PipelineStage) {
    return Boolean(
      canWrite &&
      draggingLead &&
      canMoveLeadToStage(stages, draggingLead.pipelineStageId, stage),
    );
  }

  function startLeadDrag(event: DragEvent<HTMLElement>, leadId: string) {
    event.dataTransfer.setData('text/lead-id', leadId);
    event.dataTransfer.effectAllowed = 'move';
    // Mudar o DOM dentro do dragstart pode cancelar o arraste no Chromium;
    // os destaques entram no quadro seguinte.
    window.setTimeout(() => setDraggingLeadId(leadId), 0);
  }

  function endLeadDrag() {
    setDraggingLeadId(null);
    setDropTargetId(null);
  }

  function dragOverStage(event: DragEvent<HTMLElement>, stage: PipelineStage) {
    if (!canDropOn(stage)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTargetId(stage.id);
  }

  function dragLeaveStage(event: DragEvent<HTMLElement>, stageId: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setDropTargetId((current) => (current === stageId ? null : current));
  }

  async function drop(event: DragEvent<HTMLElement>, stage: PipelineStage) {
    event.preventDefault();
    const leadId = draggingLeadId ?? event.dataTransfer.getData('text/lead-id');
    endLeadDrag();
    const lead = leads.find((item) => item.id === leadId);
    if (
      !canWrite ||
      !lead ||
      !canMoveLeadToStage(stages, lead.pipelineStageId, stage)
    ) {
      return;
    }
    const original = leads;
    setLeads((current) =>
      current.map((item) =>
        item.id === leadId
          ? {
              ...item,
              pipelineStageId: stage.id,
              pipelineStage: { ...item.pipelineStage, id: stage.id },
            }
          : item,
      ),
    );
    try {
      await api(`/leads/${leadId}/stage`, {
        method: 'PATCH',
        ...jsonBody({ pipelineStageId: stage.id }),
      });
      await load();
    } catch (caught) {
      setLeads(original);
      setError(
        caught instanceof Error ? caught.message : 'Transição inválida.',
      );
    }
  }

  function autoScrollWhileDragging(event: DragEvent<HTMLElement>) {
    const kanban = kanbanRef.current;
    if (!kanban || !draggingLeadId) return;
    const bounds = kanban.getBoundingClientRect();
    const edge = Math.min(120, bounds.width / 4);
    if (event.clientX < bounds.left + edge) kanban.scrollBy({ left: -24 });
    else if (event.clientX > bounds.right - edge) {
      kanban.scrollBy({ left: 24 });
    }
  }

  function startPan(event: PointerEvent<HTMLElement>) {
    const kanban = kanbanRef.current;
    if (!kanban || event.pointerType !== 'mouse' || event.button !== 0) return;
    // Cards e controles mantêm o próprio comportamento (abrir, arrastar).
    if ((event.target as HTMLElement).closest('a, button, input, label')) {
      return;
    }
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollLeft: kanban.scrollLeft,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  }

  function movePan(event: PointerEvent<HTMLElement>) {
    const pan = panRef.current;
    const kanban = kanbanRef.current;
    if (!pan || !kanban || pan.pointerId !== event.pointerId) return;
    kanban.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
  }

  function endPan(event: PointerEvent<HTMLElement>) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panRef.current = null;
    setPanning(false);
  }

  function scrollToStage(stageId: string) {
    const kanban = kanbanRef.current;
    const column = kanban?.querySelector<HTMLElement>(
      `[data-stage-id="${stageId}"]`,
    );
    if (!kanban || !column) return;
    kanban.scrollTo({
      left:
        kanban.scrollLeft +
        column.getBoundingClientRect().left -
        kanban.getBoundingClientRect().left -
        8,
      behavior: 'smooth',
    });
  }

  function changeScope(scope: PipelineStageScope) {
    setPreferences((current) => ({ ...current, scope }));
    kanbanRef.current?.scrollTo({ left: 0 });
  }

  function toggleStageHidden(stageId: string) {
    setPreferences((current) => ({
      ...current,
      hiddenStageIds: current.hiddenStageIds.includes(stageId)
        ? current.hiddenStageIds.filter((id) => id !== stageId)
        : [...current.hiddenStageIds, stageId],
    }));
  }

  function showAllStages() {
    setPreferences((current) => ({ ...current, hiddenStageIds: [] }));
  }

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

  function dropZoneHint(stage: PipelineStage) {
    if (canDropOn(stage)) return 'Solte aqui para mover';
    if (stage.id === draggingLead?.pipelineStageId) return 'Etapa atual';
    const previous = stages.find(
      (item) => item.position === stage.position - 1,
    );
    return previous
      ? `Disponível a partir de ${previous.name}`
      : 'Movimento não permitido';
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
          <span className="pipeline-summary-icon">
            <Icon name="trendingUp" size={20} />
          </span>
          <div>
            <strong>{visibleLeadCount} oportunidades</strong>
            <small>
              {visibleStages.length} de {stages.length} etapas visíveis
            </small>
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
      {pipeline && (
        <section className="pipeline-board-controls">
          <div
            aria-label="Tipo de etapa"
            className="pipeline-scope"
            role="group"
          >
            {scopeOptions.map((option) => (
              <button
                aria-pressed={preferences.scope === option.value}
                key={option.value}
                onClick={() => changeScope(option.value)}
                type="button"
              >
                {option.label}
                <span>{scopeCounts[option.value]}</span>
              </button>
            ))}
          </div>
          <nav aria-label="Ir para etapa" className="pipeline-stage-chips">
            {visibleStages.map((stage) => (
              <button
                className={`pipeline-stage-chip kanban-column-tone-${(stage.position - 1) % 5}`}
                key={stage.id}
                onClick={() => scrollToStage(stage.id)}
                type="button"
              >
                <i aria-hidden="true" />
                {stage.name}
                <b>{leadsInStage(stage.id).length}</b>
              </button>
            ))}
          </nav>
          <details className="pipeline-stage-menu">
            <summary>
              Etapas
              {hiddenInScope > 0 && <span>{hiddenInScope} oculta(s)</span>}
            </summary>
            <div>
              {scopedStages.map((stage) => (
                <label className="check" key={stage.id}>
                  <input
                    checked={!preferences.hiddenStageIds.includes(stage.id)}
                    onChange={() => toggleStageHidden(stage.id)}
                    type="checkbox"
                  />
                  <span>{stage.name}</span>
                  <small>{leadsInStage(stage.id).length}</small>
                </label>
              ))}
              {preferences.hiddenStageIds.length > 0 && (
                <button
                  className="filter-clear"
                  onClick={showAllStages}
                  type="button"
                >
                  Mostrar todas as etapas
                </button>
              )}
            </div>
          </details>
          <p className="pipeline-board-hint">
            Arraste o fundo do quadro para navegar entre as etapas.
            {leadTotal > leads.length &&
              ` Exibindo ${leads.length} de ${leadTotal} oportunidades; use os filtros para refinar.`}
          </p>
        </section>
      )}
      {!pipeline ? (
        <div className="empty-state">Nenhum pipeline configurado.</div>
      ) : !visibleStages.length ? (
        <div className="empty-state">
          Nenhuma etapa visível neste tipo.{' '}
          <button
            className="filter-clear"
            onClick={showAllStages}
            type="button"
          >
            Mostrar todas as etapas
          </button>
        </div>
      ) : (
        <div className="kanban-navigation-frame">
          <button
            aria-label="Ver etapas anteriores"
            className="kanban-edge-navigation kanban-edge-navigation-previous"
            data-hidden={!canScrollPrevious}
            onClick={() => handleStageNavigationClick('previous')}
            onDragOver={() =>
              draggingLeadId && kanbanRef.current?.scrollBy({ left: -24 })
            }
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
          <section
            className={`kanban section-gap${panning ? ' is-panning' : ''}`}
            onDragOver={autoScrollWhileDragging}
            onPointerCancel={endPan}
            onPointerDown={startPan}
            onPointerMove={movePan}
            onPointerUp={endPan}
            onScroll={updateScrollEdges}
            ref={kanbanRef}
          >
            {visibleStages.map((stage) => {
              const stageLeads = leadsInStage(stage.id);
              const dropState = !draggingLead
                ? ''
                : dropTargetId === stage.id
                  ? ' is-drop-over'
                  : canDropOn(stage)
                    ? ' is-drop-allowed'
                    : stage.id === draggingLead.pipelineStageId
                      ? ''
                      : ' is-drop-blocked';
              return (
                <article
                  className={`kanban-column kanban-column-tone-${(stage.position - 1) % 5}${dropState}`}
                  data-stage-id={stage.id}
                  key={stage.id}
                  onDragLeave={(event) => dragLeaveStage(event, stage.id)}
                  onDragOver={(event) => dragOverStage(event, stage)}
                  onDrop={(event) => void drop(event, stage)}
                >
                  <header>
                    <div>
                      <small>Etapa {stage.position}</small>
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
                          href={leadConversationHref(lead.id)}
                          key={lead.id}
                          onDragEnd={endLeadDrag}
                          onDragStart={(event) => startLeadDrag(event, lead.id)}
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
            data-hidden={!canScrollNext}
            onClick={() => handleStageNavigationClick('next')}
            onDragOver={() =>
              draggingLeadId && kanbanRef.current?.scrollBy({ left: 24 })
            }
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
      {dropZoneStages.length > 0 && (
        <div
          aria-label="Encerrar oportunidade"
          className="pipeline-drop-zones"
          role="group"
        >
          {dropZoneStages.map((stage) => {
            const allowed = canDropOn(stage);
            return (
              <div
                className={`pipeline-drop-zone${stage.name === LOST_STAGE_NAME ? ' is-lost' : ''}${!allowed ? ' is-blocked' : dropTargetId === stage.id ? ' is-over' : ''}`}
                key={stage.id}
                onDragLeave={(event) => dragLeaveStage(event, stage.id)}
                onDragOver={(event) => dragOverStage(event, stage)}
                onDrop={(event) => void drop(event, stage)}
              >
                <strong>{stage.name}</strong>
                <small>{dropZoneHint(stage)}</small>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
