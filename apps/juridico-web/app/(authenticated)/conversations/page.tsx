'use client';

import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { useCurrentUser } from '../../../src/components/app-shell';
import { Icon } from '../../../src/components/icons';
import { api, apiBaseUrl, jsonBody } from '../../../src/lib/api';
import { refreshIntervalMs } from '../../../src/lib/conversation-refresh';
import {
  getAutomationStatus,
  getLeadStatus,
  getMessageStatusLabel,
  getWhatsAppConsentSourceLabel,
} from '../../../src/lib/display-labels';
import {
  latestLeadConversationId,
  leadQueryParameter,
} from '../../../src/lib/lead-links';
import { podeReenviarMensagem } from '../../../src/lib/message-retry';
import type {
  Conversation,
  PaginatedConversations,
} from '../../../src/lib/types';

const PAGE_SIZE = 10;
const MESSAGE_PAGE_SIZE = 12;

export default function ConversationsPage() {
  const currentUser = useCurrentUser();
  const canWrite = currentUser.role !== 'VIEWER';
  const canManageSettings = ['OWNER', 'ADMIN'].includes(currentUser.role);
  const [items, setItems] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [messagePage, setMessagePage] = useState(1);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(
    null,
  );
  const [retryingMessageId, setRetryingMessageId] = useState<string | null>(
    null,
  );
  const messagesRef = useRef<HTMLDivElement>(null);
  // Clique num lead (Clientes, Funil) chega como ?lead=<id> e abre a conversa
  // dele. Enquanto essa conversa é procurada a lista não abre a primeira por
  // conta própria, e depois não a troca mesmo que ela esteja em outra página.
  const [leadResolved, setLeadResolved] = useState(false);
  const leadConversationIdRef = useRef<string | null>(null);

  const loadList = useCallback(async () => {
    const query = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    if (search.trim()) query.set('search', search.trim());
    const result = await api<PaginatedConversations>(
      `/conversations?${query.toString()}`,
    );
    setItems(result.items);
    setPagination(result.pagination);
    if (page > result.pagination.totalPages) {
      setPage(result.pagination.totalPages);
    }
    return result.items;
  }, [page, search]);

  const open = useCallback(async (id: string, requestedMessagePage = 1) => {
    const query = new URLSearchParams({
      messagePage: String(requestedMessagePage),
      messagePageSize: String(MESSAGE_PAGE_SIZE),
    });
    const conversation = await api<Conversation>(
      `/conversations/${id}?${query.toString()}`,
    );
    setSelected(conversation);
    setMessagePage(
      conversation.messagePagination?.page ?? requestedMessagePage,
    );
  }, []);

  const openConversation = useCallback(
    (id: string) => {
      setMessagePage(1);
      return open(id, 1);
    },
    [open],
  );

  useEffect(() => {
    document.body.classList.add('conversation-body');
    return () => document.body.classList.remove('conversation-body');
  }, []);

  useEffect(() => {
    const leadId = new URLSearchParams(window.location.search).get(
      leadQueryParameter,
    );
    if (!leadId) {
      setLeadResolved(true);
      return;
    }
    api<{ conversations?: { id: string }[] }>(
      `/leads/${encodeURIComponent(leadId)}`,
    )
      .then(async (lead) => {
        const conversationId = latestLeadConversationId(lead);
        if (!conversationId) {
          setError('Este cliente ainda não tem conversa pelo WhatsApp.');
          return;
        }
        leadConversationIdRef.current = conversationId;
        await openConversation(conversationId);
      })
      .catch((caught) =>
        setError(
          caught instanceof Error
            ? caught.message
            : 'Falha ao abrir a conversa do cliente.',
        ),
      )
      .finally(() => setLeadResolved(true));
  }, [openConversation]);

  useEffect(() => {
    loadList()
      .then((conversations) => {
        if (!leadResolved) return;
        const keepLeadConversation =
          !!selected && selected.id === leadConversationIdRef.current;
        if (!conversations.length) {
          if (!keepLeadConversation) setSelected(null);
        } else if (
          !selected ||
          (!keepLeadConversation &&
            !conversations.some(
              (conversation) => conversation.id === selected.id,
            ))
        ) {
          void openConversation(conversations[0]!.id);
        }
      })
      .catch((caught) =>
        setError(
          caught instanceof Error ? caught.message : 'Falha ao carregar.',
        ),
      );
  }, [leadResolved, loadList, openConversation, selected]);

  const intervaloDeAtualizacao = refreshIntervalMs(selected?.messages);

  useEffect(() => {
    const refresh = () => {
      void loadList();
      if (selected) void open(selected.id, messagePage);
    };
    const interval = setInterval(refresh, intervaloDeAtualizacao);
    // Voltar para a aba atualiza na hora, em vez de esperar o próximo ciclo.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [intervaloDeAtualizacao, loadList, messagePage, open, selected]);

  useEffect(() => {
    if (messagePage === 1 && messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }
  }, [messagePage, selected?.id, selected?.messages?.length]);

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
      setMessagePage(1);
      await open(selected.id, 1);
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
      await open(selected.id, messagePage);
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
      await open(selected.id, messagePage);
      await loadList();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao tentar reenviar.',
      );
    } finally {
      setRetryingMessageId(null);
    }
  }

  async function deleteInboundMessage(messageId: string) {
    if (!selected) return;
    const confirmed = window.confirm(
      'Excluir esta mensagem recebida? Esta ação não poderá ser desfeita.',
    );
    if (!confirmed) return;

    setDeletingMessageId(messageId);
    setError('');
    try {
      await api(`/messages/${messageId}`, { method: 'DELETE' });
      setMessagePage(1);
      await open(selected.id, 1);
      await loadList();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Falha ao excluir mensagem.',
      );
    } finally {
      setDeletingMessageId(null);
    }
  }

  async function changeMessagePage(nextPage: number) {
    if (!selected || nextPage === messagePage) return;
    setError('');
    try {
      await open(selected.id, nextPage);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Falha ao carregar mensagens.',
      );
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

  const unreadTotal = items.reduce(
    (total, conversation) => total + conversation.unreadCount,
    0,
  );
  const selectedAutomation = selected
    ? getAutomationStatus(selected.automationState)
    : null;
  const selectedLeadStatus = selected?.lead
    ? getLeadStatus(selected.lead.status)
    : null;
  // Toda conversa nasce de uma mensagem do contato, e todo inbound já grava
  // o opt-in sozinho (recordInboundConsent, na API) — então o consentimento
  // só falta aqui em dois casos residuais: o contato pediu descadastro, ou a
  // primeira mensagem dele foi lida como pedido de descadastro. Por isso o
  // registro manual abaixo é escrito como reativação, não como cadastro.
  const activeConsent =
    selected?.contact.whatsappConsents?.[0]?.action === 'GRANTED'
      ? selected.contact.whatsappConsents[0]
      : null;
  const optedOutAt = selected?.contact.optedOutAt
    ? new Date(selected.contact.optedOutAt).toLocaleDateString('pt-BR')
    : null;

  return (
    <div className="conversation-page">
      <header className="page-header conversation-page-header">
        <div>
          <p className="eyebrow">Atendimento</p>
          <p>Responda contatos e acompanhe a qualificação em tempo real.</p>
        </div>
        <div className="conversation-overview">
          <span className="live-status">
            <i /> Atualização em tempo real
          </span>
          <strong>{unreadTotal}</strong>
          <small>não lidas</small>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <section className="conversation-layout">
        <aside className="conversation-list panel">
          <div className="conversation-list-header">
            <div className="conversation-list-title">
              <div>
                <strong>Caixa de entrada</strong>
                <small>{pagination.total} conversas</small>
              </div>
              {unreadTotal > 0 && <span>{unreadTotal} novas</span>}
            </div>
            <label className="search-field">
              <span>
                <Icon name="search" size={16} />
              </span>
              <input
                aria-label="Buscar conversas"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Buscar nome ou telefone"
                value={search}
              />
            </label>
          </div>
          <div className="conversation-list-items">
            {items.map((conversation) => {
              const automation = getAutomationStatus(
                conversation.automationState,
              );
              const contactName =
                conversation.contact.name ?? conversation.contact.phone;
              return (
                <button
                  className={`conversation-item${
                    selected?.id === conversation.id ? ' selected' : ''
                  }${conversation.unreadCount ? ' unread' : ''}`}
                  key={conversation.id}
                  onClick={() => {
                    leadConversationIdRef.current = null;
                    void openConversation(conversation.id);
                  }}
                >
                  <span className="avatar conversation-avatar">
                    {contactName[0]?.toUpperCase()}
                    <i className={`presence-dot status-${automation.tone}`} />
                  </span>
                  <span className="conversation-preview">
                    <strong>{contactName}</strong>
                    <small>
                      {conversation.messages?.[0]?.content ?? 'Sem mensagem'}
                    </small>
                    <em>{automation.label}</em>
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
              );
            })}
            {!items.length && (
              <div className="empty-state">Nenhuma conversa encontrada.</div>
            )}
          </div>
          <nav
            aria-label="Paginação das conversas"
            className="conversation-pagination"
          >
            <button
              className="secondary-button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              type="button"
            >
              Anterior
            </button>
            <span>
              Página {pagination.page} de {pagination.totalPages}
              <small>{pagination.total} conversa(s)</small>
            </span>
            <button
              className="secondary-button"
              disabled={page >= pagination.totalPages}
              onClick={() =>
                setPage((current) =>
                  Math.min(pagination.totalPages, current + 1),
                )
              }
              type="button"
            >
              Próxima
            </button>
          </nav>
        </aside>
        <article className="chat-panel panel">
          {!selected ? (
            <div className="empty-state">Selecione uma conversa.</div>
          ) : (
            <>
              <header className="chat-header">
                <div className="chat-contact">
                  <span className="avatar">
                    {(selected.contact.name ??
                      selected.contact.phone)[0]?.toUpperCase()}
                  </span>
                  <span>
                    <strong>
                      {selected.contact.name ?? selected.contact.phone}
                    </strong>
                    <small>WhatsApp · {selected.contact.phone}</small>
                  </span>
                </div>
                <div className="chat-actions">
                  <span
                    className={`status-tag status-${selectedAutomation?.tone ?? 'neutral'}`}
                  >
                    <i /> {selectedAutomation?.label}
                  </span>
                  <div className="actions">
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
                </div>
              </header>
              <div className="chat-history">
                <nav
                  aria-label="Paginação das mensagens do chat"
                  className="message-pagination"
                >
                  <button
                    className="secondary-button"
                    disabled={
                      messagePage >=
                      (selected.messagePagination?.totalPages ?? 1)
                    }
                    onClick={() => void changeMessagePage(messagePage + 1)}
                    type="button"
                  >
                    <Icon name="arrowLeft" size={14} /> Mais antigas
                  </button>
                  <span>
                    Página {selected.messagePagination?.page ?? 1} de{' '}
                    {selected.messagePagination?.totalPages ?? 1}
                    <small>
                      {selected.messagePagination?.total ?? 0} mensagem(ns)
                    </small>
                  </span>
                  <button
                    className="secondary-button"
                    disabled={messagePage <= 1}
                    onClick={() => void changeMessagePage(messagePage - 1)}
                    type="button"
                  >
                    Mais recentes <Icon name="arrowRight" size={14} />
                  </button>
                </nav>
                <div className="messages" ref={messagesRef}>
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
                      <div className="message-meta">
                        <small>
                          {new Date(message.createdAt).toLocaleString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {' · '}
                          {getMessageStatusLabel(message.status)}
                        </small>
                        {message.direction === 'INBOUND' && canWrite && (
                          <button
                            aria-label="Excluir mensagem recebida"
                            className="message-delete"
                            disabled={deletingMessageId === message.id}
                            onClick={() =>
                              void deleteInboundMessage(message.id)
                            }
                            type="button"
                          >
                            {deletingMessageId === message.id
                              ? 'Excluindo…'
                              : 'Excluir'}
                          </button>
                        )}
                      </div>
                      {message.status === 'FAILED' && (
                        <div className="message-failure">
                          <span className="message-error">
                            Falha no envio
                            {message.failureCode
                              ? `: ${message.failureCode}`
                              : ''}
                          </span>
                          {podeReenviarMensagem(message) && canWrite && (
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
                  {!selected.messages?.length && (
                    <div className="empty-state">
                      Nenhuma mensagem nesta página.
                    </div>
                  )}
                </div>
              </div>
              {canWrite && (
                <form className="composer" onSubmit={send}>
                  <div className="composer-field">
                    <textarea
                      aria-label="Mensagem"
                      maxLength={4096}
                      name="text"
                      placeholder="Escreva uma mensagem…"
                      required
                      rows={2}
                    />
                    <small>Enter para nova linha · até 4.096 caracteres</small>
                  </div>
                  <button
                    className="primary-button"
                    disabled={sending || Boolean(selected.contact.optedOutAt)}
                    type="submit"
                  >
                    {sending ? (
                      'Enviando…'
                    ) : (
                      <>
                        Enviar <Icon name="send" size={15} />
                      </>
                    )}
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
                <dd>
                  <span className="stage-tag">
                    {selected.lead.pipelineStage?.name}
                  </span>
                </dd>
                <dt>Status</dt>
                <dd>
                  <span
                    className={`status-tag status-${selectedLeadStatus?.tone ?? 'neutral'}`}
                  >
                    {selectedLeadStatus?.label}
                  </span>
                </dd>
                <dt>Responsável</dt>
                <dd>{selected.lead.owner?.name ?? 'Não atribuído'}</dd>
              </dl>
              <dl>
                <dt>Autorização para enviar mensagens</dt>
                <dd>
                  {activeConsent
                    ? `Liberado · ${getWhatsAppConsentSourceLabel(activeConsent.source)}`
                    : optedOutAt
                      ? `Pediu descadastro em ${optedOutAt}`
                      : 'Nenhuma autorização registrada'}
                </dd>
              </dl>
              {!activeConsent && (
                <div className="section-gap">
                  <p className="form-error">
                    {optedOutAt
                      ? 'Envio bloqueado: o contato pediu para não receber mais mensagens.'
                      : 'Envio bloqueado: não há autorização registrada para este contato.'}
                  </p>
                  {canManageSettings ? (
                    <form className="grid section-gap" onSubmit={recordOptIn}>
                      <p className="muted">
                        {optedOutAt
                          ? 'Ele voltou a procurar o escritório e quer ser atendido? Registre como essa nova autorização foi dada — isso reativa o contato.'
                          : 'Costuma acontecer quando a primeira mensagem do contato foi lida como pedido de descadastro. Registre como ele autorizou o atendimento.'}
                      </p>
                      <label>
                        Como ele autorizou
                        <input
                          maxLength={100}
                          name="source"
                          placeholder="Pediu por telefone, assinou contrato, confirmou no atendimento..."
                          required
                        />
                      </label>
                      <label>
                        Onde isso ficou registrado
                        <textarea
                          maxLength={2000}
                          name="evidence"
                          placeholder="Número do contrato, protocolo do atendimento, print da conversa..."
                          required
                          rows={2}
                        />
                      </label>
                      <button className="secondary-button" type="submit">
                        {optedOutAt
                          ? 'Reativar contato'
                          : 'Registrar autorização'}
                      </button>
                      <small>
                        Isso libera o envio, mas não reabre a janela do
                        WhatsApp: o contato ainda precisa ter escrito nas
                        últimas 24 horas para receber uma resposta.
                      </small>
                    </form>
                  ) : (
                    <p className="muted">
                      Peça a um administrador para registrar a autorização.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </aside>
      </section>
    </div>
  );
}
