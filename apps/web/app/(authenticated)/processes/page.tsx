'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api } from '../../../src/lib/api';
import {
  businessProcessStatuses,
  businessProcessStatusLabels,
  getUnassociatedDocumentReasonLabel,
} from '../../../src/lib/process-labels';
import type { BusinessProcess } from '../../../src/lib/types';

export default function ProcessesPage() {
  const router = useRouter();
  const [items, setItems] = useState<BusinessProcess[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState('');
  const [onboardings, setOnboardings] = useState<
    Array<{
      id: string;
      status: string;
      updatedAt: string;
      lead: { contact: { name?: string | null; phone: string } };
      process: {
        id: string;
        service: { name: string };
        responsible?: { name: string } | null;
      };
      _count: { partners: number; issues: number };
    }>
  >([]);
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
    const query = onboardingStatus ? `?status=${onboardingStatus}` : '';
    api<typeof onboardings>(`/onboardings${query}`)
      .then(setOnboardings)
      .catch((caught) =>
        setError(
          caught instanceof Error
            ? caught.message
            : 'Falha ao carregar cadastros.',
        ),
      );
  }, [onboardingStatus]);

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
          {businessProcessStatuses.map((value) => (
            <option key={value} value={value}>
              {businessProcessStatusLabels[value]}
            </option>
          ))}
        </select>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Cadastros societários</h2>
            <p className="muted">
              Acompanhe preenchimento, conferência e correções.
            </p>
          </div>
          <select
            aria-label="Filtrar cadastros"
            onChange={(event) => setOnboardingStatus(event.target.value)}
            value={onboardingStatus}
          >
            <option value="">Todos os cadastros</option>
            <option value="PENDING">Aguardando preenchimento</option>
            <option value="IN_PROGRESS">Em preenchimento</option>
            <option value="SUBMITTED">Enviado</option>
            <option value="UNDER_REVIEW">Em conferência</option>
            <option value="CHANGES_REQUESTED">Correção solicitada</option>
            <option value="APPROVED">Aprovado</option>
            <option value="COMPLETED">Concluído</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Serviço</th>
                <th>Status</th>
                <th>Sócios</th>
                <th>Pendências</th>
                <th>Responsável</th>
                <th>Atualizado em</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {onboardings.map((onboarding) => (
                <tr key={onboarding.id}>
                  <td>
                    {onboarding.lead.contact.name ??
                      onboarding.lead.contact.phone}
                  </td>
                  <td>{onboarding.process.service.name}</td>
                  <td>
                    <span
                      className={`badge ${onboarding.status === 'CHANGES_REQUESTED' ? 'danger' : onboarding.status === 'APPROVED' || onboarding.status === 'COMPLETED' ? 'success' : ''}`}
                    >
                      {onboardingStatusLabel(onboarding.status)}
                    </span>
                  </td>
                  <td>{onboarding._count.partners}</td>
                  <td>{onboarding._count.issues}</td>
                  <td>
                    {onboarding.process.responsible?.name ?? 'Não atribuído'}
                  </td>
                  <td>
                    {new Date(onboarding.updatedAt).toLocaleString('pt-BR')}
                  </td>
                  <td>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        router.push(`/processes/${onboarding.process.id}`)
                      }
                      type="button"
                    >
                      Conferir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!onboardings.length && (
          <div className="empty-state compact-empty">
            Nenhum cadastro encontrado.
          </div>
        )}
      </section>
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
                    <span className="badge">
                      {businessProcessStatusLabels[process.status]}
                    </span>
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
                  <td>
                    {getUnassociatedDocumentReasonLabel(document.reviewNotes)}
                  </td>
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

function onboardingStatusLabel(status: string) {
  return (
    {
      PENDING: 'Aguardando preenchimento',
      IN_PROGRESS: 'Em preenchimento',
      SUBMITTED: 'Enviado',
      UNDER_REVIEW: 'Em conferência',
      CHANGES_REQUESTED: 'Correção solicitada',
      APPROVED: 'Aprovado',
      COMPLETED: 'Concluído',
    }[status] ?? status
  );
}
