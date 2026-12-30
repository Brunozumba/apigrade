import 'dotenv/config';
import { neon } from '@neondatabase/serverless';
import { loadConfig } from '../src/server/config.ts';
import { checkDatabaseHealth, verifyPostgresSchema } from '../src/db/index.ts';

async function main() {
  const cfg = loadConfig();
  const hasDatabaseUrl =
    cfg.databaseUrl.startsWith('postgres://') || cfg.databaseUrl.startsWith('postgresql://');
  const hasDirectUrl =
    cfg.directUrl.startsWith('postgres://') || cfg.directUrl.startsWith('postgresql://');

  if (!hasDatabaseUrl) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          reason: 'DATABASE_URL_NOT_CONFIGURED',
          message:
            'Configure DATABASE_URL (pooled) and DIRECT_URL / DATABASE_URL_UNPOOLED (direct) before verifying Neon PostgreSQL.',
          hasDatabaseUrl: false,
          hasDirectUrl,
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  // 1. Verify pooled runtime connection
  const pooledHealth = await checkDatabaseHealth();
  if (!pooledHealth.reachable) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          reason: 'POOLED_CONNECTION_FAILED',
          pooledHealth,
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  // 2. Verify direct / unpooled migration connection when provided
  let directOk = false;
  let directLatencyMs = 0;
  if (hasDirectUrl) {
    const started = Date.now();
    try {
      const sql = neon(cfg.directUrl);
      await sql`SELECT 1 AS ok`;
      directOk = true;
      directLatencyMs = Date.now() - started;
    } catch (err) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            reason: 'DIRECT_CONNECTION_FAILED',
            error: err instanceof Error ? err.message : String(err),
          },
          null,
          2
        )
      );
      process.exit(1);
    }
  }

  // 3. Verify all required normalized PostgreSQL tables exist
  const schemaCheck = await verifyPostgresSchema();

  const report = {
    ok: pooledHealth.reachable && (!hasDirectUrl || directOk) && schemaCheck.ok,
    provider: pooledHealth.provider,
    pooled: {
      reachable: pooledHealth.reachable,
      latencyMs: pooledHealth.latencyMs,
      snapshotVersion: pooledHealth.version ?? 0,
    },
    direct: hasDirectUrl
      ? { configured: true, reachable: directOk, latencyMs: directLatencyMs }
      : { configured: false, reachable: null, latencyMs: null },
    schema: {
      ok: schemaCheck.ok,
      presentCount: schemaCheck.presentTables.length,
      missingTables: schemaCheck.missingTables,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Neon verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
