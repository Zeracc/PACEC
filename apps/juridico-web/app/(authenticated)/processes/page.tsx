'use client';

import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api } from '../../../src/lib/api';

type Case = { id: string; title: string; process_number: string };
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
type Delivery = {
  id: string;
  query_id: string | null;
  status: string;
  created_at: string;
};
const deliveryLabels: Record<string, string> = {
  PENDING: 'Aguardando',
  SENDING: 'Enviando',
  ACCEPTED: 'Aceita pelo WhatsApp',
  UNKNOWN: 'Envio incerto — conferir no WhatsApp',
  CANCELED: 'Cancelada',
};
type Latest = {
  snapshot: {
    collectedAt: string;
    movements: { occurredAt: string; description: string }[];
    documents: { id: string; title: string; text: string }[];
  };
  comparison: { baseline: boolean; changed: boolean };
} | null;

// This tab is the judicial-specific replacement for the accounting
// "Processos" tab: legal case tracking, authorized contacts and TJMG
// query results. It intentionally does not reuse @pacec/crm — case
// tracking here has no equivalent in the accounting product, and will
// likely be reworked once eproc automation lands alongside PJe.
export default function ProcessesPage() {
  useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cases, setCases] = useState<Case[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selected, setSelected] = useState('');
  const [grants, setGrants] = useState<Grant[]>([]);
  const [queries, setQueries] = useState<Query[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [latest, setLatest] = useState<Latest>(null);

  async function loadBase() {
    const [c, people, messages] = await Promise.all([
      api<Case[]>('/judicial/cases'),
      api<Contact[]>('/judicial/contacts'),
      api<Delivery[]>('/judicial/deliveries'),
    ]);
    setCases(c);
    setContacts(people);
    setDeliveries(messages);
  }
  async function loadCase(id: string) {
    if (!id) return;
    const [g, q, l] = await Promise.all([
      api<Grant[]>(`/judicial/cases/${id}/grants`),
      api<Query[]>(`/judicial/cases/${id}/queries`),
      api<Latest>(`/judicial/cases/${id}/latest`),
    ]);
    setGrants(g);
    setQueries(q);
    setLatest(l);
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
    // Initial load only.
    void action(loadBase);
  }, []);

  return (
    <main>
      <header>
        <div>
          <p className="eyebrow">PACEC · JURÍDICO</p>
          <h1>Processos</h1>
        </div>
      </header>
      <p>
        Cadastre processos, autorize os contatos verificados e acompanhe as
        consultas do escritório.
      </p>
      <p className="pilot">
        Ambiente de homologação · consultas TJMG de primeiro grau · envio por
        WhatsApp disponível mediante configuração e homologação da instância
        jurídica.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="grid">
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            void action(async () => {
              await api('/judicial/cases', {
                method: 'POST',
                body: JSON.stringify({
                  number: f.get('number'),
                  title: f.get('title'),
                }),
              });
              form.reset();
              await loadBase();
              setNotice('Processo cadastrado.');
            });
          }}
        >
          <h2>Novo processo</h2>
          <label>
            Nome para identificação
            <input name="title" required maxLength={200} />
          </label>
          <label>
            Número CNJ
            <input
              name="number"
              required
              placeholder="0000000-00.0000.8.13.0000"
              pattern="[0-9]{7}-[0-9]{2}\.[0-9]{4}\.8\.13\.[0-9]{4}"
            />
          </label>
          <button disabled={busy}>Cadastrar processo</button>
        </form>
        <form
          className="card"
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
                }),
              });
              form.reset();
              await loadBase();
              setNotice(
                'Contato cadastrado. O acesso ao processo exige aprovação separada.',
              );
            });
          }}
        >
          <h2>Novo contato</h2>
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
          <button disabled={busy}>Cadastrar contato</button>
        </form>
      </div>
      <section className="card">
        <h2>Processos do escritório</h2>
        {!cases.length ? (
          <p>Nenhum processo cadastrado.</p>
        ) : (
          <label>
            Selecione o processo
            <select
              value={selected}
              disabled={busy}
              onChange={(e) => {
                const id = e.target.value;
                setSelected(id);
                setLatest(null);
                setGrants([]);
                setQueries([]);
                void action(() => loadCase(id));
              }}
            >
              <option value="">Selecione</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · {c.process_number}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      <section className="card">
        <h2>Respostas pelo WhatsApp</h2>
        <button
          disabled={busy}
          onClick={() =>
            void action(async () =>
              setDeliveries(await api<Delivery[]>('/judicial/deliveries')),
            )
          }
        >
          Atualizar envios
        </button>
        {!deliveries.length ? (
          <p>Nenhuma resposta registrada.</p>
        ) : (
          deliveries.map((d) => (
            <p key={d.id}>
              {new Date(d.created_at).toLocaleString('pt-BR')} ·{' '}
              {deliveryLabels[d.status] ?? d.status}
              {d.query_id ? ` · Consulta ${d.query_id}` : ''}
            </p>
          ))
        )}
        <p>
          Aceitação pelo provedor não confirma leitura. Envios incertos precisam
          de conferência antes de qualquer reenvio.
        </p>
      </section>
      {selected && (
        <>
          <section className="card">
            <h2>Contatos autorizados</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void action(async () => {
                  await api(`/judicial/cases/${selected}/grants`, {
                    method: 'POST',
                    body: JSON.stringify({
                      contactId: f.get('contact'),
                      identityVerified: true,
                    }),
                  });
                  await loadCase(selected);
                });
              }}
            >
              <label>
                Contato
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
            {!grants.length && <p>Nenhum contato autorizado.</p>}
            {grants.map((g) => (
              <div className="row" key={g.id}>
                <span>
                  {g.name} · {g.verified_phone} ·{' '}
                  {g.revoked_at ? 'Revogado' : 'Autorizado'}
                </span>
                {!g.revoked_at && (
                  <div>
                    <button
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
                          await loadCase(selected);
                          setNotice(
                            'Consulta solicitada. Atualize os resultados após a execução do worker.',
                          );
                        })
                      }
                    >
                      Consultar
                    </button>{' '}
                    <button
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          await api(`/judicial/grants/${g.id}/revoke`, {
                            method: 'POST',
                            body: '{}',
                          });
                          await loadCase(selected);
                        })
                      }
                    >
                      Revogar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
          <section className="card">
            <h2>Consultas</h2>
            <button
              disabled={busy}
              onClick={() => void action(() => loadCase(selected))}
            >
              Atualizar resultados
            </button>
            {!queries.length ? (
              <p>Nenhuma consulta solicitada.</p>
            ) : (
              queries.map((q) => (
                <p key={q.id}>
                  {new Date(q.created_at).toLocaleString('pt-BR')} · {q.status}
                  {q.error_code && ` · ${q.error_code}`}
                </p>
              ))
            )}
            {latest && (
              <>
                <h3>Última coleta completa</h3>
                <p>
                  {new Date(latest.snapshot.collectedAt).toLocaleString(
                    'pt-BR',
                  )}{' '}
                  ·{' '}
                  {latest.comparison.baseline
                    ? 'Referência inicial'
                    : latest.comparison.changed
                      ? 'Alterações detectadas'
                      : 'Sem novidades'}
                </p>
                <h3>Movimentações ({latest.snapshot.movements.length})</h3>
                {latest.snapshot.movements.map((m, i) => (
                  <p key={i}>
                    {m.occurredAt} — {m.description}
                  </p>
                ))}
                <h3>Documentos</h3>
                {latest.snapshot.documents.map((d) => (
                  <details key={d.id}>
                    <summary>{d.title}</summary>
                    <pre>{d.text}</pre>
                  </details>
                ))}
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
