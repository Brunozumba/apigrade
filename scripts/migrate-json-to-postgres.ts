import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canDecryptSecret } from '../src/server/crypto.ts';
import {
  getDb,
  isDatabaseConfigured,
  saveNeonStateSnapshotWithVersion,
  loadNeonStateSnapshot,
  syncCoreEntitiesToPostgres,
  verifyPostgresSchema,
} from '../src/db/index.ts';
import * as schema from '../src/db/schema.ts';
import type { DatabaseState } from '../src/server/store.ts';

function parseArgs() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const inputIdx = args.indexOf('--input');
  const inputPath =
    inputIdx >= 0 && args[inputIdx + 1]
      ? path.resolve(args[inputIdx + 1])
      : path.resolve(process.cwd(), '.apigrade-data', 'state.json');
  return { apply, inputPath };
}

function sha256(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

async function main() {
  const { apply, inputPath } = parseArgs();

  if (!fs.existsSync(inputPath)) {
    console.error(`Source JSON file not found: ${inputPath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(inputPath, 'utf8');
  const sourceHash = sha256(raw);
  const state = JSON.parse(raw) as Partial<DatabaseState>;

  const report: Record<string, unknown> = {
    mode: apply ? 'apply' : 'dry-run',
    sourceFile: inputPath,
    sourceBytes: Buffer.byteLength(raw, 'utf8'),
    sourceSha256: sourceHash,
    counts: {
      plans: state.plans?.length ?? 0,
      users: state.users?.length ?? 0,
      primaryApis: state.primaryApis?.length ?? 0,
      secondaryApis: state.secondaryApis?.length ?? 0,
      webhooks: state.webhooks?.length ?? 0,
      deliveryLogs: state.deliveryLogs?.length ?? 0,
      auditLogs: state.auditLogs?.length ?? 0,
    },
    undecryptableSecrets: {
      primaryApis: (state.primaryApis ?? []).filter(
        (p) => p.secretEncrypted && !canDecryptSecret(p.secretEncrypted)
      ).length,
      webhooks: (state.webhooks ?? []).filter(
        (w) => w.signingSecretEncrypted && !canDecryptSecret(w.signingSecretEncrypted)
      ).length,
    },
  };

  if (!apply) {
    console.log(JSON.stringify({ ...report, status: 'DRY_RUN_COMPLETE_NO_WRITES' }, null, 2));
    return;
  }

  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL must be configured (postgres:// or postgresql://) before running --apply.');
    process.exit(1);
  }

  // Mandatory backup before migrating
  const backupDir = path.resolve(process.cwd(), '.apigrade-data', 'backups');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `state-backup-${stamp}.json`);
  fs.writeFileSync(backupPath, raw, { mode: 0o600 });

  const db = getDb();
  if (!db) {
    throw new Error('Failed to initialize PostgreSQL client.');
  }

  // 0. Confirm all required PostgreSQL tables exist before writing any data
  const schemaCheck = await verifyPostgresSchema();
  if (!schemaCheck.ok) {
    throw new Error(
      `Missing PostgreSQL tables: ${schemaCheck.missingTables.join(', ')}. Run migrations (drizzle/0000_initial.sql or npm run db:push) first.`
    );
  }

  // 1. Sync normalized relational tables idempotently (ON CONFLICT DO UPDATE)
  const synced = await syncCoreEntitiesToPostgres({
    plans: state.plans,
    users: state.users,
    sessions: state.sessions,
    primaryApis: state.primaryApis,
    secondaryApis: state.secondaryApis,
    webhooks: state.webhooks,
    settings: state.settings as unknown as Record<string, unknown> | undefined,
  });

  // 2. Store optimistic-locked snapshot if none exists yet or with explicit CAS version
  const existingSnap = await loadNeonStateSnapshot<unknown>();
  const snapResult = await saveNeonStateSnapshotWithVersion(state, existingSnap?.version ?? null);
  if (!snapResult.ok) {
    throw new Error(
      `Snapshot concurrency conflict detected (current version ${snapResult.currentVersion}). Re-run migration after confirming no active writes.`
    );
  }

  // 3. Verify row counts inside PostgreSQL
  const [pgUsers, pgPrimary, pgSecondary, pgWebhooks] = await Promise.all([
    db.select({ id: schema.apigradeUsers.id }).from(schema.apigradeUsers),
    db.select({ id: schema.primaryApis.id }).from(schema.primaryApis),
    db.select({ id: schema.secondaryApis.id }).from(schema.secondaryApis),
    db.select({ id: schema.webhooks.id }).from(schema.webhooks),
  ]);

  console.log(
    JSON.stringify(
      {
        ...report,
        status: 'MIGRATION_APPLIED_AND_VERIFIED',
        backupPath,
        snapshotVersion: snapResult.version,
        synced,
        postgresRowCountsAfterMigration: {
          apigradeUsers: pgUsers.length,
          primaryApis: pgPrimary.length,
          secondaryApis: pgSecondary.length,
          webhooks: pgWebhooks.length,
        },
        note: 'Original JSON source file was preserved untouched.',
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
