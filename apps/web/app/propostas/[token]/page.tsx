'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api } from '../../../src/lib/api';

type PublicProposal = {
  id: string;
  service: string;
  customerName?: string | null;
  status: string;
  amountInCents: number;
  setupFeeInCents: number;
  discountInCents: number;
  firstChargeAmountInCents: number;
  billingCycle: 'ONE_TIME' | 'MONTHLY';
  scope?: string | null;
  estimatedCompletionDays?: number | null;
  notes?: string | null;
  validUntil?: string | null;
  payments: Array<{
    status: string;
    amountInCents: number;
    dueAt: string;
    checkoutUrl?: string | null;
  }>;
};

export default function PublicProposalPage() {
  const { token } = useParams<{ token: string }>();
  const [proposal, setProposal] = useState<PublicProposal | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setProposal(await api<PublicProposal>(`/public/proposals/${token}`));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(
        caught instanceof Error ? caught.message : 'Proposta indisponível.',
      ),
    );
  }, [token]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      await api(`/public/proposals/${token}/accept`, { method: 'POST' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao aceitar.');
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    const reason = window.prompt('Deseja informar o motivo da recusa?') ?? '';
    setBusy(true);
    setError('');
    try {
      await api(`/public/proposals/${token}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao recusar.');
    } finally {
      setBusy(false);
    }
  }

  if (!proposal) {
    return (
      <main className="public-proposal">{error || 'Carregando proposta…'}</main>
    );
  }

  const payment = proposal.payments[0];
  const accepted = ['AWAITING_PAYMENT', 'PAID'].includes(proposal.status);
  return (
    <main className="public-proposal">
      <article className="panel">
        <p className="eyebrow">Proposta comercial</p>
        <h1>{proposal.service}</h1>
        {proposal.customerName && (
          <p>Preparada para {proposal.customerName}.</p>
        )}
        <dl>
          <dt>Investimento</dt>
          <dd>{money(proposal.firstChargeAmountInCents)}</dd>
          <dt>Forma</dt>
          <dd>
            {proposal.billingCycle === 'MONTHLY'
              ? `${money(proposal.amountInCents)} por mês`
              : 'Pagamento único'}
          </dd>
          <dt>Prazo estimado</dt>
          <dd>
            {proposal.estimatedCompletionDays
              ? `${proposal.estimatedCompletionDays} dias`
              : 'Conforme escopo'}
          </dd>
          <dt>Validade</dt>
          <dd>
            {proposal.validUntil
              ? new Date(proposal.validUntil).toLocaleDateString('pt-BR')
              : 'Não informada'}
          </dd>
        </dl>
        {proposal.scope && (
          <section className="section-gap">
            <h2>Escopo</h2>
            <p>{proposal.scope}</p>
          </section>
        )}
        {proposal.notes && <p className="muted">{proposal.notes}</p>}
        {error && <p className="form-error">{error}</p>}
        {!accepted && proposal.status === 'SENT' && (
          <div className="actions">
            <button
              className="primary-button"
              disabled={busy}
              onClick={() => void accept()}
            >
              {busy ? 'Registrando…' : 'Aceitar proposta'}
            </button>
            <button
              className="secondary-button"
              disabled={busy}
              onClick={() => void reject()}
            >
              Recusar
            </button>
          </div>
        )}
        {proposal.status === 'REJECTED' && (
          <p className="muted section-gap">Proposta recusada.</p>
        )}
        {accepted && (
          <div className="sale-summary section-gap">
            <span>
              <strong>
                {proposal.status === 'PAID'
                  ? 'Pagamento confirmado'
                  : 'Proposta aceita — aguardando pagamento'}
              </strong>
              {payment && (
                <small>
                  Cobrança de {money(payment.amountInCents)} · vencimento{' '}
                  {new Date(payment.dueAt).toLocaleDateString('pt-BR')}
                </small>
              )}
            </span>
            {payment?.checkoutUrl && proposal.status !== 'PAID' && (
              <a className="primary-button" href={payment.checkoutUrl}>
                Abrir cobrança
              </a>
            )}
          </div>
        )}
      </article>
    </main>
  );
}

function money(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value / 100);
}
