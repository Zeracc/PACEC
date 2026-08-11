'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { api } from '../../../src/lib/api';

type Summary = {
  newLeads: number;
  qualifiedLeads: number;
  awaitingHuman: number;
  awaitingReturn: number;
  overdueFollowUps: number;
  unansweredConversations: number;
  wonLeads: number;
  lostLeads: number;
  pendingDocuments: number;
  stalledProcesses: number;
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
  webhooks: Record<string, number>;
  outbox: Record<string, { count: number; attempts: number }>;
  followUps: Record<string, number>;
  scheduledAppointments: number;
  failedFollowUps: number;
  overdueJobs: number;
  waitingHuman: number;
  averageWebhookProcessingMs: number | null;
  collectedAt: string;
};

type OutboxStage = {
  status: 'PENDING' | 'PROCESSING' | 'FAILED' | 'SENT' | 'DEAD_LETTER';
  title: string;
  description: string;
  tone: 'neutral' | 'active' | 'warning' | 'success' | 'danger';
};

const outboxStages: OutboxStage[] = [
  {
    status: 'PENDING',
    title: 'Pendente',
    description: 'A tarefa foi registrada e aguarda o worker.',
    tone: 'neutral',
  },
  {
    status: 'PROCESSING',
    title: 'Em execução',
    description: 'O worker coletou a tarefa e está tentando executá-la.',
    tone: 'active',
  },
  {
    status: 'FAILED',
    title: 'Nova tentativa',
    description: 'Falha temporária; a fila aguarda o próximo horário de retry.',
    tone: 'warning',
  },
  {
    status: 'SENT',
    title: 'Concluída',
    description: 'A tarefa foi entregue e registrada com sucesso.',
    tone: 'success',
  },
  {
    status: 'DEAD_LETTER',
    title: 'DLQ',
    description: 'Falha definitiva ou limite de tentativas atingido.',
    tone: 'danger',
  },
];

const labels: Array<[keyof Summary, string]> = [
  ['newLeads', 'Novos leads'],
  ['qualifiedLeads', 'Qualificados'],
  ['awaitingHuman', 'Aguardando atendimento'],
  ['awaitingReturn', 'Aguardando retorno'],
  ['overdueFollowUps', 'Follow-ups atrasados'],
  ['unansweredConversations', 'Não respondidas'],
  ['wonLeads', 'Ganhos'],
  ['lostLeads', 'Perdidos'],
  ['pendingDocuments', 'Documentos pendentes'],
  ['stalledProcesses', 'Processos parados'],
];

export default function DashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [responseTimes, setResponseTimes] = useState<ResponseTime[]>([]);
  const [operational, setOperational] = useState<OperationalMetrics | null>(
    null,
  );
  const [periodDays, setPeriodDays] = useState(30);
  const [error, setError] = useState('');

  useEffect(() => {
    const to = new Date();
    const from = new Date(to.getTime() - periodDays * 86_400_000);
    const query = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    Promise.all([
      api<Summary>(`/dashboard/summary?${query}`),
      api<Funnel>(`/dashboard/funnel?${query}`),
      api<ResponseTime[]>(`/dashboard/response-times?${query}`),
      api<OperationalMetrics>('/dashboard/metrics'),
    ])
      .then(([nextSummary, nextFunnel, nextResponseTimes, nextOperational]) => {
        setSummary(nextSummary);
        setFunnel(nextFunnel);
        setResponseTimes(nextResponseTimes);
        setOperational(nextOperational);
      })
      .catch((caught) =>
        setError(
          caught instanceof Error ? caught.message : 'Falha ao carregar.',
        ),
      );
  }, [periodDays]);

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Operação comercial</p>
          <h1>Visão geral</h1>
          <p>O que pede atenção agora e como o funil está evoluindo.</p>
        </div>
        <div>
          <select
            aria-label="Período"
            onChange={(event) => setPeriodDays(Number(event.target.value))}
            value={periodDays}
          >
            <option value={7}>Últimos 7 dias</option>
            <option value={30}>Últimos 30 dias</option>
            <option value={90}>Últimos 90 dias</option>
          </select>
          {summary && (
            <small className="muted update-time">
              Atualizado às{' '}
              {new Date(summary.updatedAt).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </small>
          )}
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      {!summary ? (
        <div className="empty-state">
          <span className="spinner" />
        </div>
      ) : (
        <>
          <section className="grid metric-grid">
            {labels.map(([key, label]) => (
              <article className="metric-card" key={key}>
                <span>{label}</span>
                <strong>{summary[key]}</strong>
              </article>
            ))}
          </section>
          <section className="grid split-grid">
            <article className="panel">
              <h2>Distribuição do funil</h2>
              {!funnel?.stages.length ? (
                <p className="muted">Ainda não há leads neste período.</p>
              ) : (
                <div className="bar-list">
                  {funnel.stages.map((item) => {
                    const width = funnel.total
                      ? (item.count / funnel.total) * 100
                      : 0;
                    return (
                      <div className="bar-row" key={item.id}>
                        <span>{item.name}</span>
                        <div className="bar-track">
                          <i style={{ width: `${Math.max(width, 3)}%` }} />
                        </div>
                        <strong>{item.count}</strong>
                      </div>
                    );
                  })}
                </div>
              )}
            </article>
            <article className="panel conversion-panel">
              <span className="eyebrow">Conversão</span>
              <strong>
                {((funnel?.conversionRate ?? 0) * 100).toLocaleString('pt-BR', {
                  maximumFractionDigits: 1,
                })}
                %
              </strong>
              <p>dos leads no período foram marcados como ganhos.</p>
              {!!funnel?.lossReasons.length && (
                <div>
                  <small className="muted">Principais motivos de perda</small>
                  {funnel.lossReasons.slice(0, 3).map((reason) => (
                    <p key={reason.lostReason ?? 'Não informado'}>
                      {reason.lostReason ?? 'Não informado'} ·{' '}
                      {reason._count._all}
                    </p>
                  ))}
                </div>
              )}
            </article>
          </section>
          <section className="panel section-gap">
            <h2>Tempo de resposta humana</h2>
            {!responseTimes.length ? (
              <p className="muted">
                Ainda não há respostas humanas suficientes no período.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Responsável</th>
                      <th>Respostas</th>
                      <th>Tempo médio</th>
                      <th>Acima de 15 min</th>
                    </tr>
                  </thead>
                  <tbody>
                    {responseTimes.map((item) => (
                      <tr key={item.userId ?? 'unknown'}>
                        <td>{item.userName ?? 'Sem responsável'}</td>
                        <td>{item.responses}</td>
                        <td>
                          {item.averageSeconds === null
                            ? '—'
                            : `${Math.round(item.averageSeconds / 60)} min`}
                        </td>
                        <td>{item.overLimit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="panel section-gap">
            <h2>Saúde da automação</h2>
            <div className="grid metric-grid">
              <article className="metric-card">
                <span>Webhooks pendentes</span>
                <strong>{operational?.webhooks.RECEIVED ?? 0}</strong>
              </article>
              <article className="metric-card">
                <span>Falhas permanentes</span>
                <strong>
                  {(operational?.webhooks.FAILED ?? 0) +
                    (operational?.outbox.DEAD_LETTER?.count ?? 0)}
                </strong>
              </article>
              <article className="metric-card">
                <span>Follow-ups atrasados</span>
                <strong>{operational?.overdueJobs ?? 0}</strong>
              </article>
              <article className="metric-card">
                <span>Reuniões nos próximos 7 dias</span>
                <strong>{operational?.scheduledAppointments ?? 0}</strong>
              </article>
            </div>
          </section>
          <section className="panel section-gap automation-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Fila persistente</p>
                <h2>Fluxo de execução das mensagens</h2>
                <p className="muted">
                  Cada envio é salvo antes de o worker executá-lo. Assim, uma
                  indisponibilidade não perde a tarefa.
                </p>
              </div>
              <Link className="secondary-button" href="/follow-ups">
                Ver acompanhamentos e DLQ
              </Link>
            </div>
            <div className="outbox-flow" aria-label="Fluxo da fila de execução">
              {outboxStages.map((stage, index) => {
                const value = operational?.outbox[stage.status]?.count ?? 0;
                const attempts =
                  operational?.outbox[stage.status]?.attempts ?? 0;
                return (
                  <article
                    className={`outbox-stage outbox-stage-${stage.tone}`}
                    key={stage.status}
                  >
                    <span className="outbox-stage-step">{index + 1}</span>
                    <span className="outbox-stage-title">{stage.title}</span>
                    <strong>{value}</strong>
                    <p>{stage.description}</p>
                    {attempts > 0 && stage.status !== 'SENT' && (
                      <small>{attempts} tentativas acumuladas</small>
                    )}
                  </article>
                );
              })}
            </div>
            <div className="automation-notes">
              <p>
                <strong>Retry automático:</strong> falhas transitórias recebem
                novas tentativas com espera progressiva, sem bloquear a fila.
              </p>
              <p>
                <strong>Recuperação:</strong> uma tarefa presa em execução por
                mais de 5 minutos pode ser coletada novamente pelo worker.
              </p>
              <p>
                <strong>Ação humana:</strong> itens na DLQ exigem análise e
                podem ser reenviados por um administrador.
              </p>
            </div>
            <small className="muted update-time">
              Métricas da fila coletadas às{' '}
              {operational
                ? new Date(operational.collectedAt).toLocaleTimeString(
                    'pt-BR',
                    { hour: '2-digit', minute: '2-digit' },
                  )
                : '—'}
              .
            </small>
          </section>
        </>
      )}
    </>
  );
}
