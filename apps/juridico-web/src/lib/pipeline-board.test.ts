import { expect, test } from 'bun:test';

import {
  canMoveLeadToStage,
  defaultPipelineViewPreferences,
  isStageInScope,
  parsePipelineViewPreferences,
  type PipelineBoardStage,
} from './pipeline-board';

const stages: PipelineBoardStage[] = [
  { id: 'novo', name: 'Novo', position: 1, isFinal: false },
  { id: 'qualificacao', name: 'Em qualificação', position: 2, isFinal: false },
  { id: 'andamento', name: 'Em andamento', position: 3, isFinal: false },
  { id: 'concluido', name: 'Concluído', position: 4, isFinal: true },
  { id: 'perdido', name: 'Perdido', position: 5, isFinal: true },
];
const stage = (id: string) => stages.find((item) => item.id === id)!;

test('tipo de etapa separa abertas e encerradas por isFinal', () => {
  expect(
    stages.filter((item) => isStageInScope(item, 'open')).map((s) => s.id),
  ).toEqual(['novo', 'qualificacao', 'andamento']);
  expect(
    stages.filter((item) => isStageInScope(item, 'closed')).map((s) => s.id),
  ).toEqual(['concluido', 'perdido']);
  expect(stages.filter((item) => isStageInScope(item, 'all'))).toHaveLength(5);
});

test('arraste permite avançar uma etapa e voltar', () => {
  expect(canMoveLeadToStage(stages, 'novo', stage('qualificacao'))).toBe(true);
  expect(canMoveLeadToStage(stages, 'andamento', stage('novo'))).toBe(true);
  expect(canMoveLeadToStage(stages, 'andamento', stage('concluido'))).toBe(
    true,
  );
});

test('arraste bloqueia pular etapa, exceto para Perdido', () => {
  expect(canMoveLeadToStage(stages, 'novo', stage('andamento'))).toBe(false);
  expect(canMoveLeadToStage(stages, 'novo', stage('concluido'))).toBe(false);
  expect(canMoveLeadToStage(stages, 'novo', stage('perdido'))).toBe(true);
});

test('arraste ignora a própria etapa e etapa de origem desconhecida', () => {
  expect(canMoveLeadToStage(stages, 'novo', stage('novo'))).toBe(false);
  expect(canMoveLeadToStage(stages, 'inexistente', stage('novo'))).toBe(false);
});

test('preferências salvas inválidas voltam ao padrão', () => {
  expect(parsePipelineViewPreferences(null)).toEqual(
    defaultPipelineViewPreferences,
  );
  expect(parsePipelineViewPreferences('{quebrado')).toEqual(
    defaultPipelineViewPreferences,
  );
  expect(
    parsePipelineViewPreferences(
      JSON.stringify({ scope: 'outro', hiddenStageIds: ['a', 1] }),
    ),
  ).toEqual({ ...defaultPipelineViewPreferences, hiddenStageIds: ['a'] });
  expect(
    parsePipelineViewPreferences(JSON.stringify({ scope: 'closed' })).scope,
  ).toBe('closed');
});
