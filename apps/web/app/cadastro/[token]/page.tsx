'use client';

import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useMemo, useState } from 'react';

import { api, jsonBody } from '../../../src/lib/api';

type Partner = {
  id: string;
  name: string;
  cpf: string;
  rg: string;
  maritalStatus: string;
  profession: string;
  email: string;
  phone: string;
  residentialAddress: string;
  participationPercentage: number;
  complete: boolean;
  documents: Array<{
    id: string;
    type: 'IDENTITY' | 'ADDRESS_PROOF';
    status: string;
    fileName: string;
    ocrStatus: string;
    rejectionReason?: string | null;
  }>;
};

type Onboarding = {
  id: string;
  status: string;
  expiresAt: string;
  serviceName: string;
  company: {
    desiredCompanyName?: string | null;
    primaryActivity?: string | null;
    secondaryActivities?: string[] | null;
    businessAddress?: string | null;
    businessCity?: string | null;
    businessState?: string | null;
    capitalSocialInCents?: number | null;
    observations?: string | null;
  };
  partners: Partner[];
  issues: Array<{
    id: string;
    partnerId?: string | null;
    documentId?: string | null;
    fieldKey?: string | null;
    description: string;
  }>;
  progress: { complete: boolean; missing: string[] };
};

const emptyPartner = {
  name: '',
  cpf: '',
  rg: '',
  maritalStatus: '',
  profession: '',
  email: '',
  phone: '',
  residentialAddress: '',
  participationPercentage: '',
};

function cpfDigits(value: string) {
  return value.replace(/\D/g, '').slice(0, 11);
}

function formatCpf(value: string) {
  const digits = cpfDigits(value);
  return digits
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

function validCpfDigits(digits: string) {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(digits[index]) * (length + 1 - index);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  return digit(9) === Number(digits[9]) && digit(10) === Number(digits[10]);
}

function updateCpfInput(input: HTMLInputElement, requireComplete = false) {
  input.value = formatCpf(input.value);
  const digits = cpfDigits(input.value);
  const message =
    digits.length > 0 && digits.length < 11 && requireComplete
      ? 'Informe os 11 dígitos do CPF.'
      : digits.length === 11 && !validCpfDigits(digits)
        ? 'Confira o CPF: os dígitos verificadores não conferem.'
        : '';
  input.setCustomValidity(message);
}

export default function OnboardingPage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<Onboarding | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [partnerError, setPartnerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [addingPartner, setAddingPartner] = useState(false);
  const [reviewingPartnerId, setReviewingPartnerId] = useState<string | null>(
    null,
  );

  async function load() {
    setData(await api<Onboarding>(`/public/onboarding/${token}`));
  }

  useEffect(() => {
    void load().catch((caught) =>
      setError(
        caught instanceof Error ? caught.message : 'Cadastro indisponível.',
      ),
    );
  }, [token]);

  const progress = useMemo(() => {
    if (!data) return 0;
    const total = 2 + data.partners.length * 3;
    const company =
      data.company.desiredCompanyName && data.company.primaryActivity ? 2 : 0;
    const partnerPoints = data.partners.reduce(
      (sum, partner) =>
        sum +
        1 +
        partner.documents.filter((document) =>
          ['IDENTITY', 'ADDRESS_PROOF'].includes(document.type),
        ).length,
      0,
    );
    return Math.min(
      100,
      Math.round(((company + partnerPoints) / Math.max(1, total)) * 100),
    );
  }, [data]);

  async function run(
    operation: () => Promise<Onboarding>,
    message = 'Rascunho salvo.',
  ) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await operation();
      setData(updated);
      setNotice(message);
      return null;
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : 'Não foi possível salvar.';
      setError(message);
      return message;
    } finally {
      setBusy(false);
    }
  }

  async function saveCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      api<Onboarding>(`/public/onboarding/${token}/company`, {
        method: 'PATCH',
        ...jsonBody({
          desiredCompanyName: form.get('desiredCompanyName'),
          primaryActivity: form.get('primaryActivity'),
          secondaryActivities: String(form.get('secondaryActivities') ?? '')
            .split('\n')
            .map((item) => item.trim())
            .filter(Boolean),
          businessAddress: form.get('businessAddress'),
          businessCity: form.get('businessCity'),
          businessState: form.get('businessState'),
          capitalSocialInCents: Math.round(
            Number(form.get('capitalSocial')) * 100,
          ),
          observations: form.get('observations'),
        }),
      }),
    );
  }

  async function savePartner(
    event: FormEvent<HTMLFormElement>,
    partnerId?: string,
  ) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    const path = partnerId
      ? `/public/onboarding/${token}/partners/${partnerId}`
      : `/public/onboarding/${token}/partners`;
    setPartnerError('');
    const failure = await run(
      () =>
        api<Onboarding>(path, {
          method: partnerId ? 'PATCH' : 'POST',
          ...jsonBody(payload),
        }),
      partnerId ? 'Dados do sócio salvos.' : 'Sócio adicionado.',
    );
    setPartnerError(failure ?? '');
    if (failure) {
      requestAnimationFrame(() =>
        document
          .getElementById('partner-save-error')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      );
      return;
    }
    if (!partnerId) setAddingPartner(false);
  }

  async function upload(
    partnerId: string,
    type: 'IDENTITY' | 'ADDRESS_PROOF',
    file?: File,
  ) {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    await run(
      () =>
        api<Onboarding>(
          `/public/onboarding/${token}/partners/${partnerId}/documents/${type}`,
          { method: 'POST', body: form },
        ),
      'Documento recebido e encaminhado para leitura OCR.',
    );
  }

  if (!data) {
    return (
      <main className="onboarding-shell">
        <div className="onboarding-loading">
          {error || 'Carregando cadastro seguro…'}
        </div>
      </main>
    );
  }

  const locked = [
    'SUBMITTED',
    'UNDER_REVIEW',
    'APPROVED',
    'COMPLETED',
  ].includes(data.status);
  if (locked) {
    return (
      <main className="onboarding-shell">
        <article className="onboarding-card onboarding-success">
          <span className="success-mark">✓</span>
          <p className="eyebrow">Cadastro recebido</p>
          <h1>Obrigado. Seus dados estão seguros.</h1>
          <p>
            {data.status === 'COMPLETED'
              ? 'O processo foi concluído.'
              : 'Nossa equipe fará a conferência e avisará você pelo WhatsApp.'}
          </p>
        </article>
      </main>
    );
  }

  const showNewPartner = addingPartner || data.partners.length === 0;

  return (
    <main className="onboarding-shell">
      <header className="onboarding-header">
        <div>
          <p className="eyebrow">PACEC · ambiente seguro</p>
          <h1>Cadastro para abertura da empresa</h1>
          <p>
            Preencha os dados e envie cópias legíveis dos documentos de cada
            sócio.
          </p>
        </div>
        <div className="onboarding-progress">
          <strong>{progress}%</strong>
          <span>preenchido</span>
          <progress max={100} value={progress} />
        </div>
      </header>

      {data.issues.length > 0 && (
        <section className="onboarding-alert" role="alert">
          <strong>Correções solicitadas</strong>
          <ul>
            {data.issues.map((issue) => (
              <li key={issue.id}>{issue.description}</li>
            ))}
          </ul>
        </section>
      )}
      {error && <p className="form-error onboarding-feedback">{error}</p>}
      {notice && (
        <p className="onboarding-feedback success-feedback">{notice}</p>
      )}

      <section className="onboarding-card">
        <div className="section-heading">
          <span>1</span>
          <div>
            <h2>Dados da empresa</h2>
            <p>Você pode salvar e continuar depois.</p>
          </div>
        </div>
        <form className="onboarding-form" onSubmit={saveCompany}>
          <label className="wide">
            Nome empresarial desejado
            <input
              defaultValue={data.company.desiredCompanyName ?? ''}
              name="desiredCompanyName"
              required
            />
          </label>
          <label className="wide">
            Atividade principal
            <textarea
              defaultValue={data.company.primaryActivity ?? ''}
              name="primaryActivity"
              required
              rows={3}
            />
          </label>
          <label className="wide">
            Atividades secundárias <small>Uma por linha, se houver.</small>
            <textarea
              defaultValue={(data.company.secondaryActivities ?? []).join('\n')}
              name="secondaryActivities"
              rows={3}
            />
          </label>
          <label className="wide">
            Endereço empresarial
            <input
              defaultValue={data.company.businessAddress ?? ''}
              name="businessAddress"
              required
            />
          </label>
          <label>
            Cidade
            <input
              defaultValue={data.company.businessCity ?? ''}
              name="businessCity"
              required
            />
          </label>
          <label>
            UF
            <input
              defaultValue={data.company.businessState ?? ''}
              maxLength={2}
              name="businessState"
              required
            />
          </label>
          <label>
            Capital social (R$)
            <input
              defaultValue={
                data.company.capitalSocialInCents
                  ? data.company.capitalSocialInCents / 100
                  : ''
              }
              min="0.01"
              name="capitalSocial"
              required
              step="0.01"
              type="number"
            />
          </label>
          <label className="wide">
            Observações
            <textarea
              defaultValue={data.company.observations ?? ''}
              name="observations"
              rows={3}
            />
          </label>
          <div className="wide form-actions">
            <button className="primary-button" disabled={busy}>
              Salvar dados da empresa
            </button>
          </div>
        </form>
      </section>

      <section className="onboarding-card">
        <div className="section-heading">
          <span>2</span>
          <div>
            <h2>Sócios e documentos</h2>
            <p>
              Inclua todos os sócios. As participações devem totalizar 100%.
            </p>
          </div>
        </div>
        {partnerError && (
          <p
            className="form-error onboarding-feedback"
            id="partner-save-error"
            role="alert"
          >
            Não foi possível salvar o sócio: {partnerError}
          </p>
        )}
        <div className="partner-list">
          <div className="partner-flow-note">
            <strong>Cadastre todos os sócios</strong>
            <span>
              Depois de salvar cada sócio, os campos de documentos ficam
              disponíveis no próprio cartão. Você pode enviar os arquivos em
              qualquer ordem.
            </span>
          </div>
          {data.partners.map((partner, index) => (
            <PartnerForm
              key={partner.id}
              index={index}
              partner={partner}
              collapsed={partner.complete && reviewingPartnerId !== partner.id}
              busy={busy}
              onSave={savePartner}
              onUpload={upload}
              onReview={() => setReviewingPartnerId(partner.id)}
              onCollapse={() => setReviewingPartnerId(null)}
              onRemove={
                data.partners.length > 1 && index === data.partners.length - 1
                  ? async () => {
                      await run(
                        () =>
                          api<Onboarding>(
                            `/public/onboarding/${token}/partners/${partner.id}`,
                            {
                              method: 'DELETE',
                            },
                          ),
                        'Sócio removido.',
                      );
                    }
                  : undefined
              }
            />
          ))}
          {showNewPartner && (
            <PartnerForm
              index={data.partners.length}
              busy={busy}
              onSave={savePartner}
              onCancel={
                data.partners.length ? () => setAddingPartner(false) : undefined
              }
            />
          )}
        </div>
        {!showNewPartner && (
          <button
            className="secondary-button add-partner"
            disabled={busy}
            onClick={() => setAddingPartner(true)}
            type="button"
          >
            + Adicionar Sócio {data.partners.length + 1}
          </button>
        )}
      </section>

      <section className="onboarding-card review-card">
        <div className="section-heading">
          <span>3</span>
          <div>
            <h2>Revisão e envio</h2>
            <p>
              Confira antes de concluir. Depois do envio, a edição ficará
              bloqueada durante a análise.
            </p>
          </div>
        </div>
        <ul className="review-list">
          <li className={data.company.desiredCompanyName ? 'done' : ''}>
            Dados da empresa
          </li>
          <li className={data.partners.length ? 'done' : ''}>
            {data.partners.length} sócio(s) cadastrado(s)
          </li>
          <li className={data.progress.complete ? 'done' : ''}>
            Documentos e participações completos
          </li>
        </ul>
        <label className="truth-check">
          <input id="truthAccepted" type="checkbox" /> Declaro que as
          informações são verdadeiras e que os arquivos enviados correspondem
          aos documentos solicitados.
        </label>
        <button
          className="primary-button submit-onboarding"
          disabled={busy || !data.progress.complete}
          onClick={() => {
            const accepted =
              (
                document.getElementById(
                  'truthAccepted',
                ) as HTMLInputElement | null
              )?.checked === true;
            void run(
              () =>
                api<Onboarding>(`/public/onboarding/${token}/submit`, {
                  method: 'POST',
                  ...jsonBody({ truthAccepted: accepted }),
                }),
              'Cadastro enviado.',
            );
          }}
          type="button"
        >
          Enviar cadastro para conferência
        </button>
        {!data.progress.complete && (
          <p className="muted">
            Complete todos os campos, os 100% de participação e os dois
            documentos de cada sócio.
          </p>
        )}
      </section>
      <footer className="onboarding-footer">
        Seus dados são transmitidos de forma segura e os arquivos permanecem
        privados.
      </footer>
    </main>
  );
}

function PartnerForm({
  partner,
  index,
  busy,
  collapsed = false,
  onSave,
  onUpload,
  onRemove,
  onCancel,
  onReview,
  onCollapse,
}: {
  partner?: Partner;
  index: number;
  busy: boolean;
  collapsed?: boolean;
  onSave: (
    event: FormEvent<HTMLFormElement>,
    partnerId?: string,
  ) => Promise<void>;
  onUpload?: (
    partnerId: string,
    type: 'IDENTITY' | 'ADDRESS_PROOF',
    file?: File,
  ) => Promise<void>;
  onRemove?: () => Promise<void>;
  onCancel?: () => void;
  onReview?: () => void;
  onCollapse?: () => void;
}) {
  const values = partner ?? emptyPartner;
  if (partner && collapsed) {
    return (
      <article className="partner-card partner-card-complete">
        <div>
          <span className="partner-complete-mark">✓</span>
          <div>
            <h3>Sócio {index + 1} concluído</h3>
            <p>
              {partner.name} · CPF final {partner.cpf.slice(-4)}
            </p>
          </div>
        </div>
        <button className="secondary-button" onClick={onReview} type="button">
          Revisar
        </button>
      </article>
    );
  }
  return (
    <article className="partner-card">
      <div className="partner-title">
        <h3>Sócio {index + 1}</h3>
        <div className="partner-title-actions">
          {partner?.complete && onCollapse && (
            <button className="text-button" onClick={onCollapse} type="button">
              Recolher
            </button>
          )}
          {partner && onRemove && (
            <button
              className="text-danger"
              disabled={busy}
              onClick={() => void onRemove()}
              type="button"
            >
              Remover
            </button>
          )}
        </div>
      </div>
      <form
        className="onboarding-form"
        onSubmit={(event) => void onSave(event, partner?.id)}
      >
        <label className="wide">
          Nome completo
          <input defaultValue={values.name} name="name" required />
        </label>
        <label>
          CPF <small>Será validado antes de salvar.</small>
          <input
            autoComplete="off"
            defaultValue={formatCpf(values.cpf)}
            inputMode="numeric"
            maxLength={14}
            name="cpf"
            onBlur={(event) => updateCpfInput(event.currentTarget, true)}
            onInput={(event) => updateCpfInput(event.currentTarget)}
            pattern="[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}"
            placeholder="000.000.000-00"
            required
            title="Informe um CPF válido com 11 dígitos."
          />
        </label>
        <label>
          RG
          <input defaultValue={values.rg} name="rg" required />
        </label>
        <label>
          Estado civil
          <select
            defaultValue={values.maritalStatus}
            name="maritalStatus"
            required
          >
            <option value="">Selecione</option>
            <option>Solteiro(a)</option>
            <option>Casado(a)</option>
            <option>Divorciado(a)</option>
            <option>Viúvo(a)</option>
            <option>União estável</option>
          </select>
        </label>
        <label>
          Profissão
          <input defaultValue={values.profession} name="profession" required />
        </label>
        <label>
          E-mail
          <input
            defaultValue={values.email}
            name="email"
            required
            type="email"
          />
        </label>
        <label>
          Telefone
          <input defaultValue={values.phone} name="phone" required type="tel" />
        </label>
        <label className="wide">
          Endereço residencial
          <input
            defaultValue={values.residentialAddress}
            name="residentialAddress"
            required
          />
        </label>
        <label>
          Participação societária (%)
          <input
            defaultValue={values.participationPercentage}
            max="100"
            min="0.01"
            name="participationPercentage"
            required
            step="0.01"
            type="number"
          />
        </label>
        <div className="wide form-actions">
          <button className="primary-button" disabled={busy}>
            {partner ? 'Salvar dados do sócio' : 'Adicionar sócio'}
          </button>
          {onCancel && (
            <button
              className="secondary-button"
              onClick={onCancel}
              type="button"
            >
              Cancelar
            </button>
          )}
        </div>
      </form>
      {partner && onUpload && (
        <div className="partner-documents">
          <div className="partner-next-step">
            <strong>Agora envie os documentos do Sócio {index + 1}</strong>
            <span>Os arquivos são vinculados somente a este sócio.</span>
          </div>
          <div className="document-grid">
            <DocumentUpload
              label="Cópia do RG (frente e verso) ou CNH completa"
              document={partner.documents.find(
                (item) => item.type === 'IDENTITY',
              )}
              disabled={busy}
              onChange={(file) => onUpload(partner.id, 'IDENTITY', file)}
            />
            <DocumentUpload
              label="Cópia do comprovante de endereço"
              document={partner.documents.find(
                (item) => item.type === 'ADDRESS_PROOF',
              )}
              disabled={busy}
              onChange={(file) => onUpload(partner.id, 'ADDRESS_PROOF', file)}
            />
          </div>
        </div>
      )}
    </article>
  );
}

function DocumentUpload({
  label,
  document,
  disabled,
  onChange,
}: {
  label: string;
  document?: Partner['documents'][number];
  disabled: boolean;
  onChange: (file?: File) => Promise<void>;
}) {
  return (
    <label className={`document-upload ${document ? 'has-file' : ''}`}>
      <strong>
        {document ? '✓' : '↑'} {label}
      </strong>
      <small>
        {document
          ? `${document.fileName} · ${document.status}`
          : 'PDF, JPG ou PNG · até 10 MB'}
      </small>
      {document?.rejectionReason && <em>{document.rejectionReason}</em>}
      <input
        accept="application/pdf,image/jpeg,image/png"
        disabled={disabled}
        onChange={(event) => {
          const input = event.currentTarget;
          void onChange(input.files?.[0]).finally(() => {
            input.value = '';
          });
        }}
        type="file"
      />
    </label>
  );
}
