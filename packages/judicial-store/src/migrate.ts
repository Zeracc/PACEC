import { readdir, readFile } from 'node:fs/promises';

import {
  configureJudicialDatabase,
  describeDatabaseTarget,
  JudicialStore,
} from './index.js';

const url = configureJudicialDatabase();
console.log(`Aplicando migrations jurídicas em ${describeDatabaseTarget(url)}`);
const store = new JudicialStore(url);
try {
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    for (const name of files)
      await db.query(await readFile(new URL(name, directory), 'utf8'));
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
} finally {
  await store.close();
}
