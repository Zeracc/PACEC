export type PipelineBoardStage = {
  id: string;
  name: string;
  position: number;
  isFinal: boolean;
};

// Tipo de etapa exibido no quadro. Deriva só de `isFinal` (etapa aberta ou
// de encerramento): não existe categoria de etapa no banco.
export type PipelineStageScope = 'open' | 'closed' | 'all';

export type PipelineViewPreferences = {
  scope: PipelineStageScope;
  hiddenStageIds: string[];
};

export const PIPELINE_VIEW_STORAGE_KEY = 'pacec-pipeline-view';

// Mesmo nome usado pela API para liberar o salto direto para "Perdido".
export const LOST_STAGE_NAME = 'Perdido';

export const defaultPipelineViewPreferences: PipelineViewPreferences = {
  scope: 'open',
  hiddenStageIds: [],
};

export function isStageInScope(
  stage: PipelineBoardStage,
  scope: PipelineStageScope,
) {
  if (scope === 'all') return true;
  return scope === 'closed' ? stage.isFinal : !stage.isFinal;
}

// Espelha a validação de LeadsService.move (packages/crm): o lead avança uma
// etapa por vez, pode voltar e pode ir direto para "Perdido". Serve só para
// orientar o arraste; a API continua sendo a fonte da regra.
export function canMoveLeadToStage(
  stages: PipelineBoardStage[],
  fromStageId: string,
  target: PipelineBoardStage,
) {
  const from = stages.find((stage) => stage.id === fromStageId);
  if (!from || from.id === target.id) return false;
  return (
    target.position <= from.position + 1 || target.name === LOST_STAGE_NAME
  );
}

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export function parsePipelineViewPreferences(
  raw: string | null,
): PipelineViewPreferences {
  if (!raw) return defaultPipelineViewPreferences;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object') {
      return defaultPipelineViewPreferences;
    }
    return {
      scope: ['open', 'closed', 'all'].includes(value.scope as string)
        ? (value.scope as PipelineStageScope)
        : defaultPipelineViewPreferences.scope,
      hiddenStageIds: stringList(value.hiddenStageIds),
    };
  } catch {
    return defaultPipelineViewPreferences;
  }
}
