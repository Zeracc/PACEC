'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api } from '../../../src/lib/api';
import {
  communicationTags,
  communicationText,
  communicationViews,
  type DjenCommunication,
  type DjenLawyer,
  formatOab,
  hasPriorCommunications,
  sweepStatus,
} from '../../../src/lib/djen-intimations';
import { canManageOabs } from '../../../src/lib/team-access';

// Intimações e editais do DJEN (comunica.pje.jus.br) por advogado, no Brasil
// inteiro. As OABs são cadastradas e conferidas em Equipe (entrega 008); aqui
// fica a situação da consulta e o registro das comunicações. A data exibida é
// a de disponibilização — o sistema não conta prazo.
export default function IntimationsPage() {
  const user = useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lawyers, setLawyers] = useState<DjenLawyer[]>([]);
  const [communications, setCommunications] = useState<DjenCommunication[]>([]);
  const [lawyerFilter, setLawyerFilter] = useState('');
  const [pendingOnly, setPendingOnly] = useState(true);
  // Comunicações com o texto aberto. O texto ocupa uma linha inteira abaixo
  // da comunicação: dentro da célula Conteúdo ele ficava espremido numa
  // coluna estreita.
  const [openTexts, setOpenTexts] = useState<Set<string>>(new Set());

  function toggleText(id: string) {
    setOpenTexts((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function loadLawyers() {
    setLawyers(await api<DjenLawyer[]>('/judicial/djen/lawyers'));
  }
  async function loadCommunications(
    userId = lawyerFilter,
    pending = pendingOnly,
  ) {
    const query = new URLSearchParams();
    if (userId) query.set('userId', userId);
    if (pending) query.set('pending', 'true');
    setCommunications(
      await api<DjenCommunication[]>(
        `/judicial/djen/communications?${query.toString()}`,
      ),
    );
  }
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha inesperada.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    // Link vindo de Alertas ou de Equipe: /intimations?userId=...
    const fromAlert =
      new URLSearchParams(window.location.search).get('userId') ?? '';
    setLawyerFilter(fromAlert);
    void action(async () => {
      await Promise.all([loadLawyers(), loadCommunications(fromAlert, true)]);
    });
  }, []);

  const withOab = lawyers.filter((lawyer) => lawyer.oabs.length > 0);

  const staleTribunals = [
    ...new Map(
      lawyers
        .flatMap((l) => l.stale_tribunals ?? [])
        .map((t) => [t.sigla, t] as const),
    ).values(),
  ];

  return (
    <main>
      <header className="page-header">
        <div>
          <p className="eyebrow">PACEC · JURÍDICO</p>
          <h1>Intimações</h1>
          <p>
            Comunicações publicadas no Diário de Justiça Eletrônico Nacional e
            na Plataforma de Editais para as OABs do escritório, em todos os
            tribunais.
          </p>
        </div>
      </header>
      <p className="pilot section-gap">
        Fonte: comunica.pje.jus.br (CNJ). A data mostrada é a de
        disponibilização — publicação e contagem de prazo seguem as regras do
        CPC e não são calculadas pelo sistema.
      </p>
      {error && (
        <p role="alert" className="form-error section-gap">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="section-gap">
          {notice}
        </p>
      )}

      <section className="panel section-gap">
        <div className="panel-heading">
          <div>
            <h2>Consulta por advogado</h2>
            <p className="muted">
              {canManageOabs(user.role) ? (
                <>
                  Advogados e OABs são cadastrados em{' '}
                  <Link href="/team?aba=advogados">Equipe → Advogados</Link>.
                </>
              ) : (
                'Advogados e OABs são cadastrados pela gestão do escritório em Equipe → Advogados.'
              )}
            </p>
          </div>
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void action(loadLawyers)}
            type="button"
          >
            Atualizar
          </button>
        </div>
        {!withOab.length ? (
          <p className="section-gap">
            Nenhuma OAB vinculada. Sem OAB o DJEN não é consultado e nenhuma
            intimação chega.
          </p>
        ) : (
          <div className="table-wrap section-gap">
            <table>
              <thead>
                <tr>
                  <th>Advogado</th>
                  <th>OABs vinculadas</th>
                  <th>Consulta ao DJEN</th>
                  <th>Novas</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {withOab.map((lawyer) => {
                  const status = sweepStatus(lawyer);
                  return (
                    <tr key={lawyer.id}>
                      <td>{lawyer.name}</td>
                      <td>
                        <span className="inline-actions">
                          {lawyer.oabs.map((oab) => (
                            <span className="badge" key={oab.id}>
                              {formatOab(oab)}
                            </span>
                          ))}
                        </span>
                      </td>
                      <td>
                        <span className={`status-tag status-${status.tone}`}>
                          <i />
                          {status.label}
                        </span>
                      </td>
                      <td>{lawyer.pending || '—'}</td>
                      <td>
                        <button
                          className="secondary-button"
                          disabled={busy}
                          onClick={() => {
                            setLawyerFilter(lawyer.id);
                            void action(() => loadCommunications(lawyer.id));
                          }}
                          type="button"
                        >
                          Ver comunicações
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {staleTribunals.length > 0 && (
          <p className="muted section-gap">
            Tribunais sem enviar publicações ao DJEN há mais de 7 dias (ausência
            de comunicação deles não significa ausência de intimação):{' '}
            {staleTribunals
              .map((t) => `${t.sigla} (${t.diasSemEnviar ?? '?'} dias)`)
              .join(', ')}
            .
          </p>
        )}
      </section>

      <section className="panel section-gap">
        <div className="panel-heading">
          <div>
            <h2>Comunicações</h2>
            <p className="muted">
              {pendingOnly
                ? 'Publicações novas que ainda não foram marcadas como lidas. Ao dar ciência, a comunicação sai desta lista e continua em Todas as comunicações.'
                : 'Tudo o que foi registrado: novas, já lidas e as publicadas nos 30 dias anteriores ao vínculo da OAB.'}
            </p>
          </div>
          <label className="filter-field">
            Advogado
            <select
              onChange={(e) => {
                setLawyerFilter(e.target.value);
                void action(() => loadCommunications(e.target.value));
              }}
              value={lawyerFilter}
            >
              <option value="">Todos</option>
              {lawyers.map((lawyer) => (
                <option key={lawyer.id} value={lawyer.id}>
                  {lawyer.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div
          aria-label="Quais comunicações mostrar"
          className="inline-actions section-gap"
          role="group"
        >
          {communicationViews(lawyers, lawyerFilter).map((view) => (
            <button
              aria-pressed={pendingOnly === view.pendingOnly}
              className={
                pendingOnly === view.pendingOnly
                  ? 'primary-button'
                  : 'secondary-button'
              }
              disabled={busy}
              key={view.label}
              onClick={() => {
                setPendingOnly(view.pendingOnly);
                void action(() =>
                  loadCommunications(lawyerFilter, view.pendingOnly),
                );
              }}
              type="button"
            >
              {view.label}
            </button>
          ))}
        </div>
        {!communications.length ? (
          <div className="empty-state">
            {pendingOnly ? (
              <>
                <p>Nenhuma comunicação nova aguardando ciência.</p>
                {hasPriorCommunications(lawyers, lawyerFilter) && (
                  <>
                    <p className="muted">
                      As comunicações publicadas antes do vínculo da OAB não
                      aparecem aqui — estão em Todas as comunicações.
                    </p>
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => {
                        setPendingOnly(false);
                        void action(() =>
                          loadCommunications(lawyerFilter, false),
                        );
                      }}
                      type="button"
                    >
                      Ver todas as comunicações
                    </button>
                  </>
                )}
              </>
            ) : (
              'Nenhuma comunicação registrada.'
            )}
          </div>
        ) : (
          <div className="table-wrap section-gap">
            <table>
              <thead>
                <tr>
                  <th>Disponibilizada em</th>
                  <th>Tribunal</th>
                  <th>Processo</th>
                  <th>Advogado</th>
                  <th>Conteúdo</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {communications.map((communication) => {
                  const textOpen = openTexts.has(communication.id);
                  return (
                    <Fragment key={communication.id}>
                      <tr className={textOpen ? 'djen-row-open' : undefined}>
                        <td>
                          {new Date(
                            `${communication.available_on}T12:00:00`,
                          ).toLocaleDateString('pt-BR')}
                        </td>
                        <td>
                          {communication.tribunal}
                          <br />
                          <small className="muted">
                            {communication.court_unit}
                          </small>
                        </td>
                        <td>
                          {communication.process_number}
                          {communication.case_id && (
                            <>
                              <br />
                              <Link
                                href={`/processes/${communication.case_id}`}
                              >
                                {communication.client_names ??
                                  communication.case_title}
                              </Link>
                            </>
                          )}
                        </td>
                        <td>
                          {communication.lawyer_name}
                          {communication.matched_oab && (
                            <>
                              <br />
                              <small className="muted">
                                OAB {communication.matched_oab}
                              </small>
                            </>
                          )}
                        </td>
                        <td>
                          <div className="inline-actions">
                            {communicationTags(communication).map((tag) => (
                              <span
                                className={`status-tag status-${tag.tone}`}
                                key={tag.label}
                              >
                                <i />
                                {tag.label}
                              </span>
                            ))}
                          </div>
                          <button
                            aria-controls={`djen-text-${communication.id}`}
                            aria-expanded={textOpen}
                            className="secondary-button djen-text-toggle"
                            onClick={() => toggleText(communication.id)}
                            type="button"
                          >
                            {textOpen
                              ? 'Ocultar texto'
                              : `Ler ${communication.communication_type.toLowerCase()}`}
                          </button>
                          {communication.acknowledged_at && (
                            <small className="muted">
                              Ciência de{' '}
                              {communication.acknowledged_by_name ?? '—'} em{' '}
                              {new Date(
                                communication.acknowledged_at,
                              ).toLocaleString('pt-BR')}
                            </small>
                          )}
                        </td>
                        <td>
                          <div className="inline-actions">
                            {communication.link && (
                              <a
                                className="secondary-button"
                                href={communication.link}
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                Abrir no tribunal
                              </a>
                            )}
                            {/* Publicação de processo cadastrado: a decisão
                            (comunicar ou não o cliente) fica no processo e
                            registra a ciência por lá. */}
                            {!communication.baseline &&
                              !communication.acknowledged_at &&
                              communication.case_id && (
                                <Link
                                  className="primary-button"
                                  href={`/processes/${communication.case_id}`}
                                >
                                  Revisar no processo
                                </Link>
                              )}
                            {!communication.baseline &&
                              !communication.acknowledged_at &&
                              !communication.case_id &&
                              user.role !== 'VIEWER' && (
                                <button
                                  className="secondary-button"
                                  disabled={busy}
                                  onClick={() =>
                                    void action(async () => {
                                      await api(
                                        `/judicial/djen/communications/${communication.id}/acknowledge`,
                                        { method: 'POST' },
                                      );
                                      await Promise.all([
                                        loadCommunications(),
                                        loadLawyers(),
                                      ]);
                                    })
                                  }
                                  type="button"
                                >
                                  Dar ciência
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                      {textOpen && (
                        <tr className="djen-text-row">
                          <td colSpan={6}>
                            <article
                              className="djen-text"
                              id={`djen-text-${communication.id}`}
                            >
                              <p className="djen-text-type">
                                {communication.communication_type} ·{' '}
                                {communication.process_number}
                              </p>
                              <p>{communicationText(communication.content)}</p>
                              {communication.cancellation && (
                                <p className="form-error">
                                  Cancelada: {communication.cancellation.reason}
                                </p>
                              )}
                            </article>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
