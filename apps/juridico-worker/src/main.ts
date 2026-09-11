import { EprocCollector } from '@pacec/eproc-collector';
import type { JudicialCollector } from '@pacec/judicial';
import {
  configureJudicialDatabase,
  JudicialMessagingStore,
  JudicialStore,
} from '@pacec/judicial-store';
import {
  JudicialDeliveryProcessor,
  loadJudicialWhatsApp,
} from '@pacec/judicial-whatsapp';
import { TjmgCollector } from '@pacec/tjmg-collector';

import { AutoJudicialCollector } from './auto-collector.js';
import { type CollectorResolver, JudicialQueryProcessor } from './processor.js';

if (process.env.NODE_ENV === 'production')
  throw new Error('JURIDICO_PILOT_ONLY');
if (process.env.JURIDICO_ENABLE_TJMG !== 'true')
  throw new Error(
    'Defina JURIDICO_ENABLE_TJMG=true para executar consultas reais.',
  );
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
const whatsapp = loadJudicialWhatsApp();
const delivery = whatsapp
  ? new JudicialDeliveryProcessor(new JudicialMessagingStore(store), whatsapp)
  : null;
const deliveryTick = () =>
  void delivery
    ?.tick()
    .catch(() => console.error('JUDICIAL_DELIVERY_TICK_FAILED'));
const deliveryInterval = setInterval(deliveryTick, 2000);
deliveryTick();
const tick = () =>
  void processor
    .tick()
    .catch(() => console.error('JUDICIAL_WORKER_TICK_FAILED'));
const interval = setInterval(tick, 2000);
tick();
async function shutdown() {
  clearInterval(interval);
  clearInterval(deliveryInterval);
  await delivery?.stop();
  await processor.stop();
  await store.close();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
