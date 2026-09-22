/**
 * Banco de testes do Jurídico: `pacec_juridico_test`, dentro do container
 * descartável pacec-postgres-test (tmpfs, porta 5433). É preparado por
 * `bun run juridico:db:test:deploy`, que cria o banco e aplica as migrations.
 *
 * Nunca o `TEST_DATABASE_URL` do `.env`: esse é o `pacec_test`, com o schema do
 * Contábil (guardrails 3.1).
 */
export function testDatabaseUrl(): string {
  return (
    process.env.JURIDICO_TEST_DATABASE_URL ??
    'postgresql://pacec:pacec@localhost:5433/pacec_juridico_test'
  );
}
