'use client';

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

const labels: Array<[keyof Summary, string]> = [
  ['newLeads', 'Novos leads'],
  ['qualifiedLeads', 'Qualificados'],
  ['awaitingHuman', 'Aguardando atendimento'],
  ['awaitingReturn', 'Aguardando retorno'],
  ['overdueFollowUps', 'Follow-ups atrasados'],
  ['unansweredConversations', 'Não respondidas'],
  ['wonLeads', 'Ganhos'],
  ['lostLeads', 'Perdidos'],
];

export default function DashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [responseTimes, setResponseTimes] = useState<ResponseTime[]>([]);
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
    ])
      .then(([nextSummary, nextFunnel, nextResponseTimes]) => {
        setSummary(nextSummary);
        setFunnel(nextFunnel);
        setResponseTimes(nextResponseTimes);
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
        </>
      )}
    </>
  );
}
