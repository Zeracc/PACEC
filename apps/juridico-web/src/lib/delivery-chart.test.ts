import { expect, test } from 'bun:test';

import {
  enviosChartItems,
  type SituacaoDeEnvio,
  SITUACOES_DE_ENVIO,
} from './delivery-chart';

test('toda situação de envio aparece em exatamente um grupo do gráfico', () => {
  // Achado 7 da homologação: CANCELED existia na fila e em nenhuma barra, e
  // a soma das barras ficava menor que o total de envios sem explicação.
  const agrupadas = enviosChartItems.flatMap((item) => item.situacoes);
  for (const situacao of SITUACOES_DE_ENVIO)
    expect(
      agrupadas.filter((candidata) => candidata === situacao),
    ).toHaveLength(1);
  expect(agrupadas).toHaveLength(SITUACOES_DE_ENVIO.length);
});

test('as barras somam o total de envios do período', () => {
  const entregas: Record<string, number> = {
    DELIVERED: 36,
    UNKNOWN: 1,
    CANCELED: 1,
  };
  const somaDasBarras = enviosChartItems.reduce(
    (total, item) =>
      total +
      item.situacoes.reduce(
        (parcial, situacao: SituacaoDeEnvio) =>
          parcial + (entregas[situacao] ?? 0),
        0,
      ),
    0,
  );
  expect(somaDasBarras).toBe(38);
});
