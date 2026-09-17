'use client';

import Link from 'next/link';
import { type FormEvent, Fragment, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, jsonBody } from '../../../src/lib/api';
import {
  candidateKey,
  candidateSummary,
  defaultSelection,
  type DjenCandidate,
  type DjenLawyer,
  type DjenLawyerProcess,
  formatCnj,
  formatOab,
  processRegistration,
  sweepStatus,
} from '../../../src/lib/djen-intimations';
import { canManageOabs, canManageUsers } from '../../../src/lib/team-access';
import type { User } from '../../../src/lib/types';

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

type Tab = 'acessos' | 'advogados';

type LawyerForm = {
  userId: string;
  number: string;
  uf: string;
  /** Registros encontrados no DJEN para o número e a seccional informados. */
  candidates: DjenCandidate[] | null;
  selected: Set<string>;
};

const emptyLawyerForm = (userId = ''): LawyerForm => ({
  userId,
  number: '',
  uf: 'MG',
  candidates: null,
  selected: new Set(),
});

// Equipe em duas abas: Acessos (quem entra no painel) e Advogados (OAB
// consultada no DJEN). O advogado precisa ter acesso, porque é ele quem
// recebe os alertas das intimações. A busca no DJEN só sugere registros: o
// mesmo número com sufixo pode ser outra pessoa, então quem cadastra marca
// os registros do advogado. Ver docs/entregas/008-juridico-equipe-advogados.md.
export default function TeamPage() {
  const user = useCurrentUser();
  const manageUsers = canManageUsers(user.role);
  const manageOabs = canManageOabs(user.role);
  const [tab, setTab] = useState<Tab>('acessos');
  const [users, setUsers] = useState<User[]>([]);
  const [lawyers, setLawyers] = useState<DjenLawyer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createdUser, setCreatedUser] = useState<User | null>(null);
  const [lawyerForm, setLawyerForm] = useState<LawyerForm | null>(null);
  const [processes, setProcesses] = useState<{
    userId: string;
    rows: DjenLawyerProcess[];
  } | null>(null);

  async function loadUsers() {
    setUsers(await api<User[]>('/users'));
  }
  async function loadLawyers() {
    setLawyers(await api<DjenLawyer[]>('/judicial/djen/lawyers'));
  }
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha inesperada.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    // Link vindo de Intimações: /team?aba=advogados
    if (new URLSearchParams(window.location.search).get('aba') === 'advogados')
      setTab('advogados');
    void action(async () => {
      await Promise.all([loadUsers(), loadLawyers()]);
    });
  }, []);

  function changeTab(next: Tab) {
    setTab(next);
    setError('');
    setNotice('');
  }

  function savePhone(id: string, phone: string) {
    void action(async () => {
      await api(`/users/${id}`, { method: 'PATCH', ...jsonBody({ phone }) });
      await loadUsers();
    });
  }

  function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void action(async () => {
      const created = await api<User>('/users', {
        method: 'POST',
        ...jsonBody({
          name: data.get('name'),
          email: data.get('email'),
          password: data.get('password'),
          role: data.get('role'),
        }),
      });
      form.reset();
      await Promise.all([loadUsers(), loadLawyers()]);
      setCreatedUser(created);
    });
  }

  function openLawyerForm(userId = '') {
    setCreatedUser(null);
    setProcesses(null);
    setTab('advogados');
    setError('');
    setNotice('');
    setLawyerForm(emptyLawyerForm(userId));
  }

  function searchDjen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lawyerForm) return;
    const current = lawyerForm;
    void action(async () => {
      const candidates = await api<DjenCandidate[]>(
        `/judicial/djen/lawyers/${current.userId}/discover`,
        {
          method: 'POST',
          ...jsonBody({ number: current.number, uf: current.uf }),
        },
      );
      setLawyerForm({
        ...current,
        candidates,
        selected: defaultSelection(candidates),
      });
    });
  }

  function saveLawyer() {
    if (!lawyerForm?.candidates) return;
    const current = lawyerForm;
    const name =
      lawyers.find((lawyer) => lawyer.id === current.userId)?.name ?? '';
    // Sem publicação no último ano, o próprio número informado é o registro.
    const identities = current.candidates!.length
      ? current
          .candidates!.filter((c) => current.selected.has(candidateKey(c)))
          .map((c) => ({
            number: c.oab.numero,
            suffix: c.oab.sufixo,
            uf: c.oab.uf,
          }))
      : [{ number: current.number, suffix: '', uf: current.uf }];
    void action(async () => {
      for (const identity of identities)
        await api(`/judicial/djen/lawyers/${current.userId}/oabs`, {
          method: 'POST',
          ...jsonBody({ ...identity, identityVerified: true }),
        });
      setLawyerForm(null);
      await loadLawyers();
      setNotice(
        `${name} cadastrado(a) com ${identities.map(formatOab).join(', ')}. A primeira consulta ao DJEN registra os últimos 30 dias sem gerar alerta; depois dela aparecem os processos da OAB.`,
      );
    });
  }

  function toggleProcesses(lawyer: DjenLawyer) {
    if (processes?.userId === lawyer.id) {
      setProcesses(null);
      return;
    }
    void action(async () => {
      const rows = await api<DjenLawyerProcess[]>(
        `/judicial/djen/lawyers/${lawyer.id}/processes`,
      );
      setProcesses({ userId: lawyer.id, rows });
    });
  }

  const withOab = lawyers.filter((lawyer) => lawyer.oabs.length > 0);
  const formLawyer = lawyers.find((lawyer) => lawyer.id === lawyerForm?.userId);
  const staleTribunals = [
    ...new Map(
      lawyers
        .flatMap((l) => l.stale_tribunals ?? [])
        .map((t) => [t.sigla, t] as const),
    ).values(),
  ];

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Organização</p>
          <h1>Equipe</h1>
          <p>Acessos ao painel e advogados com OAB consultada no DJEN.</p>
        </div>
      </header>
      <div
        aria-label="Seções da equipe"
        className="inline-actions section-gap"
        role="group"
      >
        {(
          [
            ['acessos', `Acessos (${users.length})`],
            ['advogados', `Advogados (${withOab.length})`],
          ] as const
        ).map(([value, label]) => (
          <button
            aria-pressed={tab === value}
            className={tab === value ? 'primary-button' : 'secondary-button'}
            key={value}
            onClick={() => changeTab(value)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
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

      {tab === 'acessos' && (
        <section
          className={
            manageUsers ? 'grid split-grid section-gap' : 'grid section-gap'
          }
        >
          <article className="panel">
            <h2>Membros</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>E-mail</th>
                    <th>Papel</th>
                    <th>WhatsApp (alertas internos)</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((member) => (
                    <tr key={member.id}>
                      <td>{member.name}</td>
                      <td>{member.email}</td>
                      <td>
                        <span className="badge">{member.role}</span>
                      </td>
                      <td>
                        {/* Gestor só lê: alterar usuário exige users:manage. */}
                        {manageUsers ? (
                          <input
                            defaultValue={member.phone ?? ''}
                            onBlur={(event) => {
                              const value = event.target.value.trim();
                              if (value !== (member.phone ?? ''))
                                savePhone(member.id, value);
                            }}
                            placeholder="+5531999999999"
                            type="tel"
                          />
                        ) : (
                          (member.phone ?? '—')
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
          {manageUsers && (
            <article className="panel">
              <h2>Novo acesso</h2>
              {createdUser && (
                <div className="section-gap">
                  <p role="status">
                    Acesso de {createdUser.name} criado.
                    {manageOabs && ' Se for advogado(a), cadastre a OAB.'}
                  </p>
                  {manageOabs && (
                    <button
                      className="secondary-button"
                      onClick={() => openLawyerForm(createdUser.id)}
                      type="button"
                    >
                      Cadastrar {createdUser.name} como advogado(a)
                    </button>
                  )}
                </div>
              )}
              <form className="grid section-gap" onSubmit={createUser}>
                <label>
                  Nome
                  <input name="name" required />
                </label>
                <label>
                  E-mail
                  <input name="email" required type="email" />
                </label>
                <label>
                  Senha inicial
                  <input
                    minLength={12}
                    name="password"
                    required
                    type="password"
                  />
                </label>
                <label>
                  Papel
                  <select defaultValue="AGENT" name="role">
                    {['ADMIN', 'MANAGER', 'AGENT', 'VIEWER'].map((role) => (
                      <option key={role}>{role}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="primary-button"
                  disabled={busy}
                  type="submit"
                >
                  Criar acesso
                </button>
              </form>
            </article>
          )}
        </section>
      )}

      {tab === 'advogados' && (
        <>
          {lawyerForm && (
            <section className="panel section-gap">
              <div className="panel-heading">
                <div>
                  <h2>Cadastrar advogado</h2>
                  <p className="muted">
                    A OAB cadastrada é consultada no DJEN em todos os tribunais.
                    O advogado precisa ter acesso ao painel, porque é ele quem
                    recebe os alertas.
                  </p>
                </div>
              </div>
              <form className="form-row section-gap" onSubmit={searchDjen}>
                <label>
                  Advogado
                  <select
                    onChange={(e) =>
                      setLawyerForm({
                        ...lawyerForm,
                        userId: e.target.value,
                        candidates: null,
                      })
                    }
                    required
                    value={lawyerForm.userId}
                  >
                    <option value="">Selecione o acesso</option>
                    {lawyers.map((lawyer) => (
                      <option key={lawyer.id} value={lawyer.id}>
                        {lawyer.name}
                        {lawyer.oabs.length
                          ? ` (já tem ${lawyer.oabs.map(formatOab).join(', ')})`
                          : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Número da OAB
                  <input
                    inputMode="numeric"
                    maxLength={20}
                    onChange={(e) =>
                      setLawyerForm({
                        ...lawyerForm,
                        number: e.target.value,
                        candidates: null,
                      })
                    }
                    placeholder="123456"
                    required
                    value={lawyerForm.number}
                  />
                </label>
                <label>
                  Seccional
                  <select
                    onChange={(e) =>
                      setLawyerForm({
                        ...lawyerForm,
                        uf: e.target.value,
                        candidates: null,
                      })
                    }
                    value={lawyerForm.uf}
                  >
                    {UFS.map((uf) => (
                      <option key={uf}>{uf}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="secondary-button"
                  disabled={busy || !lawyerForm.userId}
                  type="submit"
                >
                  {busy && !lawyerForm.candidates
                    ? 'Buscando no DJEN…'
                    : 'Buscar no DJEN'}
                </button>
              </form>

              {lawyerForm.candidates && (
                <div className="section-gap">
                  {lawyerForm.candidates.length === 0 ? (
                    <p>
                      Nenhuma publicação para {lawyerForm.number}/
                      {lawyerForm.uf} no último ano. Confira o número e a
                      seccional; se estiverem certos, a OAB pode ser cadastrada
                      assim mesmo.
                    </p>
                  ) : (
                    <>
                      <p>
                        Registros encontrados no DJEN. Marque os que são de{' '}
                        {formLawyer?.name ?? 'o advogado'}:
                      </p>
                      <div className="grid section-gap">
                        {lawyerForm.candidates.map((candidate) => {
                          const summary = candidateSummary(candidate);
                          return (
                            <label className="check" key={summary.key}>
                              <input
                                checked={lawyerForm.selected.has(summary.key)}
                                onChange={(e) => {
                                  const selected = new Set(lawyerForm.selected);
                                  if (e.target.checked)
                                    selected.add(summary.key);
                                  else selected.delete(summary.key);
                                  setLawyerForm({ ...lawyerForm, selected });
                                }}
                                type="checkbox"
                              />
                              <span>
                                <strong>{summary.key}</strong> · {summary.name}
                                <br />
                                <small
                                  className={
                                    summary.warning
                                      ? 'status-tag status-warning'
                                      : 'muted'
                                  }
                                >
                                  {summary.detail}
                                </small>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="inline-actions section-gap">
                <button
                  className="primary-button"
                  disabled={
                    busy ||
                    !lawyerForm.candidates ||
                    (lawyerForm.candidates.length > 0 &&
                      lawyerForm.selected.size === 0)
                  }
                  onClick={saveLawyer}
                  type="button"
                >
                  Cadastrar advogado
                </button>
                <button
                  className="secondary-button"
                  onClick={() => setLawyerForm(null)}
                  type="button"
                >
                  Cancelar
                </button>
              </div>
            </section>
          )}

          <section className="panel section-gap">
            <div className="panel-heading">
              <div>
                <h2>Advogados</h2>
                <p className="muted">
                  Intimações publicadas para estas OABs chegam em Intimações e
                  em Alertas.
                </p>
              </div>
              {manageOabs && !lawyerForm && (
                <button
                  className="primary-button"
                  onClick={() => openLawyerForm()}
                  type="button"
                >
                  Cadastrar advogado
                </button>
              )}
            </div>
            {!withOab.length ? (
              <p className="section-gap">
                Nenhum advogado cadastrado. Sem OAB o DJEN não é consultado e
                nenhuma intimação chega.
              </p>
            ) : (
              <div className="table-wrap section-gap">
                <table>
                  <thead>
                    <tr>
                      <th>Advogado</th>
                      <th>OAB</th>
                      <th>Consulta ao DJEN</th>
                      <th>Novas</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {withOab.map((lawyer) => {
                      const status = sweepStatus(lawyer);
                      const open = processes?.userId === lawyer.id;
                      return (
                        <Fragment key={lawyer.id}>
                          <tr>
                            <td>{lawyer.name}</td>
                            <td>
                              <div className="inline-actions">
                                {lawyer.oabs.map((oab) => (
                                  <span className="inline-actions" key={oab.id}>
                                    <span className="badge">
                                      {formatOab(oab)}
                                    </span>
                                    {manageOabs && (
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
                              </div>
                            </td>
                            <td>
                              <span
                                className={`status-tag status-${status.tone}`}
                              >
                                <i />
                                {status.label}
                              </span>
                            </td>
                            <td>{lawyer.pending || '—'}</td>
                            <td>
                              <div className="inline-actions">
                                <button
                                  aria-expanded={open}
                                  className={
                                    open ? 'primary-button' : 'secondary-button'
                                  }
                                  disabled={busy}
                                  onClick={() => toggleProcesses(lawyer)}
                                  type="button"
                                >
                                  Processos
                                </button>
                                <Link
                                  className="secondary-button"
                                  href={`/intimations?userId=${lawyer.id}`}
                                >
                                  Intimações
                                </Link>
                                {manageOabs && (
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
                                          `Consulta de ${lawyer.name} antecipada. O resultado aparece após o processamento pelo worker.`,
                                        );
                                      })
                                    }
                                    type="button"
                                  >
                                    Consultar agora
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {open && processes && (
                            <tr>
                              <td colSpan={5}>
                                <ProcessList
                                  lawyer={lawyer}
                                  rows={processes.rows}
                                />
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
            {staleTribunals.length > 0 && (
              <p className="muted section-gap">
                Tribunais sem enviar publicações ao DJEN há mais de 7 dias
                (ausência de comunicação deles não significa ausência de
                intimação):{' '}
                {staleTribunals
                  .map((t) => `${t.sigla} (${t.diasSemEnviar ?? '?'} dias)`)
                  .join(', ')}
                .
              </p>
            )}
          </section>
        </>
      )}
    </>
  );
}

/**
 * Processos citados nas publicações das OABs do advogado, inclusive as
 * anteriores ao cadastro. Processo não cadastrado não é consultado no
 * tribunal nem avisado ao cliente.
 */
function ProcessList({
  lawyer,
  rows,
}: {
  lawyer: DjenLawyer;
  rows: DjenLawyerProcess[];
}) {
  if (!rows.length)
    return (
      <p className="muted">
        {lawyer.oabs.some((oab) => oab.baselineAt !== null)
          ? 'Nenhum processo citado nas publicações registradas.'
          : 'Os processos aparecem depois da primeira consulta ao DJEN.'}
      </p>
    );
  return (
    <table>
      <thead>
        <tr>
          <th>Processo</th>
          <th>Tribunal</th>
          <th>Publicações</th>
          <th>Última</th>
          <th>No escritório</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const registration = processRegistration(row);
          return (
            <tr key={row.digits}>
              <td>{formatCnj(row)}</td>
              <td>{row.tribunals.join(', ')}</td>
              <td>
                {row.communications}
                {row.pending > 0 && (
                  <>
                    {' '}
                    <span className="status-tag status-warning">
                      <i />
                      {row.pending} nova(s)
                    </span>
                  </>
                )}
              </td>
              <td>
                {new Date(
                  `${row.last_available_on}T12:00:00`,
                ).toLocaleDateString('pt-BR')}
              </td>
              <td>
                {registration.kind === 'registered' && (
                  <Link href={registration.href}>
                    {row.client_names ?? row.case_title}
                  </Link>
                )}
                {registration.kind === 'available' && (
                  <Link className="secondary-button" href={registration.href}>
                    Cadastrar processo
                  </Link>
                )}
                {registration.kind === 'unsupported' && (
                  <span className="muted">
                    Não cadastrado · tribunal fora da consulta automática
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
