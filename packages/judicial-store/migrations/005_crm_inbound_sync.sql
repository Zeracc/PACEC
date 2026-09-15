-- Backfill contacts received before the judicial WhatsApp webhook started
-- feeding the shared CRM. New receipts are synchronized transactionally.
INSERT INTO "Pipeline"(id,"organizationId",name,"isDefault","createdAt","updatedAt")
SELECT gen_random_uuid(),i.organization_id,'Atendimento jurídico',true,now(),now()
FROM (SELECT DISTINCT organization_id FROM judicial.inbound) i
WHERE NOT EXISTS (
  SELECT 1 FROM "Pipeline" p
  WHERE p."organizationId"=i.organization_id AND p."isDefault"=true
)
ON CONFLICT("organizationId",name) DO UPDATE
SET "isDefault"=true,"updatedAt"=now();

INSERT INTO "PipelineStage"(id,"organizationId","pipelineId",name,position,"createdAt","updatedAt")
SELECT gen_random_uuid(),p."organizationId",p.id,'Novo contato',0,now(),now()
FROM "Pipeline" p
WHERE p."isDefault"=true
  AND EXISTS (SELECT 1 FROM judicial.inbound i WHERE i.organization_id=p."organizationId")
  AND NOT EXISTS (SELECT 1 FROM "PipelineStage" s WHERE s."pipelineId"=p.id)
ON CONFLICT("pipelineId",name) DO NOTHING;

INSERT INTO "Contact"(id,"organizationId",phone,"createdAt","updatedAt")
SELECT gen_random_uuid(),i.organization_id,i.phone,min(i.created_at),now()
FROM judicial.inbound i
GROUP BY i.organization_id,i.phone
ON CONFLICT("organizationId",phone) DO NOTHING;

INSERT INTO "Lead"(id,"organizationId","contactId","pipelineStageId",status,source,"createdAt","updatedAt")
SELECT gen_random_uuid(),c."organizationId",c.id,s.id,'NEW','WHATSAPP',c."createdAt",now()
FROM "Contact" c
JOIN LATERAL (
  SELECT ps.id FROM "PipelineStage" ps
  JOIN "Pipeline" p ON p.id=ps."pipelineId"
  WHERE ps."organizationId"=c."organizationId" AND p."isDefault"=true
  ORDER BY ps.position LIMIT 1
) s ON true
WHERE EXISTS (
  SELECT 1 FROM judicial.inbound i
  WHERE i.organization_id=c."organizationId" AND i.phone=c.phone
)
AND NOT EXISTS (
  SELECT 1 FROM "Lead" l
  WHERE l."organizationId"=c."organizationId" AND l."contactId"=c.id
    AND l.status IN ('NEW','QUALIFYING','QUALIFIED','NURTURING')
);

INSERT INTO "Conversation"(id,"organizationId","contactId","leadId",status,"automationState","unreadCount","lastMessageAt","createdAt","updatedAt")
SELECT gen_random_uuid(),l."organizationId",l."contactId",l.id,'OPEN','WAITING_HUMAN',1,
       max(i.created_at),min(i.created_at),now()
FROM "Lead" l
JOIN "Contact" c ON c.id=l."contactId"
JOIN judicial.inbound i ON i.organization_id=l."organizationId" AND i.phone=c.phone
WHERE NOT EXISTS (
  SELECT 1 FROM "Conversation" x
  WHERE x."organizationId"=l."organizationId" AND x."contactId"=l."contactId"
    AND x.status<>'CLOSED'
)
GROUP BY l."organizationId",l."contactId",l.id;
