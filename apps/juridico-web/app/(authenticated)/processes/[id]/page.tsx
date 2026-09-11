'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import { api } from '../../../../src/lib/api';

type Case = {
  id: string;
  title: string;
  process_number: string;
  tribunal: string;
  assigned_lawyer_id: string | null;
  lawyer_name: string | null;
};
type Contact = { id: string; name: string; phone: string };
type Grant = {
  id: string;
  name: string;
  verified_phone: string;
  revoked_at: string | null;
};
type Query = {
  id: string;
  status: string;
  created_at: string;
  error_code: string | null;
};
type Latest = {
  snapshot: {
    collectedAt: string;
    movements: { occurredAt: string; description: string }[];
    documents: { id: string; title: string; text: string }[];
  };
  comparison: { baseline: boolean; changed: boolean };
} | null;
type Lawyer = { id: string; name: string; role: string };
type Alert = {
  id: string;
  category: string;
  content: string;
  due_at: string | null;
  resolved_at: string | null;
  created_at: string;
};

const tribunalLabels: Record<string, string> = {
  TJMG_1G: 'PJe',
  TJMG_1G_EPROC: 'Eproc',
  TJMG_AUTO: 'Detectando automaticamente (PJe → eproc)',
};
const alertCategoryLabels: Record<string, string> = {
  PRAZO: 'Prazo processual',
  PENDENCIA: 'Pendência',
  RETORNO: 'Aguardando retorno',
  OUTRO: 'Outro',
};
const queryStatusLabels: Record<string, string> = {
  PENDING: 'Aguardando',
  PROCESSING: 'Processando',
  COMPLETED: 'Concluída',
  FAILED: 'Falhou',
  CANCELED: 'Cancelada',
};
const queryStatusTagClass: Record<string, string> = {
  PENDING: 'status-tag status-info',
  PROCESSING: 'status-tag status-warning',
  COMPLETED: 'status-tag status-success',
  FAILED: 'status-tag status-danger',
  CANCELED: 'status-tag status-danger',
};

// Detalhe de um processo: contatos autorizados, histórico de consultas e o
// resultado da última coleta. Sem endpoint GET /judicial/cases/:id
// dedicado — reaproveita a lista completa (listCases já é barata pro
// volume esperado num escritório) e filtra pelo id da rota.
export default function ProcessDetailPage() {
  const params = useParams<{ id: string }>();
  const caseId = params.id;
  useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [caseInfo, setCaseInfo] = useState<Case | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [queries, setQueries] = useState<Query[]>([]);
  const [latest, setLatest] = useState<Latest>(null);
  const [showNewContact, setShowNewContact] = useState(false);
  // Formulário de "autorizar contato" (existente ou novo) fica escondido
  // por padrão assim que já existe alguém autorizado — o próximo passo
  // relevante nesse ponto já está visível na lista logo acima, não faz
  // sentido manter o formulário de cadastro em destaque pra sempre.
  const [showAddContact, setShowAddContact] = useState(false);
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [showNewAlert, setShowNewAlert] = useState(false);
  // id do grant com o formulário de "trocar número" aberto — no máximo um
  // por vez, evita abrir vários e confundir qual contato está sendo
  // trocado.
  const [replacingGrantId, setReplacingGrantId] = useState<string | null>(null);

  async function load() {
    const [cases, people, g, q, l, users, a] = await Promise.all([
      api<Case[]>('/judicial/cases'),
      api<Contact[]>('/judicial/contacts'),
      api<Grant[]>(`/judicial/cases/${caseId}/grants`),
      api<Query[]>(`/judicial/cases/${caseId}/queries`),
      api<Latest>(`/judicial/cases/${caseId}/latest`),
      api<Lawyer[]>('/users').catch(() => []),
      api<Alert[]>(`/judicial/cases/${caseId}/alerts`),
    ]);
    setCaseInfo(cases.find((c) => c.id === caseId) ?? null);
    setContacts(people);
    setGrants(g);
    setQueries(q);
    setLatest(l);
    setLawyers(users.filter((u) => u.role !== 'VIEWER'));
    setAlerts(a);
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
    void action(load);
  }, [caseId]);

  const activeGrants = grants.filter((g) => !g.revoked_at);

  return (
    <main>
      <Link className="back-link" href="/processes">
        ← Voltar para Processos
      </Link>
      <header className="page-header">
        <div>
          <p className="eyebrow">PACEC · JURÍDICO · Detalhe do processo</p>
          <h1>{caseInfo?.title ?? 'Processo'}</h1>
          {caseInfo && (
            <p>
              {caseInfo.process_number} ·{' '}
              {tribunalLabels[caseInfo.tribunal] ?? caseInfo.tribunal}
            </p>
          )}
        </div>
        {caseInfo && (
          <label>
            Advogado responsável
            <select
              disabled={busy}
              onChange={(e) =>
                void action(async () => {
                  await api(`/judicial/cases/${caseId}/lawyer`, {
                    method: 'POST',
                    body: JSON.stringify({ userId: e.target.value || null }),
                  });
                  await load();
                })
              }
              value={caseInfo.assigned_lawyer_id ?? ''}
            >
              <option value="">Sem responsável</option>
              {lawyers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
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
            <h2>Alertas de urgência</h2>
            <p className="muted">
              Prazo, pendência ou retorno pendente — aparece em Alertas pro
              advogado responsável e, se ele tiver WhatsApp cadastrado, chega
              por lá também.
            </p>
          </div>
          <button
            className="secondary-button"
            onClick={() => setShowNewAlert((current) => !current)}
          >
            {showNewAlert ? 'Fechar' : '+ Novo alerta'}
          </button>
        </div>
        {showNewAlert && (
          <form
            className="section-gap"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              const dueAtRaw = f.get('dueAt');
              void action(async () => {
                await api(`/judicial/cases/${caseId}/alerts`, {
                  method: 'POST',
                  body: JSON.stringify({
                    category: f.get('category'),
                    content: f.get('content'),
                    dueAt:
                      dueAtRaw && String(dueAtRaw)
                        ? new Date(String(dueAtRaw)).toISOString()
                        : undefined,
                  }),
                });
                form.reset();
                setShowNewAlert(false);
                await load();
                setNotice(
                  caseInfo?.assigned_lawyer_id
                    ? 'Alerta registrado e advogado responsável notificado.'
                    : 'Alerta registrado. Sem advogado responsável vinculado, ninguém foi notificado — só fica visível aqui.',
                );
              });
            }}
          >
            <label>
              Categoria
              <select name="category" required>
                {Object.entries(alertCategoryLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Descrição
              <textarea name="content" required maxLength={1000} rows={3} />
            </label>
            <label>
              Vencimento (opcional)
              <input name="dueAt" type="date" />
            </label>
            <button disabled={busy}>Registrar alerta</button>
          </form>
        )}
        {!alerts.length && (
          <p className="muted section-gap">Nenhum alerta registrado.</p>
        )}
        {alerts.map((a) => (
          <div className="dead-letter" key={a.id}>
            <span>
              <strong>{alertCategoryLabels[a.category] ?? a.category}</strong>
              {' · '}
              {a.content}
              {a.due_at &&
                ` · vence ${new Date(a.due_at).toLocaleDateString('pt-BR')}`}
              {a.resolved_at ? ' · Resolvido' : ''}
            </span>
            {!a.resolved_at && (
              <button
                className="secondary-button"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    await api(`/judicial/alerts/${a.id}/resolve`, {
                      method: 'POST',
                      body: '{}',
                    });
                    await load();
                  })
                }
              >
                Marcar resolvido
              </button>
            )}
          </div>
        ))}
      </section>
      <section className="panel section-gap">
        <div className="panel-heading">
          <div>
            <h2>Contatos autorizados</h2>
            <p className="muted">
              Sem um contato autorizado a consulta ao tribunal não fica
              disponível — é a garantia de que só quem teve identidade e vínculo
              verificados pelo escritório recebe informação do processo.
            </p>
          </div>
          {!!activeGrants.length && (
            <button
              className="secondary-button"
              onClick={() => setShowAddContact((current) => !current)}
            >
              {showAddContact ? 'Fechar' : '+ Autorizar outro contato'}
            </button>
          )}
        </div>
        {!grants.length && (
          <p className="muted section-gap">
            Nenhum contato autorizado ainda — sem isso o processo fica
            registrado mas não é possível solicitar consulta ao tribunal.
          </p>
        )}
        <div className="judicial-contact-cards section-gap">
          {grants.map((g) => (
            <div className="judicial-contact-card" key={g.id}>
              <div className="judicial-contact-row">
                <div className="judicial-contact-identity">
                  <strong>{g.name}</strong>
                  <small>{g.verified_phone}</small>
                </div>
                <div className="judicial-contact-meta">
                  <span
                    className={
                      g.revoked_at
                        ? 'judicial-contact-status revoked'
                        : 'judicial-contact-status active'
                    }
                  >
                    {g.revoked_at ? 'Revogado' : 'Autorizado'}
                  </span>
                  {!g.revoked_at && (
                    <div className="inline-actions">
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await api('/judicial/queries', {
                              method: 'POST',
                              body: JSON.stringify({
                                grantId: g.id,
                                requestKey: crypto.randomUUID(),
                              }),
                            });
                            await load();
                            setNotice(
                              'Consulta solicitada. Atualize os resultados após a execução do worker.',
                            );
                          })
                        }
                      >
                        Consultar
                      </button>
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() =>
                          setReplacingGrantId((current) =>
                            current === g.id ? null : g.id,
                          )
                        }
                      >
                        {replacingGrantId === g.id ? 'Fechar' : 'Trocar número'}
                      </button>
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await api(`/judicial/grants/${g.id}/revoke`, {
                              method: 'POST',
                              body: '{}',
                            });
                            await load();
                          })
                        }
                      >
                        Revogar
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {replacingGrantId === g.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    void action(async () => {
                      await api(`/judicial/grants/${g.id}/replace`, {
                        method: 'POST',
                        body: JSON.stringify({
                          name: f.get('name'),
                          phone: f.get('phone'),
                          identityVerified: true,
                        }),
                      });
                      setReplacingGrantId(null);
                      await load();
                      setNotice(
                        'Número trocado — o acesso anterior foi revogado e o novo já está autorizado.',
                      );
                    });
                  }}
                >
                  <p className="muted">
                    O acesso pelo número atual ({g.verified_phone}) será
                    revogado e um novo contato, aprovado — mesma verificação de
                    identidade de um cadastro novo.
                  </p>
                  <label>
                    Nome do cliente
                    <input
                      name="name"
                      required
                      minLength={2}
                      defaultValue={g.name}
                    />
                  </label>
                  <label>
                    Novo WhatsApp, com país e DDD
                    <input
                      name="phone"
                      type="tel"
                      required
                      placeholder="+5531999999999"
                    />
                  </label>
                  <label className="check">
                    <input type="checkbox" required /> Confirmei a identidade e
                    o novo telefone deste contato.
                  </label>
                  <button disabled={busy}>Confirmar troca</button>
                </form>
              )}
            </div>
          ))}
        </div>
        {(!activeGrants.length || showAddContact) && (
          <div className="judicial-contact-add section-gap">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void action(async () => {
                  await api(`/judicial/cases/${caseId}/grants`, {
                    method: 'POST',
                    body: JSON.stringify({
                      contactId: f.get('contact'),
                      identityVerified: true,
                    }),
                  });
                  setShowAddContact(false);
                  await load();
                  setNotice('Contato autorizado. Já é possível consultar.');
                });
              }}
            >
              <label>
                Contato já cadastrado
                <select name="contact" required>
                  <option value="">Selecione</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.phone}
                    </option>
                  ))}
                </select>
              </label>
              <label className="check">
                <input type="checkbox" required /> Confirmei a identidade, o
                telefone e a autorização deste contato para acompanhar o
                processo.
              </label>
              <button disabled={busy}>Aprovar acesso</button>
            </form>
            <button
              className="secondary-button section-gap"
              onClick={() => setShowNewContact((current) => !current)}
            >
              {showNewContact ? 'Fechar' : 'Cadastrar um novo contato'}
            </button>
            {showNewContact && (
              <form
                className="section-gap"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  void action(async () => {
                    await api('/judicial/contacts', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: f.get('name'),
                        phone: f.get('phone'),
                        email: f.get('email') || undefined,
                      }),
                    });
                    form.reset();
                    setShowNewContact(false);
                    await load();
                    setNotice(
                      'Contato cadastrado. Selecione-o acima para autorizar o acesso.',
                    );
                  });
                }}
              >
                <label>
                  Nome
                  <input name="name" required minLength={2} />
                </label>
                <label>
                  WhatsApp com país e DDD
                  <input
                    name="phone"
                    type="tel"
                    required
                    placeholder="+5531999999999"
                  />
                </label>
                <label>
                  E-mail (opcional)
                  <input
                    name="email"
                    type="email"
                    placeholder="cliente@exemplo.com"
                  />
                </label>
                <button disabled={busy}>Cadastrar contato</button>
              </form>
            )}
          </div>
        )}
      </section>
      {!!activeGrants.length && (
        <section className="panel section-gap">
          <div className="panel-heading">
            <h2>Consultas</h2>
            <button
              className="secondary-button"
              disabled={busy}
              onClick={() => void action(load)}
            >
              Atualizar resultados
            </button>
          </div>
          {!queries.length ? (
            <p>Nenhuma consulta solicitada.</p>
          ) : (
            <div className="judicial-info-cards">
              {queries.map((q) => (
                <div className="judicial-info-card" key={q.id}>
                  <strong>
                    {new Date(q.created_at).toLocaleString('pt-BR')}
                  </strong>
                  <div className="judicial-info-card-meta">
                    <span
                      className={queryStatusTagClass[q.status] ?? 'status-tag'}
                    >
                      {queryStatusLabels[q.status] ?? q.status}
                    </span>
                    {q.error_code && (
                      <span className="muted">{q.error_code}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {latest && (
            <>
              <h3 className="section-gap">Última coleta completa</h3>
              <div className="judicial-info-card">
                <strong>
                  {new Date(latest.snapshot.collectedAt).toLocaleString(
                    'pt-BR',
                  )}
                </strong>
                <span
                  className={
                    latest.comparison.baseline
                      ? 'status-tag status-info'
                      : latest.comparison.changed
                        ? 'status-tag status-warning'
                        : 'status-tag status-success'
                  }
                >
                  {latest.comparison.baseline
                    ? 'Referência inicial'
                    : latest.comparison.changed
                      ? 'Alterações detectadas'
                      : 'Sem novidades'}
                </span>
              </div>
              <details className="judicial-collapsible section-gap">
                <summary>
                  <h3 className="judicial-collapsible-title">
                    <span className="judicial-collapsible-label">
                      Movimentações
                      <span className="judicial-collapsible-count">
                        {latest.snapshot.movements.length}
                      </span>
                    </span>
                    <span className="judicial-collapsible-hint">
                      <span
                        aria-hidden="true"
                        className="judicial-collapsible-chevron"
                      >
                        ›
                      </span>
                      Exibir / ocultar
                    </span>
                  </h3>
                </summary>
                <div className="judicial-collapsible-body">
                  {!latest.snapshot.movements.length ? (
                    <p className="muted">Nenhuma movimentação coletada.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Data</th>
                            <th>Descrição</th>
                          </tr>
                        </thead>
                        <tbody>
                          {latest.snapshot.movements.map((m, i) => (
                            <tr key={i}>
                              <td className="judicial-movement-date-cell">
                                {m.occurredAt}
                              </td>
                              <td className="judicial-movement-description-cell">
                                {m.description}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </details>
              <h3 className="section-gap">Documentos</h3>
              {!latest.snapshot.documents.length && (
                <p className="muted">Nenhum documento coletado.</p>
              )}
              {latest.snapshot.documents.map((d) => (
                <details className="judicial-document" key={d.id}>
                  <summary>{d.title}</summary>
                  <div className="judicial-document-text">{d.text}</div>
                </details>
              ))}
            </>
          )}
        </section>
      )}
    </main>
  );
}
