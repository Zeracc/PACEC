import {
  configureJudicialDatabase,
  JudicialStore,
} from '@pacec/judicial-store';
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
const tick = () =>
  void processor
    .tick()
    .catch(() => console.error('JUDICIAL_WORKER_TICK_FAILED'));
const interval = setInterval(tick, 2000);
tick();
async function shutdown() {
  clearInterval(interval);
  await processor.stop();
  await store.close();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
