'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../../src/components/app-shell';
import { Icon } from '../../../../src/components/icons';
import { api, ApiError } from '../../../../src/lib/api';
import {
  type CaseGrant,
  type CaseQuery,
  formatClientDocument,
  hasWhatsApp,
  visibleQueries,
} from '../../../../src/lib/case-contacts';
import {
  canNotify,
  type CaseIntimation,
  intimationDecision,
  intimationQueryStatus,
  intimationStage,
} from '../../../../src/lib/case-intimations';
import { deliveryRetry } from '../../../../src/lib/deliveries';
import { communicationText } from '../../../../src/lib/djen-intimations';

type Case = {
  id: string;
  title: string;
  process_number: string;
  tribunal: string;
  assigned_lawyer_id: string | null;
  lawyer_name: string | null;
};
type Contact = { id: string; name: string; phone: string };
type Latest = {
  snapshot: {
    collectedAt: string;
    movements: { occurredAt: string; description: string }[];
    documents: { id: string; title: string; text: string }[];
  };
  comparison: { baseline: boolean; changed: boolean };
  created_at: string;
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
const documentTypes = ['CPF', 'RG'] as const;

// Detalhe de um processo: contatos autorizados (só os em vigor — revogados
// ficam no banco e na auditoria), consultas em andamento ou com falha e o
// resultado da última coleta. Sem endpoint GET /judicial/cases/:id
// dedicado — reaproveita a lista completa (listCases já é barata pro
// volume esperado num escritório) e filtra pelo id da rota.
export default function ProcessDetailPage() {
  const params = useParams<{ id: string }>();
  const caseId = params.id;
  const user = useCurrentUser();
  const [intimations, setIntimations] = useState<CaseIntimation[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [caseInfo, setCaseInfo] = useState<Case | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [grants, setGrants] = useState<CaseGrant[]>([]);
  const [queries, setQueries] = useState<CaseQuery[]>([]);
  const [latest, setLatest] = useState<Latest>(null);
  const [showNewContact, setShowNewContact] = useState(false);
  // Autorizar cliente sem WhatsApp, por CPF ou RG, no lugar do contato.
  const [addWithoutWhatsApp, setAddWithoutWhatsApp] = useState(false);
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
    const [cases, people, g, q, l, users, a, i] = await Promise.all([
      api<Case[]>('/judicial/cases'),
      api<Contact[]>('/judicial/contacts'),
      api<CaseGrant[]>(`/judicial/cases/${caseId}/grants`),
      api<CaseQuery[]>(`/judicial/cases/${caseId}/queries`),
      api<Latest>(`/judicial/cases/${caseId}/latest`),
      api<Lawyer[]>('/users').catch(() => []),
      api<Alert[]>(`/judicial/cases/${caseId}/alerts`),
      api<CaseIntimation[]>(`/judicial/cases/${caseId}/intimations`),
    ]);
    setIntimations(i);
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

  // A API só devolve vínculos em vigor.
  const activeGrants = grants;
  const shownQueries = visibleQueries(queries);

  return (
    <main>
      <Link className="back-link" href="/processes">
        <Icon name="arrowLeft" size={15} /> Voltar para Processos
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
      {!!intimations.length && (
        <section className="panel section-gap">
          <div className="panel-heading">
            <div>
              <h2>Intimações do DJEN</h2>
              <p className="muted">
                Publicações recebidas pelas OABs do escritório para este
                processo. Cada uma mostra primeiro a intimação e, abaixo, o que
                vai ou não para o cliente. O sistema não calcula prazo.
              </p>
            </div>
          </div>
          {intimations.map((item) => (
            <IntimationCard
              grants={activeGrants}
              caseId={caseId}
              busy={busy}
              canDecide={user.role !== 'VIEWER'}
              item={item}
              key={item.djen_id}
              onDecided={(message) =>
                void action(async () => {
                  await load();
                  setNotice(message);
                })
              }
              run={action}
            />
          ))}
        </section>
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
              Sem um cliente autorizado a consulta ao tribunal não fica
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
        {!activeGrants.length && (
          <p className="muted section-gap">
            Nenhum contato autorizado — sem isso o processo fica registrado mas
            não é possível solicitar consulta ao tribunal.
          </p>
        )}
        <div className="judicial-contact-cards section-gap">
          {activeGrants.map((g) => {
            const document = formatClientDocument(g);
            const withPhone = hasWhatsApp(g);
            return (
              <div className="judicial-contact-card" key={g.id}>
                <div className="judicial-contact-row">
                  <div className="judicial-contact-identity">
                    <span className="judicial-contact-name-row">
                      <strong>{g.name}</strong>
                      <span
                        className={
                          withPhone
                            ? 'judicial-contact-status active'
                            : 'judicial-contact-status no-whatsapp'
                        }
                      >
                        {withPhone
                          ? 'Autorizado'
                          : 'Sem WhatsApp · só consulta'}
                      </span>
                    </span>
                    <small>
                      {[g.verified_phone, document].filter(Boolean).join(' · ')}
                    </small>
                  </div>
                  <div className="judicial-contact-meta">
                    <div className="inline-actions">
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            let message =
                              'Consulta solicitada. Atualize os resultados após a execução do worker.';
                            try {
                              await api('/judicial/queries', {
                                method: 'POST',
                                body: JSON.stringify({
                                  grantId: g.id,
                                  requestKey: crypto.randomUUID(),
                                }),
                              });
                            } catch (e) {
                              // Pedir de novo enquanto a consulta anterior
                              // roda não é falha: a fila já tem o pedido.
                              if (!(e instanceof ApiError && e.status === 409))
                                throw e;
                              message = e.message;
                            }
                            await load();
                            setNotice(message);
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
                        {replacingGrantId === g.id
                          ? 'Fechar'
                          : withPhone
                            ? 'Trocar número'
                            : 'Cadastrar WhatsApp'}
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
                            setNotice(
                              'Acesso revogado. O registro continua na auditoria do processo.',
                            );
                          })
                        }
                      >
                        Revogar
                      </button>
                    </div>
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
                          withPhone
                            ? 'Número trocado — o acesso anterior foi revogado e o novo já está autorizado.'
                            : 'WhatsApp cadastrado — o cliente passa a receber os avisos que você aprovar.',
                        );
                      });
                    }}
                  >
                    <p className="muted">
                      {withPhone
                        ? `O acesso pelo número atual (${g.verified_phone}) será revogado e um novo contato, aprovado — mesma verificação de identidade de um cadastro novo.`
                        : `O vínculo só para consulta será substituído por um com WhatsApp, mantendo ${document ?? 'o documento'}. A partir daí o cliente pode receber os avisos que você aprovar.`}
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
                      {withPhone
                        ? 'Novo WhatsApp, com país e DDD'
                        : 'WhatsApp do cliente, com país e DDD'}
                      <input
                        name="phone"
                        type="tel"
                        required
                        placeholder="+5531999999999"
                      />
                    </label>
                    <label className="check">
                      <input type="checkbox" required /> Confirmei a identidade
                      e o telefone deste contato.
                    </label>
                    <button className="primary-button" disabled={busy}>
                      {withPhone ? 'Confirmar troca' : 'Cadastrar WhatsApp'}
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
        {(!activeGrants.length || showAddContact) && (
          <div className="judicial-contact-add section-gap">
            <label className="check">
              <input
                checked={addWithoutWhatsApp}
                onChange={(e) => setAddWithoutWhatsApp(e.target.checked)}
                type="checkbox"
              />{' '}
              O cliente não possui WhatsApp. Vincular pelo CPF ou RG, só para
              consulta.
            </label>
            {addWithoutWhatsApp ? (
              <form
                className="section-gap"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  void action(async () => {
                    await api(`/judicial/cases/${caseId}/grants`, {
                      method: 'POST',
                      body: JSON.stringify({
                        client: {
                          name: f.get('name'),
                          documentType: f.get('documentType'),
                          document: f.get('document'),
                        },
                        identityVerified: true,
                        withoutWhatsAppAcknowledged: true,
                      }),
                    });
                    form.reset();
                    setAddWithoutWhatsApp(false);
                    setShowAddContact(false);
                    await load();
                    setNotice(
                      'Cliente vinculado pelo documento. Já é possível consultar; nada é enviado a ele.',
                    );
                  });
                }}
              >
                <p className="judicial-warning-note">
                  Sem WhatsApp, o sistema não envia nada ao cliente: nem aviso
                  de intimação, nem resumo, nem resposta automática. O vínculo
                  serve para o escritório consultar e repassar o andamento. Se o
                  cliente passar a ter WhatsApp, use Cadastrar WhatsApp no
                  contato.
                </p>
                <label>
                  Nome do cliente
                  <input name="name" required minLength={2} maxLength={120} />
                </label>
                <label>
                  Documento do cliente
                  <select name="documentType" required>
                    {documentTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Número do documento
                  <input
                    name="document"
                    required
                    maxLength={30}
                    placeholder="000.000.000-00"
                  />
                </label>
                <label className="check">
                  <input type="checkbox" required /> Confirmei a identidade e o
                  documento deste cliente e o vínculo dele com o processo.
                </label>
                <button className="primary-button" disabled={busy}>
                  Vincular sem WhatsApp
                </button>
              </form>
            ) : (
              <>
                <form
                  className="section-gap"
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
                  <button className="primary-button" disabled={busy}>
                    Aprovar acesso
                  </button>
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
                    <button className="primary-button" disabled={busy}>
                      Cadastrar contato
                    </button>
                  </form>
                )}
              </>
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
          {latest && (
            <p className="section-gap">
              Última coleta concluída em{' '}
              {new Date(latest.created_at).toLocaleString('pt-BR')}.
            </p>
          )}
          {!shownQueries.length ? (
            <p className="muted section-gap">
              {queries.length
                ? 'Nenhuma consulta em andamento.'
                : 'Nenhuma consulta solicitada.'}
            </p>
          ) : (
            <div className="judicial-info-cards section-gap">
              {shownQueries.map((q) => (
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
                  {q.status === 'FAILED' && (
                    <div className="inline-actions">
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await api(`/judicial/queries/${q.id}/retry`, {
                              method: 'POST',
                            });
                            await load();
                            setNotice(
                              'Consulta devolvida à fila. Atualize os resultados após a execução do worker.',
                            );
                          })
                        }
                      >
                        Tentar novamente
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {latest && (
            <>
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
                    latest.snapshot.movements.map((m, i) => (
                      <div className="judicial-movement" key={i}>
                        <span className="judicial-movement-date">
                          {m.occurredAt}
                        </span>
                        <p>{m.description}</p>
                      </div>
                    ))
                  )}
                </div>
              </details>
              <h3 className="section-gap-xl">Documentos</h3>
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

function IntimationCard({
  caseId,
  item,
  grants,
  busy,
  canDecide,
  run,
  onDecided,
}: {
  caseId: string;
  item: CaseIntimation;
  grants: CaseGrant[];
  busy: boolean;
  canDecide: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  onDecided: (message: string) => void;
}) {
  // Aviso e resumo só vão para quem tem WhatsApp; cliente sem número fica
  // de fora da lista (entrega 010).
  const reachable = grants.filter(hasWhatsApp);
  const [summary, setSummary] = useState(item.draft);
  const [grantId, setGrantId] = useState(reachable[0]?.id ?? '');
  const [confirmingResend, setConfirmingResend] = useState(false);
  const query = intimationQueryStatus(item);
  const decision = intimationDecision(item);
  const stage = intimationStage(item);
  const resend = deliveryRetry(item.notice_status ?? '');
  const path = `/judicial/cases/${caseId}/intimations/${item.djen_id}`;
  return (
    <article className="judicial-intimation-card section-gap">
      <header className="judicial-intimation-header">
        <div>
          <strong>{item.headline}</strong>
          <small>
            Disponibilizada em{' '}
            {new Date(`${item.available_on}T12:00:00`).toLocaleDateString(
              'pt-BR',
            )}{' '}
            · {item.tribunal} — {item.court_unit}
          </small>
        </div>
        <span className={`status-tag status-${stage.tone}`}>
          <i />
          {stage.label}
        </span>
      </header>
      <section className="judicial-intimation-block">
        <h3>
          <span className="judicial-intimation-step">1</span>
          Intimação recebida
        </h3>
        <p className="muted">
          O que foi publicado no DJEN, para a sua análise. Nada deste bloco é
          enviado ao cliente.
        </p>
        <dl className="judicial-intimation-facts">
          <div>
            <dt>Processo</dt>
            <dd>{item.process_number}</dd>
          </div>
          <div>
            <dt>Movimento</dt>
            <dd>{item.movement}</dd>
          </div>
          <div>
            <dt>Tipo</dt>
            <dd>{item.communication_type}</dd>
          </div>
          <div>
            <dt>Recebida por</dt>
            <dd>{item.lawyer_names}</dd>
          </div>
        </dl>
        {item.pending && (
          <p className="judicial-intimation-action">
            <strong>O que fazer:</strong> {item.action}
          </p>
        )}
        {(!item.active || !item.matched) && (
          <div className="inline-actions">
            {!item.active && (
              <span className="status-tag status-danger">
                <i />
                Cancelada no tribunal
              </span>
            )}
            {!item.matched && (
              <span className="status-tag status-warning">
                <i />
                OAB do escritório fora da lista de advogados — conferir
                destinatário
              </span>
            )}
          </div>
        )}
        <div className="judicial-intimation-query">
          <span className="judicial-intimation-label">
            Consulta ao tribunal
          </span>
          <span className={`status-tag status-${query.tone}`}>
            <i />
            {query.label}
          </span>
          {query.detail && <p className="muted">{query.detail}</p>}
          {!!item.added_movements?.length && !item.query_baseline && (
            <ul>
              {item.added_movements.map((movement, index) => (
                <li key={index}>
                  {movement.occurredAt}: {movement.description}
                </li>
              ))}
            </ul>
          )}
        </div>
        <details className="judicial-intimation-full-text">
          <summary>Ler o inteiro teor da publicação</summary>
          <p>{communicationText(item.content)}</p>
          {item.link && (
            <a
              className="secondary-button"
              href={item.link}
              rel="noopener noreferrer"
              target="_blank"
            >
              Abrir no tribunal
            </a>
          )}
        </details>
      </section>
      <section className="judicial-intimation-block judicial-intimation-client">
        <h3>
          <span className="judicial-intimation-step">2</span>
          Comunicação ao cliente
        </h3>
        <ol className="judicial-intimation-flow">
          <li>
            Você revisa o resumo abaixo e aprova, ou registra que não vai
            comunicar.
          </li>
          <li>
            O cliente recebe no WhatsApp um aviso curto, sem o conteúdo, pedindo
            que responda VER.
          </li>
          <li>Só quando ele responde VER recebe o resumo que você aprovou.</li>
        </ol>
        {decision && (
          <div className="inline-actions">
            <span className={`status-tag status-${decision.tone}`}>
              <i />
              {decision.label}
            </span>
          </div>
        )}
        {item.notice_summary && (
          <div className="judicial-intimation-summary">
            <span className="judicial-intimation-label">
              Resumo aprovado por {item.notice_approved_by_name ?? '—'} para{' '}
              {item.notice_contact_name ?? '—'}
            </span>
            <p>{item.notice_summary}</p>
          </div>
        )}
        {canDecide && item.notice_id && item.notice_status === 'UNKNOWN' && (
          <>
            {confirmingResend && resend.warning && (
              <p className="muted">{resend.warning}</p>
            )}
            <div className="inline-actions">
              <button
                className="secondary-button"
                disabled={busy}
                onClick={() => {
                  if (!confirmingResend) {
                    setConfirmingResend(true);
                    return;
                  }
                  void run(async () => {
                    await api(`/judicial/deliveries/${item.notice_id}/retry`, {
                      method: 'POST',
                      body: JSON.stringify({ confirmUncertain: true }),
                    });
                    setConfirmingResend(false);
                    onDecided(
                      'Aviso devolvido à fila. O worker revalida a autorização do cliente antes de enviar.',
                    );
                  });
                }}
                type="button"
              >
                {confirmingResend
                  ? 'Confirmar reenvio do aviso'
                  : 'Reenviar aviso'}
              </button>
              {confirmingResend && (
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setConfirmingResend(false)}
                  type="button"
                >
                  Cancelar
                </button>
              )}
            </div>
          </>
        )}
        {canDecide && canNotify(item) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                await api(`${path}/notice`, {
                  method: 'POST',
                  body: JSON.stringify({
                    grantId,
                    summary,
                    recipientConfirmed: f.get('recipientConfirmed') === 'on',
                  }),
                });
                onDecided(
                  'Aviso aprovado. O cliente recebe o aviso curto e, ao responder VER, o resumo revisado.',
                );
              });
            }}
          >
            {!reachable.length ? (
              <p className="judicial-warning-note">
                {grants.length
                  ? 'O cliente deste processo não tem WhatsApp cadastrado: o sistema não tem como avisá-lo. Repasse o andamento pelo seu canal e registre em Não comunicar, ou cadastre o WhatsApp em Contatos autorizados.'
                  : 'Sem contato autorizado neste processo — não há a quem comunicar.'}
              </p>
            ) : (
              <>
                <label>
                  Contato que recebe
                  <select
                    onChange={(e) => setGrantId(e.target.value)}
                    required
                    value={grantId}
                  >
                    {reachable.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.verified_phone}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Resumo que o cliente recebe ao responder VER
                  <small className="muted">
                    Montado só com o cabeçalho da publicação, sem o inteiro
                    teor. Revise e ajuste antes de aprovar.
                  </small>
                  <textarea
                    maxLength={1000}
                    onChange={(e) => setSummary(e.target.value)}
                    required
                    rows={4}
                    value={summary}
                  />
                </label>
                {!item.matched && (
                  <label className="check">
                    <input name="recipientConfirmed" required type="checkbox" />{' '}
                    Conferi que esta comunicação é deste processo e se dirige ao
                    escritório.
                  </label>
                )}
              </>
            )}
            <div className="inline-actions section-gap">
              {!!reachable.length && (
                <button className="primary-button" disabled={busy}>
                  Aprovar e enviar aviso
                </button>
              )}
              {item.pending && (
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      await api(`${path}/dismiss`, {
                        method: 'POST',
                        body: '{}',
                      });
                      onDecided(
                        'Registrado: esta intimação não será comunicada ao cliente.',
                      );
                    });
                  }}
                  type="button"
                >
                  Não comunicar
                </button>
              )}
            </div>
          </form>
        )}
      </section>
    </article>
  );
}
