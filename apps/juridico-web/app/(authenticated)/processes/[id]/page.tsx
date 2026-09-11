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

const tribunalLabels: Record<string, string> = {
  TJMG_1G: 'PJe',
  TJMG_1G_EPROC: 'Eproc',
  TJMG_AUTO: 'Detectando automaticamente (PJe → eproc)',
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

  async function load() {
    const [cases, people, g, q, l] = await Promise.all([
      api<Case[]>('/judicial/cases'),
      api<Contact[]>('/judicial/contacts'),
      api<Grant[]>(`/judicial/cases/${caseId}/grants`),
      api<Query[]>(`/judicial/cases/${caseId}/queries`),
      api<Latest>(`/judicial/cases/${caseId}/latest`),
    ]);
    setCaseInfo(cases.find((c) => c.id === caseId) ?? null);
    setContacts(people);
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
    void action(load);
  }, [caseId]);

  const activeGrants = grants.filter((g) => !g.revoked_at);

  return (
    <main>
      <header className="page-header">
        <div>
          <p className="eyebrow">
            <Link href="/processes">Processos</Link> · Detalhe
          </p>
          <h1>{caseInfo?.title ?? 'Processo'}</h1>
          {caseInfo && (
            <p>
              {caseInfo.process_number} ·{' '}
              {tribunalLabels[caseInfo.tribunal] ?? caseInfo.tribunal}
            </p>
          )}
        </div>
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
            <h2>Contatos autorizados</h2>
            <p className="muted">
              Sem um contato autorizado a consulta ao tribunal não fica
              disponível — é a garantia de que só quem teve identidade e vínculo
              verificados pelo escritório recebe informação do processo.
            </p>
          </div>
        </div>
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
            telefone e a autorização deste contato para acompanhar o processo.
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
        {!grants.length && (
          <p className="muted section-gap">
            Nenhum contato autorizado ainda — sem isso o processo fica
            registrado mas não é possível solicitar consulta ao tribunal.
          </p>
        )}
        {grants.map((g) => (
          <div className="dead-letter" key={g.id}>
            <span>
              {g.name} · {g.verified_phone} ·{' '}
              {g.revoked_at ? 'Revogado' : 'Autorizado'}
            </span>
            {!g.revoked_at && (
              <div className="inline-actions">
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
        ))}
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
                {new Date(latest.snapshot.collectedAt).toLocaleString('pt-BR')}{' '}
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
      )}
    </main>
  );
}
