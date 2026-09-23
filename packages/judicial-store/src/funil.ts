import { randomUUID } from 'node:crypto';

import type pg from 'pg';

/**
 * Etapas do funil jurídico, na ordem em que o `bootstrap-office.ts` as cria.
 * Escritório que renomeou as suas simplesmente não é movido — nada aqui cria
 * etapa nova nem renomeia a existente.
 */
export const FUNIL_EM_ATENDIMENTO = 'Em atendimento';
export const FUNIL_CLIENTE = 'Cliente';

/**
 * Move o lead para uma etapa adiante da atual.
 *
 * Antes o lead nascia em "Novo contato" e ficava lá para sempre, mesmo com
 * processo consultado e reunião marcada (lista de melhorias do responsável,
 * 23/09/2026). Só anda para frente e nunca sai de uma etapa final: quem foi
 * encerrado ou movido à mão pela equipe não volta porque chegou mais uma
 * mensagem. O histórico do lead registra que quem moveu foi a automação.
 */
export async function avancarFunil(
  db: pg.PoolClient,
  organizationId: string,
  leadId: string,
  stageName: string,
) {
  const atual = await db.query<{
    stageId: string;
    pipelineId: string;
    position: number;
    isFinal: boolean;
  }>(
    `SELECT s.id AS "stageId",s."pipelineId",s.position,s."isFinal"
     FROM "Lead" l JOIN "PipelineStage" s ON s.id=l."pipelineStageId"
     WHERE l.id=$1 AND l."organizationId"=$2`,
    [leadId, organizationId],
  );
  const etapa = atual.rows[0];
  if (!etapa || etapa.isFinal) return false;
  const alvo = await db.query<{ id: string }>(
    'SELECT id FROM "PipelineStage" WHERE "pipelineId"=$1 AND name=$2 AND position>$3',
    [etapa.pipelineId, stageName, etapa.position],
  );
  if (!alvo.rowCount) return false;
  const destino = alvo.rows[0]!.id;
  await db.query(
    'UPDATE "Lead" SET "pipelineStageId"=$2,"updatedAt"=now() WHERE id=$1',
    [leadId, destino],
  );
  await db.query(
    `INSERT INTO "LeadHistory"(id,"organizationId","leadId","userId",action,before,after,"createdAt")
     VALUES($1,$2,$3,NULL,'PIPELINE_STAGE_CHANGED_AUTOMATICALLY',$4,$5,now())`,
    [
      randomUUID(),
      organizationId,
      leadId,
      JSON.stringify({ pipelineStageId: etapa.stageId }),
      JSON.stringify({ pipelineStageId: destino, stageName }),
    ],
  );
  return true;
}

/**
 * Aprovar o vínculo de um contato a um processo é o escritório dizendo que
 * aquela pessoa é cliente dele — então o lead correspondente vai para
 * "Cliente". Contato sem lead aberto (cadastro feito direto na tela de
 * Processos, sem conversa) não tem o que mover.
 */
export async function marcarContatoComoCliente(
  db: pg.PoolClient,
  organizationId: string,
  contactId: string,
) {
  const lead = await db.query<{ id: string }>(
    `SELECT id FROM "Lead"
     WHERE "organizationId"=$1 AND "contactId"=$2
       AND status IN ('NEW','QUALIFYING','QUALIFIED','NURTURING')
     ORDER BY "createdAt" DESC LIMIT 1`,
    [organizationId, contactId],
  );
  if (!lead.rowCount) return false;
  return avancarFunil(db, organizationId, lead.rows[0]!.id, FUNIL_CLIENTE);
}
