'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import {
  candidateKey,
  communicationTags,
  communicationText,
  communicationViews,
  confidenceLabels,
  defaultSelection,
  type DjenCandidate,
  type DjenCommunication,
  type DjenLawyer,
  formatOab,
  hasPriorCommunications,
  sweepStatus,
} from '../../../src/lib/djen-intimations';

const UFS = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
];
const managerRoles = ['OWNER', 'ADMIN', 'MANAGER'];

type LinkState = {
  lawyer: DjenLawyer;
  number: string;
  uf: string;
  candidates: DjenCandidate[] | null;
  selected: Set<string>;
};

// Intimações e editais do DJEN (comunica.pje.jus.br) por advogado, no Brasil
// inteiro. A OAB é vinculada pela equipe: a busca só sugere registros, porque
// o mesmo número com sufixo pode ser outra pessoa. A data exibida é a de
// disponibilização — o sistema não conta prazo.
export default function IntimationsPage() {
  const user = useCurrentUser();
  const canManage = managerRoles.includes(user.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lawyers, setLawyers] = useState<DjenLawyer[]>([]);
  const [communications, setCommunications] = useState<DjenCommunication[]>([]);
  const [lawyerFilter, setLawyerFilter] = useState('');
  const [pendingOnly, setPendingOnly] = useState(true);
  const [link, setLink] = useState<LinkState | null>(null);
  const [verified, setVerified] = useState(false);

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
    // Link vindo de Alertas: /intimations?userId=...
    const fromAlert =
      new URLSearchParams(window.location.search).get('userId') ?? '';
    setLawyerFilter(fromAlert);
    void action(async () => {
      await Promise.all([loadLawyers(), loadCommunications(fromAlert, true)]);
    });
  }, []);

  function startLink(lawyer: DjenLawyer) {
    setVerified(false);
    setLink({
      lawyer,
      number: '',
      uf: 'MG',
      candidates: null,
      selected: new Set(),
    });
  }

  function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!link) return;
    void action(async () => {
      const candidates = await api<DjenCandidate[]>(
        `/judicial/djen/lawyers/${link.lawyer.id}/discover`,
        {
          method: 'POST',
          ...jsonBody({ number: link.number, uf: link.uf }),
        },
      );
      setVerified(false);
      setLink({ ...link, candidates, selected: defaultSelection(candidates) });
    });
  }

  function confirmSelected(
    identities: { number: string; suffix: string; uf: string }[],
  ) {
    if (!link) return;
    void action(async () => {
      for (const identity of identities)
        await api(`/judicial/djen/lawyers/${link.lawyer.id}/oabs`, {
          method: 'POST',
          ...jsonBody({ ...identity, identityVerified: true }),
        });
      setLink(null);
      await loadLawyers();
      setNotice(
        `${identities.length} OAB(s) vinculada(s). A primeira consulta registra as comunicações dos últimos 30 dias como referência, sem gerar alerta.`,
      );
    });
  }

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
          <h2>Advogados e OABs</h2>
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void action(loadLawyers)}
            type="button"
          >
            Atualizar
          </button>
        </div>
        {!lawyers.length ? (
          <p>Nenhum usuário ativo no escritório.</p>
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
                {lawyers.map((lawyer) => {
                  const status = sweepStatus(lawyer);
                  return (
                    <tr key={lawyer.id}>
                      <td>{lawyer.name}</td>
                      <td>
                        {!lawyer.oabs.length
                          ? '—'
                          : lawyer.oabs.map((oab) => (
                              <span className="inline-actions" key={oab.id}>
                                <span className="badge">{formatOab(oab)}</span>
                                {canManage && (
                                  <button
                                    className="secondary-button"
                                    disabled={busy}
                                    onClick={() => {
                                      if (
                                        !window.confirm(
                                          `Desvincular ${formatOab(oab)} de ${lawyer.name}? As comunicações já registradas continuam visíveis.`,
                                        )
                                      )
                                        return;
                                      void action(async () => {
                                        await api(
                                          `/judicial/djen/oabs/${oab.id}/revoke`,
                                          { method: 'POST' },
                                        );
                                        await loadLawyers();
                                      });
                                    }}
                                    type="button"
                                  >
                                    Desvincular
                                  </button>
                                )}
                              </span>
                            ))}
                      </td>
                      <td>
                        <span className={`status-tag status-${status.tone}`}>
                          <i />
                          {status.label}
                        </span>
                      </td>
                      <td>{lawyer.pending || '—'}</td>
                      <td>
                        <div className="inline-actions">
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
                          {canManage && lawyer.oabs.length > 0 && (
                            <button
                              className="secondary-button"
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  await api(
                                    `/judicial/djen/lawyers/${lawyer.id}/sweep`,
                                    { method: 'POST' },
                                  );
                                  await loadLawyers();
                                  setNotice(
                                    'Consulta antecipada. O resultado aparece após o processamento pelo worker.',
                                  );
                                })
                              }
                              type="button"
                            >
                              Consultar agora
                            </button>
                          )}
                          {canManage && (
                            <button
                              className="primary-button"
                              disabled={busy}
                              onClick={() => startLink(lawyer)}
                              type="button"
                            >
                              Vincular OAB
                            </button>
                          )}
                        </div>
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

        {link && (
          <div className="section-gap">
            <h3>Vincular OAB — {link.lawyer.name}</h3>
            <form onSubmit={discover}>
              <label>
                Número da OAB
                <input
                  inputMode="numeric"
                  maxLength={20}
                  onChange={(e) =>
                    setLink({
                      ...link,
                      number: e.target.value,
                      candidates: null,
                    })
                  }
                  placeholder="123456"
                  required
                  value={link.number}
                />
              </label>
              <label>
                Seccional
                <select
                  onChange={(e) =>
                    setLink({ ...link, uf: e.target.value, candidates: null })
                  }
                  value={link.uf}
                >
                  {UFS.map((uf) => (
                    <option key={uf}>{uf}</option>
                  ))}
                </select>
              </label>
              <p className="muted">
                O mesmo número existe em outras seccionais, e alguns tribunais
                gravam a OAB com sufixo (ex.: 123456N). A busca consulta o
                último ano no DJEN e lista os registros encontrados para você
                conferir.
              </p>
              <div className="inline-actions">
                <button disabled={busy}>
                  {busy ? 'Buscando no DJEN…' : 'Buscar registros no DJEN'}
                </button>
                <button
                  className="secondary-button"
                  onClick={() => setLink(null)}
                  type="button"
                >
                  Cancelar
                </button>
              </div>
            </form>

            {link.candidates && link.candidates.length === 0 && (
              <div className="section-gap">
                <p>
                  Nenhuma comunicação encontrada para esta OAB no último ano.
                  Confira número e seccional. Se estiverem corretos, a OAB pode
                  ser vinculada assim mesmo e passa a ser consultada.
                </p>
                <label>
                  <input
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                    type="checkbox"
                  />{' '}
                  Conferi que {link.number}/{link.uf} pertence a{' '}
                  {link.lawyer.name}.
                </label>
                <button
                  disabled={busy || !verified}
                  onClick={() =>
                    confirmSelected([
                      { number: link.number, suffix: '', uf: link.uf },
                    ])
                  }
                  type="button"
                >
                  Vincular mesmo assim
                </button>
              </div>
            )}

            {link.candidates && link.candidates.length > 0 && (
              <div className="section-gap">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th />
                        <th>Registro</th>
                        <th>Situação</th>
                        <th>Nome no DJEN</th>
                        <th>Comunicações (1 ano)</th>
                        <th>Tribunais (amostra)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {link.candidates.map((candidate) => {
                        const key = candidateKey(candidate);
                        const confidence =
                          confidenceLabels[candidate.confianca];
                        return (
                          <tr key={key}>
                            <td>
                              <input
                                aria-label={`Selecionar ${key}`}
                                checked={link.selected.has(key)}
                                onChange={(e) => {
                                  const selected = new Set(link.selected);
                                  if (e.target.checked) selected.add(key);
                                  else selected.delete(key);
                                  setVerified(false);
                                  setLink({ ...link, selected });
                                }}
                                type="checkbox"
                              />
                            </td>
                            <td>{key}</td>
                            <td>
                              <span
                                className={`status-tag status-${confidence.tone}`}
                              >
                                <i />
                                {confidence.label}
                              </span>
                            </td>
                            <td>{candidate.nomes.join(' / ') || '—'}</td>
                            <td>{candidate.comunicacoes}</td>
                            <td>{candidate.tribunais.join(', ')}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="muted">
                  Marque só os registros deste advogado. Sufixos costumam ser o
                  mesmo profissional, mas não sempre — um registro com nome
                  diferente pode ser outra pessoa e traria intimações dela.
                </p>
                <label>
                  <input
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                    type="checkbox"
                  />{' '}
                  Conferi que os {link.selected.size} registro(s) marcado(s)
                  pertencem a {link.lawyer.name}.
                </label>
                <button
                  disabled={busy || !verified || link.selected.size === 0}
                  onClick={() =>
                    confirmSelected(
                      link
                        .candidates!.filter((c) =>
                          link.selected.has(candidateKey(c)),
                        )
                        .map((c) => ({
                          number: c.oab.numero,
                          suffix: c.oab.sufixo,
                          uf: c.oab.uf,
                        })),
                    )
                  }
                  type="button"
                >
                  Vincular selecionados
                </button>
              </div>
            )}
          </div>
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
                {communications.map((communication) => (
                  <tr key={communication.id}>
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
                          <Link href={`/processes/${communication.case_id}`}>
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
                      <details>
                        <summary>{communication.communication_type}</summary>
                        <p style={{ whiteSpace: 'pre-wrap' }}>
                          {communicationText(communication.content)}
                        </p>
                        {communication.cancellation && (
                          <p className="form-error">
                            Cancelada: {communication.cancellation.reason}
                          </p>
                        )}
                      </details>
                      {communication.acknowledged_at && (
                        <small className="muted">
                          Ciência de {communication.acknowledged_by_name ?? '—'}{' '}
                          em{' '}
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
