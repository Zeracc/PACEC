import { readFile } from 'node:fs/promises';

import { configureJudicialDatabase, JudicialStore } from './index.js';

const store = new JudicialStore(configureJudicialDatabase());
try {
  const sql = await readFile(
    new URL('../migrations/001_initial.sql', import.meta.url),
    'utf8',
  );
  const db = await store.pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(sql);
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
