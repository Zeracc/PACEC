'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api } from '../../../src/lib/api';

type Case = {
  id: string;
  title: string;
  process_number: string;
  tribunal: string;
  created_at: string;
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
const tribunalLabels: Record<string, string> = {
  TJMG_1G: 'PJe',
  TJMG_1G_EPROC: 'Eproc',
  TJMG_AUTO: 'Detectando…',
};

// Lista + cadastro rápido de processos. Contatos, autorizações, consultas
// e o resultado da última coleta ficam na tela de detalhe
// (processes/[id]) — antes tudo isso vivia empilhado aqui numa página só,
// difícil de escanear. O jeito mais rápido de cadastrar um processo
// vinculado a um cliente comercial é pela tela de Leads (ação "Cadastrar
// processo" por linha) — aqui fica o cadastro avulso (sem lead de origem)
// e o acompanhamento de todos os processos do escritório.
export default function ProcessesPage() {
  useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cases, setCases] = useState<Case[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);

  async function loadBase() {
    const [c, messages] = await Promise.all([
      api<Case[]>('/judicial/cases'),
      api<Delivery[]>('/judicial/deliveries'),
    ]);
    setCases(c);
    setDeliveries(messages);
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
        consultas do escritório. Um processo já ligado a um lead comercial é
        mais rápido de cadastrar direto pela tela de Leads.
      </p>
      <p className="pilot">
        Ambiente de homologação · consultas TJMG de primeiro grau (PJe e eproc)
        · envio por WhatsApp disponível mediante configuração e homologação da
        instância jurídica.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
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
            setNotice(
              'Processo cadastrado. Abra-o na lista abaixo para autorizar o acesso de um contato.',
            );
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
      <section className="card">
        <h2>Processos do escritório</h2>
        {!cases.length ? (
          <p>Nenhum processo cadastrado.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Número CNJ</th>
                  <th>Sistema</th>
                  <th>Cadastrado em</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.id}>
                    <td>{c.title}</td>
                    <td>{c.process_number}</td>
                    <td>{tribunalLabels[c.tribunal] ?? c.tribunal}</td>
                    <td>
                      {new Date(c.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td>
                      <Link className="table-link" href={`/processes/${c.id}`}>
                        Abrir
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
    </main>
  );
}
