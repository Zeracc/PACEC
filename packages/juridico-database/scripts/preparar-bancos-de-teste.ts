import pg from 'pg';

// O container pacec-postgres-test roda em tmpfs: a cada reinício ele volta só
// com o pacec_test do Contábil. Este script cria os bancos do Jurídico que os
// testes e o `migrate diff` usam, se ainda não existirem.
const servidor =
  process.env.JURIDICO_TEST_SERVER_URL ??
  'postgresql://pacec:pacec@localhost:5433/postgres';
const bancos = ['pacec_juridico_test', 'pacec_juridico_shadow'];

// Só um banco descartável: nunca rodar isto contra outro servidor.
const { hostname, port } = new URL(servidor);
if (!['localhost', '127.0.0.1'].includes(hostname) || port !== '5433')
  throw new Error(
    `Recusado: ${hostname}:${port} não é o container de testes (localhost:5433).`,
  );

const client = new pg.Client({ connectionString: servidor });
await client.connect();
try {
  for (const nome of bancos) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [nome],
    );
    if (rowCount) continue;
    await client.query(`CREATE DATABASE ${nome}`);
    console.log(`criado: ${nome}`);
  }
} finally {
  await client.end();
}
