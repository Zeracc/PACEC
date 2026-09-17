'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { ALERTS_CHANGED_EVENT } from '../../../src/lib/alerts';
import { api } from '../../../src/lib/api';

type Notification = {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  title: string;
  readAt: string | null;
  createdAt: string;
};

export default function NotificationsPage() {
  const [items, setItems] = useState<Notification[]>([]);
  const [error, setError] = useState('');

  async function load() {
    setItems(await api<Notification[]>('/notifications'));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar.'),
    );
  }, []);

  async function markRead(id: string) {
    await api(`/notifications/${id}/read`, { method: 'PATCH' });
    await load();
    window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Caixa de entrada</p>
          <h1>Alertas</h1>
          <p>Atribuições e oportunidades que aguardam uma ação.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="panel notification-list">
        {items.map((item) => (
          <div
            className={item.readAt ? 'notification read' : 'notification'}
            key={item.id}
          >
            <button onClick={() => void markRead(item.id)}>
              <i />
              <span>
                <strong>{item.title}</strong>
                <small>
                  {item.type.replaceAll('_', ' ')} ·{' '}
                  {new Date(item.createdAt).toLocaleString('pt-BR')}
                </small>
              </span>
            </button>
            {item.entityType === 'JUDICIAL_DJEN_LAWYER' && (
              <Link
                className="secondary-button"
                href={`/intimations?userId=${item.entityId}`}
              >
                Ver intimações
              </Link>
            )}
            {item.entityType === 'JUDICIAL_CASE' && (
              <Link
                className="secondary-button"
                href={`/processes/${item.entityId}`}
              >
                Ver processo
              </Link>
            )}
          </div>
        ))}
        {!items.length && <div className="empty-state">Nenhum alerta.</div>}
      </section>
    </>
  );
}
