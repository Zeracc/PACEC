'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { Icon } from '../../../src/components/icons';
import { api } from '../../../src/lib/api';
import { getLeadStatus } from '../../../src/lib/display-labels';

type Summary = {
  newLeads: number;
  qualifiedLeads: number;
  awaitingHuman: number;
  awaitingReturn: number;
  unansweredConversations: number;
  wonLeads: number;
  lostLeads: number;
  /** Processos judiciais sem consulta concluída no prazo abaixo. */
  processosSemConsulta: number;
  diasSemConsulta: number;
  updatedAt: string;
};

type Funnel = {
  total: number;
  conversionRate: number;
  statuses: Array<{ status: string; _count: { _all: number } }>;
  stages: Array<{ id: string; name: string; count: number }>;
  lossReasons: Array<{
    lostReason: string | null;
    _count: { _all: number };
  }>;
};

type ResponseTime = {
  userId: string | null;
  userName: string | null;
  responses: number;
  averageSeconds: number | null;
  overLimit: number;
};

type OperationalMetrics = {
  /** Envios do Jurídico por situação, nos últimos 30 dias. */
  entregas: Record<string, number>;
  recebidasEm24h: number;
  falhasDeEnvio: number;
  enviosIncertos: number;
  scheduledAppointments: number;
  waitingHuman: number;
  collectedAt: string;
};

type SituacaoDeEnvio =
  | 'PENDING'
  | 'SENDING'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'READ'
  | 'UNKNOWN'
  | 'FAILED'
  | 'BLOCKED'
  | 'CANCELED';

const statusChartColors = [
  '#5b8def',
  '#8b6fd6',
  '#e5a43b',
  '#32a675',
  '#df6262',
  '#4caaa8',
];

// Situações de judicial.deliveries, a fila do worker do Jurídico. READ e
// DELIVERED entram em "Entregues": para a equipe, o que importa é ter chegado.
const enviosChartItems: Array<{
  situacoes: SituacaoDeEnvio[];
  label: string;
  tone: string;
}> = [
  { situacoes: ['PENDING'], label: 'Na fila', tone: 'neutral' },
  { situacoes: ['SENDING'], label: 'Enviando', tone: 'info' },
  {
    situacoes: ['ACCEPTED', 'DELIVERED', 'READ'],
    label: 'Entregues',
    tone: 'success',
  },
  { situacoes: ['UNKNOWN'], label: 'Incertos', tone: 'warning' },
  { situacoes: ['FAILED', 'BLOCKED'], label: 'Falha', tone: 'danger' },
];

function PipelineStageChart({ stages }: { stages: Funnel['stages'] }) {
  const maxValue = Math.max(...stages.map((stage) => stage.count), 1);

  if (!stages.length) {
    return <div className="chart-empty">Sem dados no período selecionado.</div>;
  }

  return (
    <div className="pipeline-stage-chart">
      <div className="chart-scale" aria-hidden="true">
        <span>{maxValue}</span>
        <span>{Math.round(maxValue / 2)}</span>
        <span>0</span>
      </div>
      <div className="chart-plot">
        <i className="chart-grid-line chart-grid-line-top" />
        <i className="chart-grid-line chart-grid-line-middle" />
        <i className="chart-grid-line chart-grid-line-bottom" />
        <div className="stage-bars">
          {stages.map((stage, index) => {
            const height = (stage.count / maxValue) * 100;
            return (
              <div className="stage-bar-column" key={stage.id}>
                <div className="stage-bar-value">{stage.count}</div>
                <div className="stage-bar-rail">
                  <i
                    className={`stage-bar-fill stage-bar-fill-${index % 5}`}
                    style={{ height: `${Math.max(height, 4)}%` }}
                    title={`${stage.name}: ${stage.count} oportunidades`}
                  />
                </div>
                <span title={stage.name}>{stage.name}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StatusDonut({
  statuses,
  total,
}: {
  statuses: Funnel['statuses'];
  total: number;
}) {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const statusTotal =
    statuses.reduce((sum, item) => sum + item._count._all, 0) || total;
  let accumulated = 0;

  return (
    <div className="status-donut-layout">
      <div className="status-donut">
        <svg
          aria-label="Distribuição de leads por status"
          viewBox="0 0 120 120"
        >
          <circle className="donut-track" cx="60" cy="60" r={radius} />
          {statuses.map((item, index) => {
            const length = statusTotal
              ? (item._count._all / statusTotal) * circumference
              : 0;
            const offset = -accumulated;
            accumulated += length;
            return (
              <circle
                className="donut-segment"
                cx="60"
                cy="60"
                key={item.status}
                r={radius}
                stroke={statusChartColors[index % statusChartColors.length]}
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={offset}
              >
                <title>
                  {getLeadStatus(item.status).label}: {item._count._all}
                </title>
              </circle>
            );
          })}
        </svg>
        <span>
          <strong>{total}</strong>
          <small>leads</small>
        </span>
      </div>
      <div className="chart-legend">
        {statuses.map((item, index) => (
          <div key={item.status}>
            <i
              style={{
                background: statusChartColors[index % statusChartColors.length],
              }}
            />
            <span>{getLeadStatus(item.status).label}</span>
            <strong>{item._count._all}</strong>
            <small>
              {statusTotal
                ? ((item._count._all / statusTotal) * 100).toLocaleString(
                    'pt-BR',
                    { maximumFractionDigits: 0 },
                  )
                : 0}
              %
            </small>
          </div>
        ))}
        {!statuses.length && <p className="muted">Sem dados no período.</p>}
      </div>
    </div>
  );
}

function OperationsChart({ metrics }: { metrics: OperationalMetrics | null }) {
  const values = enviosChartItems.map((item) =>
    item.situacoes.reduce(
      (total, situacao) => total + (metrics?.entregas?.[situacao] ?? 0),
      0,
    ),
  );
  const maxValue = Math.max(...values, 1);

  return (
    <div className="operations-chart">
      {enviosChartItems.map((item, index) => {
        const value = values[index] ?? 0;
        return (
          <div className="operations-chart-row" key={item.label}>
            <span>{item.label}</span>
            <div>
              <i
                className={`operation-bar operation-bar-${item.tone}`}
                style={{ width: `${Math.max((value / maxValue) * 100, 2)}%` }}
              />
            </div>
            <strong>{value}</strong>
          </div>
        );
      })}
    </div>
  );
}

export default function DashboardPage() {
  const currentUser = useCurrentUser();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [responseTimes, setResponseTimes] = useState<ResponseTime[]>([]);
  const [operational, setOperational] = useState<OperationalMetrics | null>(
    null,
  );
  const [periodDays, setPeriodDays] = useState(30);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => {
      const to = new Date();
      const from = new Date(to.getTime() - periodDays * 86_400_000);
      const query = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
      });
      setError('');
      return Promise.all([
        api<Summary>(`/dashboard/summary?${query}`),
        api<Funnel>(`/dashboard/funnel?${query}`),
        api<ResponseTime[]>(`/dashboard/response-times?${query}`),
        api<OperationalMetrics>('/dashboard/metrics'),
      ])
        .then(
          ([nextSummary, nextFunnel, nextResponseTimes, nextOperational]) => {
            setSummary(nextSummary);
            setFunnel(nextFunnel);
            setResponseTimes(nextResponseTimes);
            setOperational(nextOperational);
          },
        )
        .catch((caught) =>
          setError(
            caught instanceof Error ? caught.message : 'Falha ao carregar.',
          ),
        );
    };
    void load();
    const refresh = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(refresh);
  }, [periodDays]);

  if (!summary) {
    return (
      <div className="dashboard-loading">
        <span className="spinner" />
        <p>Preparando seus indicadores…</p>
      </div>
    );
  }

  const conversionPercent = (funnel?.conversionRate ?? 0) * 100;
  const firstName = currentUser.name.split(' ')[0];
  const attentionItems = [
    {
      label: 'Conversas aguardando atendimento',
      value: summary.awaitingHuman,
      href: '/conversations',
      tone: 'warning',
    },
    {
      label: 'Conversas sem resposta',
      value: summary.unansweredConversations,
      href: '/conversations',
      tone: 'danger',
    },
    {
      label: `Processos sem consulta há ${summary.diasSemConsulta} dias`,
      value: summary.processosSemConsulta,
      href: '/processes',
      tone: 'neutral',
    },
  ];

  return (
    <div className="dashboard-page">
      <header className="dashboard-topbar">
        <div>
          <p className="eyebrow">Central de desempenho</p>
          <h1>Bom trabalho, {firstName}.</h1>
          <p>Acompanhe vendas, atendimento e operação em um só lugar.</p>
        </div>
        <div className="dashboard-controls">
          <div className="period-switcher" aria-label="Período do dashboard">
            {[7, 30, 90].map((days) => (
              <button
                className={periodDays === days ? 'active' : ''}
                key={days}
                onClick={() => setPeriodDays(days)}
                type="button"
              >
                {days} dias
              </button>
            ))}
          </div>
          <Link className="primary-button dashboard-cta" href="/pipeline">
            Abrir funil <Icon name="arrowUpRight" size={16} />
          </Link>
          <small>
            Atualizado às{' '}
            {new Date(summary.updatedAt).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </small>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}

      <section
        className="dashboard-kpi-grid"
        aria-label="Indicadores principais"
      >
        <Link className="dashboard-kpi kpi-blue" href="/leads">
          <span className="kpi-icon">
            <Icon name="trendingUp" size={20} />
          </span>
          <div>
            <small>Novos leads</small>
            <strong>{summary.newLeads}</strong>
            <em>entradas no período</em>
          </div>
          <i>
            Ver leads <Icon name="arrowRight" size={12} />
          </i>
        </Link>
        <Link className="dashboard-kpi kpi-purple" href="/pipeline">
          <span className="kpi-icon">
            <Icon name="target" size={20} />
          </span>
          <div>
            <small>Qualificados</small>
            <strong>{summary.qualifiedLeads}</strong>
            <em>prontos para avançar</em>
          </div>
          <i>
            Abrir funil <Icon name="arrowRight" size={12} />
          </i>
        </Link>
        <Link className="dashboard-kpi kpi-green" href="/pipeline">
          <span className="kpi-icon">
            <Icon name="checkCircle" size={20} />
          </span>
          <div>
            <small>Negócios ganhos</small>
            <strong>{summary.wonLeads}</strong>
            <em>conversões no período</em>
          </div>
          <i>
            Ver negócios <Icon name="arrowRight" size={12} />
          </i>
        </Link>
        <article className="dashboard-kpi kpi-orange">
          <span className="kpi-icon">
            <Icon name="percent" size={20} />
          </span>
          <div>
            <small>Taxa de conversão</small>
            <strong>
              {conversionPercent.toLocaleString('pt-BR', {
                maximumFractionDigits: 1,
              })}
              %
            </strong>
            <em>leads convertidos</em>
          </div>
          <i>{funnel?.total ?? 0} leads analisados</i>
        </article>
      </section>

      <section className="dashboard-analytics-grid">
        <article className="analytics-card pipeline-chart-card">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-blue">
                <Icon name="barChart" />
              </span>
              <div>
                <h2>Oportunidades por etapa</h2>
                <p>Volume atual em cada fase do pipeline</p>
              </div>
            </div>
            <Link href="/pipeline">
              Explorar funil <Icon name="arrowRight" size={14} />
            </Link>
          </header>
          <PipelineStageChart stages={funnel?.stages ?? []} />
          <footer className="chart-summary">
            <span>
              <strong>{funnel?.total ?? 0}</strong>
              <small>oportunidades totais</small>
            </span>
            <span>
              <strong>{summary.awaitingReturn}</strong>
              <small>aguardando retorno</small>
            </span>
            <span>
              <strong>{summary.lostLeads}</strong>
              <small>perdidas no período</small>
            </span>
          </footer>
        </article>

        <article className="analytics-card status-chart-card">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-purple">
                <Icon name="pieChart" />
              </span>
              <div>
                <h2>Status dos leads</h2>
                <p>Composição da carteira comercial</p>
              </div>
            </div>
          </header>
          <StatusDonut
            statuses={funnel?.statuses ?? []}
            total={funnel?.total ?? 0}
          />
        </article>
      </section>

      <section className="dashboard-detail-grid">
        <article className="analytics-card attention-panel">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-orange">
                <Icon name="alertTriangle" />
              </span>
              <div>
                <h2>Prioridades de hoje</h2>
                <p>Itens que precisam de uma ação da equipe</p>
              </div>
            </div>
          </header>
          <div className="attention-list">
            {attentionItems.map((item) => (
              <Link href={item.href} key={item.label}>
                <i className={`attention-signal signal-${item.tone}`} />
                <span>
                  <strong>{item.label}</strong>
                  <small>Ver itens e tomar ação</small>
                </span>
                <b>{item.value}</b>
                <em>
                  <Icon name="chevronRight" size={16} />
                </em>
              </Link>
            ))}
          </div>
        </article>

        <article className="analytics-card team-performance-card">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-green">
                <Icon name="clock" />
              </span>
              <div>
                <h2>Atendimento da equipe</h2>
                <p>Tempo médio de resposta humana</p>
              </div>
            </div>
            <span className="target-pill">Meta ≤ 15 min</span>
          </header>
          {!responseTimes.length ? (
            <div className="chart-empty">
              Sem respostas suficientes no período.
            </div>
          ) : (
            <div className="team-performance-list">
              {responseTimes.slice(0, 5).map((item) => {
                const averageMinutes =
                  item.averageSeconds === null
                    ? null
                    : Math.round(item.averageSeconds / 60);
                return (
                  <div key={item.userId ?? 'unknown'}>
                    <span className="team-avatar">
                      {(item.userName ?? 'S')[0]?.toUpperCase()}
                    </span>
                    <span>
                      <strong>{item.userName ?? 'Sem responsável'}</strong>
                      <small>{item.responses} respostas</small>
                    </span>
                    <b
                      className={
                        averageMinutes !== null && averageMinutes > 15
                          ? 'response-over-target'
                          : ''
                      }
                    >
                      {averageMinutes === null ? '—' : `${averageMinutes} min`}
                    </b>
                    <em>{item.overLimit} acima da meta</em>
                  </div>
                );
              })}
            </div>
          )}
        </article>
      </section>

      <section className="dashboard-operations-grid">
        <article className="analytics-card operations-chart-card">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-green">
                <Icon name="activity" />
              </span>
              <div>
                <h2>Envios pelo WhatsApp</h2>
                <p>Situação das entregas nos últimos 30 dias</p>
              </div>
            </div>
            <span className="live-status">
              <i /> Em tempo real
            </span>
          </header>
          <OperationsChart metrics={operational} />
        </article>

        <article className="analytics-card operational-summary-card">
          <header className="analytics-card-header">
            <div>
              <span className="analytics-icon analytics-icon-red">
                <Icon name="shield" />
              </span>
              <div>
                <h2>Saúde operacional</h2>
                <p>Sinais críticos da automação</p>
              </div>
            </div>
          </header>
          <div className="operational-stat-grid">
            <div>
              <span className="stat-dot stat-dot-blue" />
              <small>Recebidas em 24h</small>
              <strong>{operational?.recebidasEm24h ?? 0}</strong>
            </div>
            <div>
              <span className="stat-dot stat-dot-red" />
              <small>Falhas de envio (7 dias)</small>
              <strong>{operational?.falhasDeEnvio ?? 0}</strong>
            </div>
            <div>
              <span className="stat-dot stat-dot-green" />
              <small>Próximas reuniões</small>
              <strong>{operational?.scheduledAppointments ?? 0}</strong>
            </div>
          </div>
        </article>
      </section>
    </div>
  );
}
