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

import { JudicialQueryProcessor } from './processor.js';

if (process.env.NODE_ENV === 'production')
  throw new Error('JURIDICO_PILOT_ONLY');
if (process.env.JURIDICO_ENABLE_TJMG !== 'true')
  throw new Error(
    'Defina JURIDICO_ENABLE_TJMG=true para executar consultas reais.',
  );
const store = new JudicialStore(configureJudicialDatabase());
const processor = new JudicialQueryProcessor(store, new TjmgCollector());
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
