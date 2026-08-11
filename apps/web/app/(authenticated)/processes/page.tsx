'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api } from '../../../src/lib/api';
import type { BusinessProcess } from '../../../src/lib/types';

export default function ProcessesPage() {
  const router = useRouter();
  const [items, setItems] = useState<BusinessProcess[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [unassociated, setUnassociated] = useState<
    Array<{
      id: string;
      reviewNotes?: string | null;
      createdAt: string;
      lead: { contact: { name?: string | null; phone: string } };
      messageMedia?: { fileName?: string | null; mimeType: string } | null;
    }>
  >([]);

  useEffect(() => {
    const query = status ? `?status=${status}` : '';
    api<BusinessProcess[]>(`/processes${query}`)
      .then(setItems)
      .catch((caught) =>
        setError(
          caught instanceof Error ? caught.message : 'Falha ao carregar.',
        ),
      );
  }, [status]);

  useEffect(() => {
    api<typeof unassociated>('/documents/unassociated')
      .then(setUnassociated)
      .catch((caught) =>
        setError(
          caught instanceof Error ? caught.message : 'Falha ao carregar.',
        ),
      );
  }, []);

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Onboarding contábil</p>
          <h1>Processos</h1>
          <p>
            Checklists, pendências, responsáveis e prazos em uma única visão.
          </p>
        </div>
        <select
          aria-label="Filtrar por status"
          onChange={(event) => setStatus(event.target.value)}
          value={status}
        >
          <option value="">Todos os status</option>
          {[
            'AWAITING_DOCUMENTS',
            'DOCUMENTS_UNDER_REVIEW',
            'DOCUMENTS_PENDING',
            'READY_FOR_OPENING',
            'IN_OPENING',
            'IN_PROGRESS',
            'WAITING_CLIENT',
            'WAITING_GOVERNMENT',
            'COMPLETED',
            'CANCELED',
          ].map((value) => (
            <option key={value} value={value}>
              {value.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Serviço</th>
                <th>Status</th>
                <th>Pendências</th>
                <th>Responsável</th>
                <th>Última atividade</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {items.map((process) => (
                <tr key={process.id}>
                  <td>
                    {process.lead.contact.name ?? process.lead.contact.phone}
                  </td>
                  <td>{process.service.name}</td>
                  <td>
                    <span className="badge">{process.status}</span>
                  </td>
                  <td>
                    {
                      process.checklist.filter((item) =>
                        [
                          'PENDING',
                          'REQUESTED',
                          'RECEIVED',
                          'REJECTED',
                        ].includes(item.status),
                      ).length
                    }
                  </td>
                  <td>{process.responsible?.name ?? 'Não atribuído'}</td>
                  <td>
                    {new Date(process.lastActivityAt).toLocaleString('pt-BR')}
                  </td>
                  <td>
                    <button
                      className="secondary-button"
                      onClick={() => router.push(`/processes/${process.id}`)}
                      type="button"
                    >
                      Abrir processo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && (
          <div className="empty-state">Nenhum processo encontrado.</div>
        )}
      </section>
      <section className="panel section-gap">
        <h2>Documentos não associados</h2>
        <p className="muted">
          Arquivos recebidos fora de contexto ficam aqui até revisão humana.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Arquivo</th>
                <th>Motivo</th>
                <th>Recebido em</th>
              </tr>
            </thead>
            <tbody>
              {unassociated.map((document) => (
                <tr key={document.id}>
                  <td>
                    {document.lead.contact.name ?? document.lead.contact.phone}
                  </td>
                  <td>
                    {document.messageMedia?.fileName ??
                      document.messageMedia?.mimeType ??
                      'Arquivo'}
                  </td>
                  <td>{document.reviewNotes ?? 'Revisão necessária'}</td>
                  <td>
                    {new Date(document.createdAt).toLocaleString('pt-BR')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!unassociated.length && (
          <div className="empty-state compact-empty">
            Nenhum documento aguardando associação.
          </div>
        )}
      </section>
    </>
  );
}
