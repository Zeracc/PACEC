import {
  configureJudicialDatabase,
  describeDatabaseTarget,
} from './isolation.js';

// Runs before Prisma migrations so the target is validated and visible first.
const url = configureJudicialDatabase();
console.log(`Banco jurídico: ${describeDatabaseTarget(url)}`);
