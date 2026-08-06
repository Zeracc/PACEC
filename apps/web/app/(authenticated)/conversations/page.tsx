'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { api, apiBaseUrl, jsonBody } from '../../../src/lib/api';
import type { Conversation } from '../../../src/lib/types';

export default function ConversationsPage() {
  const currentUser = useCurrentUser();
  const canWrite = currentUser.role !== 'VIEWER';
  const canManageSettings = ['OWNER', 'ADMIN'].includes(currentUser.role);
  const [items, setItems] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [retryingMessageId, setRetryingMessageId] = useState<string | null>(
    null,
  );

  const loadList = useCallback(async () => {
    const query = search ? `?search=${encodeURIComponent(search)}` : '';
    const conversations = await api<Conversation[]>(`/conversations${query}`);
    setItems(conversations);
    return conversations;
  }, [search]);

  const open = useCallback(async (id: string) => {
    const conversation = await api<Conversation>(`/conversations/${id}`);
    setSelected(conversation);
  }, []);

  useEffect(() => {
    loadList()
      .then((conversations) => {
        if (!selected && conversations[0]) void open(conversations[0].id);
      })
      .catch((caught) =>
        setError(
          caught instanceof Error ? caught.message : 'Falha ao carregar.',
        ),
      );
  }, [loadList, open, selected]);

  useEffect(() => {
    const interval = setInterval(() => {
      void loadList();
      if (selected) void open(selected.id);
    }, 10_000);
    return () => clearInterval(interval);
  }, [loadList, open, selected]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setSending(true);
    setError('');
    try {
      await api(`/conversations/${selected.id}/messages`, {
        method: 'POST',
        ...jsonBody({ text: data.get('text') }),
      });
      form.reset();
      await open(selected.id);
      await loadList();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha ao enviar.');
    } finally {
      setSending(false);
    }
  }

  async function action(
    path: string,
    method: 'POST' | 'PATCH',
    body?: unknown,
  ) {
    if (!selected) return;
    setError('');
    try {
      await api(path, { method, ...(body ? jsonBody(body) : {}) });
      await open(selected.id);
      await loadList();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Falha na operação.');
    }
  }

  async function retryMessage(messageId: string) {
    if (!selected) return;
    setRetryingMessageId(messageId);
    setError('');
    try {
      await api(`/messages/${messageId}/retry`, { method: 'POST' });
      await open(selected.id);
      await loadList();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao tentar reenviar.',
      );
    } finally {
      setRetryingMessageId(null);
    }
  }

  async function recordOptIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    await action(`/contacts/${selected.contact.id}/whatsapp-opt-in`, 'POST', {
      source: data.get('source'),
      evidence: data.get('evidence'),
      categories: ['SERVICE'],
      occurredAt: new Date().toISOString(),
    });
    form.reset();
  }

  function disqualify() {
    if (!selected) return;
    const reason = window.prompt('Informe o motivo da desqualificação:');
    if (!reason?.trim()) return;
    void action(`/conversations/${selected.id}/disqualify`, 'POST', {
      lostReason: reason.trim(),
    });
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Atendimento</p>
          <h1>Conversas</h1>
          <p>Responda contatos e acompanhe a qualificação em tempo real.</p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="conversation-layout">
        <aside className="conversation-list panel">
          <input
            aria-label="Buscar conversas"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar nome ou telefone"
            value={search}
          />
          <div>
            {items.map((conversation) => (
              <button
                className={
                  selected?.id === conversation.id
                    ? 'conversation-item selected'
                    : 'conversation-item'
                }
                key={conversation.id}
                onClick={() => void open(conversation.id)}
              >
                <span className="avatar">
                  {(conversation.contact.name ?? conversation.contact.phone)[0]}
                </span>
                <span>
                  <strong>
                    {conversation.contact.name ?? conversation.contact.phone}
                  </strong>
                  <small>
                    {conversation.messages?.[0]?.content ?? 'Sem mensagem'}
                  </small>
                </span>
                <time>
                  {conversation.lastMessageAt
                    ? new Date(conversation.lastMessageAt).toLocaleTimeString(
                        'pt-BR',
                        { hour: '2-digit', minute: '2-digit' },
                      )
                    : ''}
                  {!!conversation.unreadCount && (
                    <b>{conversation.unreadCount}</b>
                  )}
                </time>
              </button>
            ))}
            {!items.length && (
              <div className="empty-state">Nenhuma conversa encontrada.</div>
            )}
          </div>
        </aside>
        <article className="chat-panel panel">
          {!selected ? (
            <div className="empty-state">Selecione uma conversa.</div>
          ) : (
            <>
              <header className="chat-header">
                <div>
                  <strong>
                    {selected.contact.name ?? selected.contact.phone}
                  </strong>
                  <small>{selected.contact.phone}</small>
                </div>
                <div className="actions">
                  <span
                    className={
                      selected.automationState === 'WAITING_HUMAN'
                        ? 'badge warning'
                        : 'badge'
                    }
                  >
                    {selected.automationState}
                  </span>
                  {canWrite && (
                    <>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          void action(
                            `/conversations/${selected.id}/assume`,
                            'POST',
                          )
                        }
                      >
                        Assumir
                      </button>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          void action(
                            `/conversations/${selected.id}/automation`,
                            'PATCH',
                            {
                              paused: selected.automationState !== 'PAUSED',
                              reason: 'Alterado pelo painel',
                            },
                          )
                        }
                      >
                        {selected.automationState === 'PAUSED'
                          ? 'Retomar automação'
                          : 'Pausar automação'}
                      </button>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          void action(
                            `/conversations/${selected.id}/follow-ups`,
                            'POST',
                            {},
                          )
                        }
                      >
                        Agendar follow-up
                      </button>
                      {selected.lead?.status !== 'WON' &&
                        selected.lead?.status !== 'LOST' && (
                          <button
                            className="danger-button"
                            onClick={disqualify}
                          >
                            Desqualificar
                          </button>
                        )}
                    </>
                  )}
                </div>
              </header>
              <div className="messages">
                {selected.messages?.map((message) => (
                  <div
                    className={`message ${message.direction.toLowerCase()}`}
                    key={message.id}
                  >
                    {message.type === 'IMAGE' && message.media?.[0] && (
                      <img
                        alt={message.media[0].fileName ?? 'Imagem recebida'}
                        src={`${apiBaseUrl}/media/${message.media[0].id}`}
                      />
                    )}
                    {message.type === 'AUDIO' && message.media?.[0] && (
                      <audio
                        controls
                        src={`${apiBaseUrl}/media/${message.media[0].id}`}
                      />
                    )}
                    {message.content && <p>{message.content}</p>}
                    <small>
                      {new Date(message.createdAt).toLocaleString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {' · '}
                      {message.status}
                    </small>
                    {message.status === 'FAILED' && (
                      <div className="message-failure">
                        <span className="message-error">
                          Falha no envio
                          {message.failureCode
                            ? `: ${message.failureCode}`
                            : ''}
                        </span>
                        {message.direction === 'OUTBOUND' && canWrite && (
                          <button
                            className="message-retry"
                            disabled={retryingMessageId === message.id}
                            onClick={() => void retryMessage(message.id)}
                            type="button"
                          >
                            {retryingMessageId === message.id
                              ? 'Reenviando…'
                              : 'Tentar novamente'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {canWrite && (
                <form className="composer" onSubmit={send}>
                  <textarea
                    maxLength={4096}
                    name="text"
                    placeholder="Escreva uma mensagem…"
                    required
                    rows={2}
                  />
                  <button
                    className="primary-button"
                    disabled={sending || Boolean(selected.contact.optedOutAt)}
                    type="submit"
                  >
                    {sending ? 'Enviando…' : 'Enviar'}
                  </button>
                </form>
              )}
            </>
          )}
        </article>
        <aside className="lead-sidebar panel">
          {!selected?.lead ? (
            <div className="empty-state">Lead ainda não qualificado.</div>
          ) : (
            <>
              <p className="eyebrow">Dados comerciais</p>
              <h3>{selected.lead.service?.name ?? 'Serviço não definido'}</h3>
              <dl>
                <dt>Etapa</dt>
                <dd>{selected.lead.pipelineStage?.name}</dd>
                <dt>Status</dt>
                <dd>{selected.lead.status}</dd>
                <dt>Responsável</dt>
                <dd>{selected.lead.owner?.name ?? 'Não atribuído'}</dd>
              </dl>
              {selected.contact.optedOutAt && (
                <p className="form-error">Contato em opt-out.</p>
              )}
              <dl>
                <dt>Consentimento WhatsApp</dt>
                <dd>
                  {selected.contact.whatsappConsents?.[0]?.action === 'GRANTED'
                    ? `Ativo · ${selected.contact.whatsappConsents[0].source}`
                    : 'Não registrado ou revogado'}
                </dd>
              </dl>
              {canManageSettings &&
                selected.contact.whatsappConsents?.[0]?.action !==
                  'GRANTED' && (
                  <form className="grid section-gap" onSubmit={recordOptIn}>
                    <label>
                      Origem do opt-in
                      <input
                        maxLength={100}
                        name="source"
                        placeholder="Formulário, contrato, atendimento..."
                        required
                      />
                    </label>
                    <label>
                      Evidência
                      <textarea
                        maxLength={2000}
                        name="evidence"
                        placeholder="Identificador ou descrição da autorização"
                        required
                        rows={2}
                      />
                    </label>
                    <button className="secondary-button" type="submit">
                      Registrar opt-in de serviço
                    </button>
                    <small>
                      O opt-in não reabre a janela: o contato ainda precisa
                      enviar uma mensagem para autorizar respostas por 24 horas.
                    </small>
                  </form>
                )}
            </>
          )}
        </aside>
      </section>
    </>
  );
}
