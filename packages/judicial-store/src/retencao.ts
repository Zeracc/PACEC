/**
 * Expurgo da retenção de dados do PACEC Jurídico.
 *
 * Prazos definidos pelo responsável e registrados em docs/juridico-runtime.md:
 *
 * | Categoria                        | Prazo                            |
 * | -------------------------------- | -------------------------------- |
 * | Log de acesso (IP)               | 6 meses, do próprio registro     |
 * | Processos dos clientes (terceiros) | 30 dias após o cancelamento    |
 * | Cadastro principal (OAB/CPF/tel) | 5 anos após o cancelamento       |
 *
 * **Simula por padrão.** Sem `--executar` nada é alterado: o script conta o
 * que sairia e imprime por escritório. Apagar dado de cliente é a ação mais
 * destrutiva deste repositório e não pode acontecer por engano.
 *
 * Uso:
 *   bun run juridico:retencao              # simulação
 *   bun run juridico:retencao --executar   # aplica, depois de backup
 */
import {
  configureJudicialDatabase,
  describeDatabaseTarget,
  JudicialStore,
} from './index.js';

/** Log de acesso: o IP é o dado pessoal; a linha de auditoria permanece. */
const MESES_LOG_ACESSO = 6;
/** Processos de terceiros: o escritório é custodiante, não dono. */
const DIAS_PROCESSOS_APOS_CANCELAMENTO = 30;
/** Cadastro principal: sustenta auditoria e obrigações do contrato. */
const ANOS_CADASTRO_APOS_CANCELAMENTO = 5;

/**
 * Ordem de remoção do schema `judicial`, dos filhos para os pais. `audit` e
 * `lawyer_oabs` ficam de fora: o primeiro é a trilha de auditoria, que o
 * responsável determinou preservar; o segundo é cadastro do próprio
 * escritório, e sai só no prazo de 5 anos.
 */
const TABELAS_PROCESSOS = [
  'deliveries',
  'case_alerts',
  'snapshots',
  'queries',
  'grants',
  'djen_communications',
  'djen_sweeps',
  'inbound',
  'cases',
] as const;

type Escritorio = {
  id: string;
  name: string;
  canceledAt: Date;
  diasDesdeCancelamento: number;
};

const executar = process.argv.includes('--executar');
const url = configureJudicialDatabase();
const store = new JudicialStore(url);

console.log(
  `Retenção jurídica em ${describeDatabaseTarget(url)} — ${
    executar ? 'EXECUTANDO' : 'simulação (use --executar para aplicar)'
  }`,
);

let saiuComErro = false;
try {
  const db = await store.pool.connect();
  try {
    // ---------------------------------------------------------------------
    // 1. Log de acesso: anonimiza o IP e preserva a linha.
    // ---------------------------------------------------------------------
    const alvoAcesso = await db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "AuditLog"
       WHERE "ipAddress" IS NOT NULL
         AND "createdAt" < now() - ($1 || ' months')::interval`,
      [String(MESES_LOG_ACESSO)],
    );
    const totalAcesso = Number(alvoAcesso.rows[0]?.total ?? '0');
    console.log(
      `\n[1/3] Log de acesso com mais de ${MESES_LOG_ACESSO} meses: ${totalAcesso} registro(s) com IP.`,
    );
    if (totalAcesso > 0) {
      console.log(
        '      O IP é apagado; ação, autor e data permanecem para auditoria.',
      );
      if (executar) {
        const feito = await db.query(
          `UPDATE "AuditLog" SET "ipAddress"=NULL
           WHERE "ipAddress" IS NOT NULL
             AND "createdAt" < now() - ($1 || ' months')::interval`,
          [String(MESES_LOG_ACESSO)],
        );
        console.log(`      IP removido de ${feito.rowCount} registro(s).`);
      }
    }

    // ---------------------------------------------------------------------
    // 2 e 3. Escritórios cancelados.
    // ---------------------------------------------------------------------
    const cancelados = await db.query<Escritorio>(
      `SELECT id, name, "canceledAt",
              floor(extract(epoch FROM now() - "canceledAt") / 86400)::int
                AS "diasDesdeCancelamento"
       FROM "Organization"
       WHERE "canceledAt" IS NOT NULL
       ORDER BY "canceledAt"`,
    );

    if (!cancelados.rowCount) {
      console.log(
        '\n[2/3] e [3/3] Nenhum escritório cancelado. Nada a expurgar.',
      );
    }

    for (const escritorio of cancelados.rows) {
      const dias = escritorio.diasDesdeCancelamento;
      console.log(
        `\nEscritório "${escritorio.name}" — cancelado há ${dias} dia(s).`,
      );

      // --- 2. Processos de terceiros, a partir de 30 dias. ---
      if (dias >= DIAS_PROCESSOS_APOS_CANCELAMENTO) {
        const contagens: string[] = [];
        for (const tabela of TABELAS_PROCESSOS) {
          const linha = await db.query<{ total: string }>(
            `SELECT count(*)::text AS total FROM judicial.${tabela}
             WHERE organization_id=$1`,
            [escritorio.id],
          );
          const total = Number(linha.rows[0]?.total ?? '0');
          if (total > 0) contagens.push(`${tabela}=${total}`);
        }
        if (contagens.length === 0) {
          console.log('  [2/3] Processos de terceiros: já expurgados.');
        } else {
          console.log(
            `  [2/3] Processos de terceiros: ${contagens.join(', ')}`,
          );
          if (executar) {
            await db.query('BEGIN');
            try {
              // A trilha registra o expurgo antes de ele acontecer, porque
              // judicial.audit é justamente o que sobrevive a esta fase.
              await db.query(
                `INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id)
                 VALUES(gen_random_uuid(),$1,NULL,'RETENTION_PURGED_CASE_DATA',$1)`,
                [escritorio.id],
              );
              for (const tabela of TABELAS_PROCESSOS)
                await db.query(
                  `DELETE FROM judicial.${tabela} WHERE organization_id=$1`,
                  [escritorio.id],
                );
              await db.query('COMMIT');
              console.log('        Expurgado.');
            } catch (error) {
              await db.query('ROLLBACK');
              throw error;
            }
          }
        }
      } else {
        const faltam = DIAS_PROCESSOS_APOS_CANCELAMENTO - dias;
        console.log(`  [2/3] Processos de terceiros: faltam ${faltam} dia(s).`);
      }

      // --- 3. Cadastro principal, a partir de 5 anos. ---
      const diasCadastro = ANOS_CADASTRO_APOS_CANCELAMENTO * 365;
      if (dias >= diasCadastro) {
        console.log(
          '  [3/3] Cadastro principal vencido: o escritório inteiro sai, ' +
            'incluindo usuários, contatos, OABs e a própria auditoria.',
        );
        if (executar) {
          // O ON DELETE CASCADE de Organization leva o resto junto; o schema
          // judicial já ficou vazio na fase anterior.
          await db.query('DELETE FROM "Organization" WHERE id=$1', [
            escritorio.id,
          ]);
          console.log('        Removido.');
        }
      } else {
        const faltam = diasCadastro - dias;
        console.log(`  [3/3] Cadastro principal: faltam ${faltam} dia(s).`);
      }
    }

    if (!executar) {
      console.log(
        '\nNada foi alterado. Faça backup verificado ' +
          '(scripts/backup-juridico-postgres.ps1) e repita com --executar.',
      );
    } else {
      console.log(
        '\nExpurgo concluído. Os dumps em backups/ guardam os mesmos dados: ' +
          'remova os vencidos também, senão o backup mantém vivo o que saiu do banco.',
      );
    }
  } finally {
    db.release();
  }
} catch (error) {
  saiuComErro = true;
  console.error(
    JSON.stringify({
      event: 'juridico.retencao.failed',
      code: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
} finally {
  await store.close();
}
if (saiuComErro) process.exit(1);
