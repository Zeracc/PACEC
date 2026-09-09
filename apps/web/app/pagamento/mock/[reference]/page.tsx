'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';

import { api } from '../../../../src/lib/api';

export default function MockPaymentPage() {
  const { reference } = useParams<{ reference: string }>();
  const [status, setStatus] = useState<'idle' | 'processing' | 'paid'>('idle');
  const [error, setError] = useState('');

  async function confirmPayment() {
    setStatus('processing');
    setError('');
    try {
      await api(
        `/public/payments/mock/${encodeURIComponent(reference)}/confirm`,
        {
          method: 'POST',
        },
      );
      setStatus('paid');
    } catch (caught) {
      setStatus('idle');
      setError(
        caught instanceof Error
          ? caught.message
          : 'Não foi possível confirmar o pagamento.',
      );
    }
  }

  return (
    <main className="public-proposal">
      <article className="panel">
        <p className="eyebrow">Ambiente de demonstração</p>
        <h1>Cobrança mock</h1>
        {status === 'paid' ? (
          <>
            <p>Pagamento confirmado com sucesso.</p>
            <p className="muted">
              O processo foi iniciado automaticamente. O link seguro para o
              cadastro da empresa e envio dos documentos será enviado pelo canal
              de atendimento.
            </p>
          </>
        ) : (
          <>
            <p>
              Esta cobrança não movimenta dinheiro. A confirmação abaixo simula
              exclusivamente o evento que seria enviado pelo gateway de
              pagamento.
            </p>
            <button
              className="primary-button"
              disabled={status === 'processing'}
              onClick={() => void confirmPayment()}
              type="button"
            >
              {status === 'processing'
                ? 'Confirmando…'
                : 'Confirmar pagamento mock'}
            </button>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
        <p className="muted">Referência: {reference}</p>
      </article>
    </main>
  );
}
