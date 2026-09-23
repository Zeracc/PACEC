/**
 * Números do Painel que vêm do schema `judicial`.
 *
 * Até a entrega 020 o Painel do Jurídico mostrava contagens do Contábil —
 * processos de abertura de empresa, fila do worker contábil e webhooks da
 * outra pilha. Todas davam zero e uma delas enganava: "processo", no
 * Jurídico, é processo judicial. Estes são os equivalentes verdadeiros.
 *
 * Devolve o SQL em vez de executá-lo: quem chama é o CRM, com o mesmo client
 * Prisma do resto do Painel (`@pacec/crm`, `DashboardService`).
 */
export type JudicialPanelMetrics = {
  /** Processos sem consulta concluída no período (nunca consultados contam). */
  processosSemConsulta: number;
  /** Mensagens de clientes recebidas nas últimas 24 horas. */
  recebidasEm24h: number;
  /** Entregas por situação nos últimos 30 dias. */
  entregas: Record<string, number>;
  /** Envios recusados ou bloqueados por template nos últimos 7 dias. */
  falhasDeEnvio: number;
  /** Envios incertos (`UNKNOWN`) nos últimos 7 dias: podem ter chegado. */
  enviosIncertos: number;
};

export const DIAS_SEM_CONSULTA = 7;

export function judicialPanelMetrics(input: {
  organizationId: string;
  diasSemConsulta?: number;
}): { sql: string; values: unknown[] } {
  const dias = input.diasSemConsulta ?? DIAS_SEM_CONSULTA;
  return {
    sql: `
      SELECT
        (SELECT count(*) FROM judicial.cases c
          WHERE c.organization_id = $1::uuid
            AND NOT EXISTS (
              SELECT 1 FROM judicial.queries q
               WHERE q.organization_id = c.organization_id
                 AND q.case_id = c.id
                 AND q.status = 'COMPLETED'
                 AND q.completed_at > now() - ($2 || ' days')::interval
            )
        )::int AS "processosSemConsulta",
        (SELECT count(*) FROM judicial.inbound i
          WHERE i.organization_id = $1::uuid
            AND i.created_at > now() - interval '24 hours'
        )::int AS "recebidasEm24h",
        COALESCE((
          SELECT jsonb_object_agg(situacao, total) FROM (
            SELECT d.status AS situacao, count(*)::int AS total
              FROM judicial.deliveries d
             WHERE d.organization_id = $1::uuid
               AND d.created_at > now() - interval '30 days'
             GROUP BY d.status
          ) AS por_situacao
        ), '{}'::jsonb) AS "entregas",
        (SELECT count(*) FROM judicial.deliveries d
          WHERE d.organization_id = $1::uuid
            AND d.status IN ('FAILED','BLOCKED')
            AND d.created_at > now() - interval '7 days'
        )::int AS "falhasDeEnvio",
        (SELECT count(*) FROM judicial.deliveries d
          WHERE d.organization_id = $1::uuid
            AND d.status = 'UNKNOWN'
            AND d.created_at > now() - interval '7 days'
        )::int AS "enviosIncertos"
    `,
    values: [input.organizationId, String(dias)],
  };
}
