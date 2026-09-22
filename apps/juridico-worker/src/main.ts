import { DjenClient } from '@pacec/djen-collector';
import { EprocCollector } from '@pacec/eproc-collector';
import type { JudicialCollector } from '@pacec/judicial';
import {
  configureJudicialDatabase,
  JudicialMessagingStore,
  JudicialStore,
} from '@pacec/judicial-store';
import { JudicialDjenStore } from '@pacec/judicial-store/djen';
import {
  JudicialDeliveryProcessor,
  loadJudicialWhatsAppEnvironment,
  resolveJudicialWhatsApp,
} from '@pacec/judicial-whatsapp';
import { TjmgCollector } from '@pacec/tjmg-collector';

import { AutoJudicialCollector } from './auto-collector.js';
import {
  DjenSweepProcessor,
  loadDjenWorkerEnvironment,
} from './djen-processor.js';
import { type CollectorResolver, JudicialQueryProcessor } from './processor.js';

if (process.env.NODE_ENV === 'production')
  throw new Error('JURIDICO_PILOT_ONLY');
if (process.env.JURIDICO_ENABLE_TJMG !== 'true')
  throw new Error(
    'Defina JURIDICO_ENABLE_TJMG=true para executar consultas reais.',
  );
// Validado antes de abrir conexões: intervalo inválido derruba a subida.
const djenEnvironment = loadDjenWorkerEnvironment(process.env);
const store = new JudicialStore(configureJudicialDatabase());

const pje = new TjmgCollector();
// Captcha do eproc (resolvido via PaddleOCR) só é acionado de verdade com
// o flag explícito — evita interagir com o eproc só por o worker ter
// subido.
const eprocEnabled = process.env.JURIDICO_ENABLE_EPROC === 'true';
// Mesma leitura de JURIDICO_HEADLESS que o TjmgCollector já faz sozinho —
// sem isso o EprocCollector cai no default da própria classe (sempre
// headless), ignorando o flag mesmo com JURIDICO_HEADLESS=false.
const eproc = eprocEnabled
  ? new EprocCollector({
      headless: process.env.JURIDICO_HEADLESS === 'false' ? false : true,
    })
  : null;
const auto = eproc ? new AutoJudicialCollector(pje, eproc) : null;
const resolveCollector: CollectorResolver = (tribunal): JudicialCollector => {
  if (tribunal === 'TJMG_1G') return pje;
  if (tribunal === 'TJMG_1G_EPROC') {
    if (!eproc)
      throw new Error(
        'Defina JURIDICO_ENABLE_EPROC=true para consultar processos no eproc.',
      );
    return eproc;
  }
  // 'TJMG_AUTO'
  if (!auto)
    throw new Error(
      'Defina JURIDICO_ENABLE_EPROC=true para permitir detecção automática (PJe + eproc).',
    );
  return auto;
};
const processor = new JudicialQueryProcessor(store, resolveCollector);
const whatsappEnvironment = loadJudicialWhatsAppEnvironment();
const messaging = new JudicialMessagingStore(store);
let deliveryRun: Promise<void> | undefined;
const deliveryTick = () => {
  if (!whatsappEnvironment || deliveryRun) return;
  deliveryRun = (async () => {
    const instances = await store.listActiveWhatsAppInstances();
    for (const instance of instances) {
      try {
        const config = resolveJudicialWhatsApp(whatsappEnvironment, instance);
        await new JudicialDeliveryProcessor(messaging, config).tick();
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        console.error(
          JSON.stringify({
            event: 'JUDICIAL_DELIVERY_INSTANCE_FAILED',
            instance: instance.externalInstanceId,
            code:
              typeof code === 'string'
                ? code
                : error instanceof Error
                  ? error.message
                  : 'UNKNOWN_ERROR',
          }),
        );
      }
    }
  })().finally(() => {
    deliveryRun = undefined;
  });
};
const deliveryInterval = setInterval(deliveryTick, 2000);
deliveryTick();
// Sem o código do erro, este log só informa que algo falhou — e falha a cada
// 2 segundos, enchendo a saída sem dar uma causa para investigar
// (guardrails 6). Mesmo formato dos ticks de entrega e do DJEN abaixo.
const tick = () =>
  void processor.tick().catch((error: unknown) =>
    console.error(
      JSON.stringify({
        event: 'JUDICIAL_WORKER_TICK_FAILED',
        code: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
        stack: error instanceof Error ? error.stack : undefined,
      }),
    ),
  );
const interval = setInterval(tick, 2000);
tick();
// Intimações do DJEN por OAB (comunica.pje.jus.br): só com o flag explícito,
// para não consultar a API do CNJ só por o worker ter subido.
const djenProcessor = djenEnvironment.enabled
  ? new DjenSweepProcessor(new JudicialDjenStore(store), new DjenClient(), {
      intervalMinutes: djenEnvironment.intervalMinutes,
    })
  : null;
const djenTick = () =>
  void djenProcessor?.tick().catch((error: unknown) =>
    console.error(
      JSON.stringify({
        event: 'JUDICIAL_DJEN_TICK_FAILED',
        code: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
      }),
    ),
  );
const djenInterval = djenProcessor ? setInterval(djenTick, 5000) : undefined;
djenTick();
async function shutdown() {
  clearInterval(interval);
  clearInterval(deliveryInterval);
  clearInterval(djenInterval);
  await deliveryRun;
  await processor.stop();
  await djenProcessor?.stop();
  await store.close();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
