'use client';

const fieldLabels: Record<string, string> = {
  birthDate: 'Data de nascimento',
  city: 'Cidade',
  cnpj: 'CNPJ',
  cnpjCandidates: 'CNPJs encontrados',
  configuredType: 'Tipo solicitado',
  corporateName: 'Razão social',
  cpf: 'CPF',
  cpfCandidates: 'CPFs encontrados',
  dateCandidates: 'Datas encontradas',
  documentNumber: 'Número do documento',
  documentType: 'Tipo identificado',
  fullName: 'Nome completo',
  issueDate: 'Data de emissão',
  issuer: 'Emissor',
  number: 'Número',
  pages: 'Páginas processadas',
  partners: 'Sócios encontrados',
  postalCode: 'CEP',
  state: 'UF',
  street: 'Logradouro',
  totalAmount: 'Valor total',
};

const hiddenFields = new Set(['requiresHumanReview']);
const readOnlyFields = new Set(['documentType', 'configuredType', 'pages']);

function humanizeKey(key: string) {
  if (fieldLabels[key]) return fieldLabels[key];
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .trim();
  return spaced
    ? `${spaced.charAt(0).toLocaleUpperCase('pt-BR')}${spaced.slice(1)}`
    : 'Campo extraído';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '')
    return 'Não identificado';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) {
    if (!value.length) return 'Nenhum valor identificado';
    return value.map((item) => displayValue(item)).join(' · ');
  }
  if (isObject(value)) {
    return Object.entries(value)
      .map(([key, item]) => `${humanizeKey(key)}: ${displayValue(item)}`)
      .join(' · ');
  }
  return String(value);
}

function inputValue(value: unknown) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value))
    return value.map((item) => displayValue(item)).join('\n');
  if (isObject(value)) return displayValue(value);
  return String(value);
}

function changedValue(original: unknown, value: string): unknown {
  if (Array.isArray(original)) {
    return value
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof original === 'number') {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : original;
  }
  if (typeof original === 'boolean') return value === 'true';
  return value.trim() || null;
}

function visibleEntries(data?: Record<string, unknown> | null) {
  return Object.entries(data ?? {}).filter(([key]) => !hiddenFields.has(key));
}

export function OcrReviewFieldsEditor({
  data,
  onChange,
}: {
  data: Record<string, unknown>;
  onChange: (data: Record<string, unknown>) => void;
}) {
  const entries = visibleEntries(data);
  const technical = entries.filter(([key]) => readOnlyFields.has(key));
  const editable = entries.filter(([key]) => !readOnlyFields.has(key));

  return (
    <div className="ocr-fields-editor">
      {technical.length > 0 && (
        <dl className="ocr-technical-summary">
          {technical.map(([key, value]) => (
            <div key={key}>
              <dt>{humanizeKey(key)}</dt>
              <dd>{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="ocr-field-grid">
        {editable.map(([key, value]) => (
          <label key={key}>
            {humanizeKey(key)}
            {Array.isArray(value) || isObject(value) ? (
              <textarea
                disabled={isObject(value)}
                onChange={(event) =>
                  onChange({
                    ...data,
                    [key]: changedValue(value, event.target.value),
                  })
                }
                placeholder="Um valor por linha"
                rows={Math.max(2, Array.isArray(value) ? value.length : 2)}
                value={inputValue(value)}
              />
            ) : typeof value === 'boolean' ? (
              <select
                onChange={(event) =>
                  onChange({ ...data, [key]: event.target.value === 'true' })
                }
                value={String(value)}
              >
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            ) : (
              <input
                onChange={(event) =>
                  onChange({
                    ...data,
                    [key]: changedValue(value, event.target.value),
                  })
                }
                value={inputValue(value)}
              />
            )}
            {isObject(value) && (
              <small className="muted">
                Campo composto preservado automaticamente.
              </small>
            )}
          </label>
        ))}
      </div>
      {!editable.length && (
        <p className="muted">
          O OCR não encontrou campos estruturados. Confira o texto reconhecido e
          o arquivo original antes de decidir.
        </p>
      )}
    </div>
  );
}

export function OcrReviewFieldsSummary({
  data,
}: {
  data?: Record<string, unknown> | null;
}) {
  const entries = visibleEntries(data);
  if (!entries.length) {
    return <p className="muted">Nenhum campo estruturado foi identificado.</p>;
  }
  return (
    <dl className="ocr-fields-summary">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{humanizeKey(key)}</dt>
          <dd>{displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HumanReadableData({
  data,
}: {
  data?: Record<string, unknown> | null;
}) {
  const entries = Object.entries(data ?? {});
  if (!entries.length) return <p className="muted">Nenhum dado consolidado.</p>;
  return (
    <dl className="ocr-fields-summary corporate-data-summary">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{humanizeKey(key)}</dt>
          <dd>{displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
