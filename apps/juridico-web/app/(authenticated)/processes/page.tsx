'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, apiBaseUrl } from '../../../src/lib/api';

type Case = {
  id: string;
  title: string;
  process_number: string;
  tribunal: string;
  created_at: string;
  client_names: string | null;
};
type ImportResult = {
  created: Case[];
  failed: { number: string; title: string; reason: string }[];
};
const tribunalLabels: Record<string, string> = {
  TJMG_1G: 'PJe',
  TJMG_1G_EPROC: 'Eproc',
  TJMG_AUTO: 'Detectando…',
};
const importFailureLabels: Record<string, string> = {
  FORMATO_INVALIDO: 'Número fora do formato CNJ',
  CLIENTE_INCOMPLETO: 'Nome do cliente ausente ou muito curto',
  TELEFONE_INVALIDO: 'WhatsApp do cliente fora do formato (+DDI DDD número)',
  JA_CADASTRADO: 'Já cadastrado',
  ERRO_INESPERADO: 'Erro inesperado',
};

// Lista + cadastro de processos. Autorizações extras, consultas e o
// resultado da última coleta ficam na tela de detalhe (processes/[id]) —
// evita empilhar tudo numa página só. Um processo cadastrado avulso aqui
// já nasce com o cliente vinculado e autorizado a consultar: pelo WhatsApp
// do cliente ou, quando ele não tem, pelo CPF ou RG, só para consulta
// (entrega 010) — um número de processo sem ninguém vinculado não serve pra
// nada, então não existe o caminho de cadastrar só o número. O número do
// cliente sem WhatsApp pode ser cadastrado depois, na tela do processo.
// Falhas de envio ao cliente chegam em Alertas, com link para o processo.
// Já é um lead do CRM? É mais rápido pela tela de Leads (ação "Cadastrar
// processo" por linha), que reaproveita o contato existente sem pedir os
// dados de novo. A importação em lote por CSV segue a mesma regra: nome e
// WhatsApp do cliente são colunas obrigatórias, cada linha já sai com o
// acesso aprovado (ver formulário de importação abaixo).
export default function ProcessesPage() {
  useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cases, setCases] = useState<Case[]>([]);
  const [showNewCase, setShowNewCase] = useState(false);
  // Marcado, o cadastro troca o WhatsApp por CPF ou RG e deixa explícito que
  // nada é enviado ao cliente.
  const [withoutWhatsApp, setWithoutWhatsApp] = useState(false);
  const [prefillNumber, setPrefillNumber] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadBase() {
    setCases(await api<Case[]>('/judicial/cases'));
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
    // Atalho de Equipe → Processos da OAB: abre o cadastro com o número.
    const numero =
      new URLSearchParams(window.location.search).get('numero') ?? '';
    if (numero) {
      setPrefillNumber(numero);
      setShowNewCase(true);
    }
    void action(loadBase);
  }, []);

  const normalizedFilter = filter.trim().toLowerCase();
  const filteredCases = normalizedFilter
    ? cases.filter(
        (c) =>
          c.title.toLowerCase().includes(normalizedFilter) ||
          c.process_number.toLowerCase().includes(normalizedFilter),
      )
    : cases;

  return (
    <main>
      <header className="page-header">
        <div>
          <p className="eyebrow">PACEC · JURÍDICO</p>
          <h1>Processos</h1>
          <p>
            Cadastre processos, autorize os contatos verificados e acompanhe as
            consultas do escritório.
          </p>
        </div>
        <div className="inline-actions">
          <button
            className="secondary-button"
            onClick={() => {
              setShowImport((current) => !current);
              setShowNewCase(false);
            }}
            type="button"
          >
            {showImport ? 'Fechar importação' : 'Importar CSV'}
          </button>
          <button
            className="primary-button"
            onClick={() => {
              setShowNewCase((current) => !current);
              setShowImport(false);
            }}
            type="button"
          >
            {showNewCase ? 'Fechar cadastro' : '+ Cadastrar processo'}
          </button>
        </div>
      </header>
      <p className="pilot section-gap">
        Ambiente de homologação · consultas TJMG de primeiro grau (PJe e eproc)
        · envio por WhatsApp disponível mediante configuração e homologação da
        instância jurídica.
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
            <h2>Processos do escritório</h2>
          </div>
          <label className="filter-field">
            Buscar
            <input
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Nome ou número CNJ"
              type="search"
              value={filter}
            />
          </label>
        </div>
        {showNewCase && (
          <form
            className="section-gap"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void action(async () => {
                if (withoutWhatsApp) {
                  await api('/judicial/cases', {
                    method: 'POST',
                    body: JSON.stringify({
                      number: f.get('number'),
                      title: f.get('title'),
                      client: {
                        name: f.get('clientName'),
                        documentType: f.get('documentType'),
                        document: f.get('document'),
                      },
                      identityVerified: true,
                      withoutWhatsAppAcknowledged: true,
                    }),
                  });
                } else {
                  // Sem contato vinculado o processo fica sem ninguém
                  // autorizado a consultá-lo — por isso o contato é criado
                  // (ou reaproveitado, se o WhatsApp já existir) antes do
                  // processo, no mesmo envio.
                  const contact = await api<{ id: string }>(
                    '/judicial/contacts',
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        name: f.get('clientName'),
                        phone: f.get('clientPhone'),
                      }),
                    },
                  );
                  await api('/judicial/cases', {
                    method: 'POST',
                    body: JSON.stringify({
                      number: f.get('number'),
                      title: f.get('title'),
                      contactId: contact.id,
                      identityVerified: true,
                    }),
                  });
                }
                form.reset();
                setShowNewCase(false);
                await loadBase();
                setNotice(
                  withoutWhatsApp
                    ? 'Processo cadastrado com o cliente vinculado pelo documento, só para consulta.'
                    : 'Processo cadastrado com o acesso do cliente já autorizado.',
                );
                setWithoutWhatsApp(false);
              });
            }}
          >
            <label>
              Nome para identificação do processo
              <input name="title" required maxLength={200} />
            </label>
            <label>
              Número CNJ
              <input
                defaultValue={prefillNumber}
                name="number"
                required
                placeholder="0000000-00.0000.8.13.0000"
                pattern="[0-9]{7}-[0-9]{2}\.[0-9]{4}\.8\.13\.[0-9]{4}"
              />
            </label>
            <label>
              Nome do cliente
              <input name="clientName" required minLength={2} maxLength={120} />
            </label>
            <label className="check">
              <input
                checked={withoutWhatsApp}
                onChange={(e) => setWithoutWhatsApp(e.target.checked)}
                type="checkbox"
              />{' '}
              O cliente não possui WhatsApp. Vincular pelo CPF ou RG, só para
              consulta.
            </label>
            {withoutWhatsApp ? (
              <>
                <p className="judicial-warning-note">
                  Sem WhatsApp, o sistema não envia nada ao cliente: nem aviso
                  de intimação, nem resumo, nem resposta automática. O processo
                  fica só para consulta do escritório, e o andamento é repassado
                  pelo advogado. Se o cliente passar a ter WhatsApp, cadastre o
                  número dentro do processo.
                </p>
                <label>
                  Documento do cliente
                  <select name="documentType" required>
                    <option value="CPF">CPF</option>
                    <option value="RG">RG</option>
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
              </>
            ) : (
              <label>
                WhatsApp do cliente, com país e DDD
                <input
                  name="clientPhone"
                  type="tel"
                  required
                  placeholder="+5531999999999"
                />
              </label>
            )}
            <p className="muted">
              Sem cliente vinculado (por WhatsApp ou por CPF/RG) o processo não
              é cadastrado — não faz sentido registrar um número sem ninguém
              autorizado a consultá-lo.
            </p>
            <button className="primary-button" disabled={busy}>
              Cadastrar processo
            </button>
          </form>
        )}
        {showImport && (
          <form
            className="section-gap"
            onSubmit={(e) => {
              e.preventDefault();
              const input = fileInputRef.current;
              const file = input?.files?.[0];
              if (!file) return;
              void action(async () => {
                const form = new FormData();
                form.set('file', file);
                const result = await fetch(
                  `${apiBaseUrl}/judicial/cases/import`,
                  { method: 'POST', credentials: 'include', body: form },
                );
                if (!result.ok) {
                  const body = (await result.json().catch(() => null)) as {
                    message?: string;
                  } | null;
                  throw new Error(
                    body?.message ?? 'Falha ao importar o arquivo.',
                  );
                }
                const parsed = (await result.json()) as ImportResult;
                setImportResult(parsed);
                if (input) input.value = '';
                await loadBase();
                setNotice(
                  `${parsed.created.length} processo(s) importado(s)${parsed.failed.length ? `, ${parsed.failed.length} com falha` : ''}.`,
                );
              });
            }}
          >
            <label>
              Arquivo CSV (4 colunas: número CNJ, título, nome do cliente,
              WhatsApp do cliente — com ou sem cabeçalho)
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                required
              />
            </label>
            <p className="muted">
              Cada linha já nasce com o acesso do cliente aprovado, igual ao
              cadastro avulso — linha sem nome/WhatsApp válidos falha isolada e
              aparece na lista abaixo, sem travar as outras. Exportado do
              Excel/Planilhas Google como CSV. Outros formatos (ex.: .xlsx
              nativo) podem ser adicionados depois, se fizer falta.
            </p>
            <button disabled={busy}>Importar</button>
            {importResult && importResult.failed.length > 0 && (
              <div className="table-wrap section-gap">
                <table>
                  <thead>
                    <tr>
                      <th>Número</th>
                      <th>Título</th>
                      <th>Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importResult.failed.map((row, i) => (
                      <tr key={i}>
                        <td>{row.number}</td>
                        <td>{row.title}</td>
                        <td>{importFailureLabels[row.reason] ?? row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </form>
        )}
        {!cases.length ? (
          <p>Nenhum processo cadastrado.</p>
        ) : !filteredCases.length ? (
          <p>Nenhum processo encontrado para &quot;{filter}&quot;.</p>
        ) : (
          <div className="table-wrap section-gap">
            <table>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Tipo</th>
                  <th>Número CNJ</th>
                  <th>Sistema</th>
                  <th>Cadastrado em</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredCases.map((c) => (
                  <tr key={c.id}>
                    <td>{c.client_names ?? '—'}</td>
                    <td>{c.title}</td>
                    <td>{c.process_number}</td>
                    <td>{tribunalLabels[c.tribunal] ?? c.tribunal}</td>
                    <td>
                      {new Date(c.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td>
                      <Link
                        className="secondary-button"
                        href={`/processes/${c.id}`}
                      >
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
    </main>
  );
}
