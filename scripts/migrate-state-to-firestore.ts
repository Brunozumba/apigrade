import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FirestoreStateSync, getFirebaseAdminContext } from '../src/server/firestoreAdapter.ts';
import type { DatabaseState } from '../src/server/store.ts';

function parseArg(prefix: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

async function main() {
  const applyMode = process.argv.includes('--apply');
  const sourceArg = parseArg('--source=') || '.apigrade-data/state.json';
  const sourcePath = path.resolve(process.cwd(), sourceArg);

  if (!fs.existsSync(sourcePath)) {
    console.error(`Ficheiro de origem não encontrado: ${sourcePath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(sourcePath, 'utf8');
  const sha256 = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  const parsed = JSON.parse(raw) as DatabaseState;
  parsed.retryJobs = Array.isArray(parsed.retryJobs) ? parsed.retryJobs : [];

  const counts = {
    users: parsed.users?.length ?? 0,
    primaryApis: parsed.primaryApis?.length ?? 0,
    secondaryApis: parsed.secondaryApis?.length ?? 0,
    webhooks: parsed.webhooks?.length ?? 0,
    eventDefinitions: parsed.eventDefinitions?.length ?? 0,
    deliveryLogs: parsed.deliveryLogs?.length ?? 0,
    requestLogs: parsed.requestLogs?.length ?? 0,
    auditLogs: parsed.auditLogs?.length ?? 0,
    plans: parsed.plans?.length ?? 0,
    retryJobs: parsed.retryJobs?.length ?? 0,
    idempotencyKeys: Object.keys(parsed.idempotencyKeys ?? {}).length,
  };

  console.log('=== ApiGrade Migration Tool (state.json -> Cloud Firestore) ===');
  console.log(`Origem: ${sourcePath}`);
  console.log(`SHA-256 origem: ${sha256}`);
  console.log(`Modo: ${applyMode ? 'APPLY (escrita real no Firestore)' : 'DRY-RUN (apenas simulação, sem escritas)'}`);
  console.log('Contagens a migrar:', JSON.stringify(counts, null, 2));

  const ctx = getFirebaseAdminContext();
  if (!ctx) {
    console.error(
      'Credenciais Firebase Admin não encontradas. Configure FIREBASE_SERVICE_ACCOUNT_BASE64 ou FIREBASE_SERVICE_ACCOUNT_JSON.'
    );
    process.exit(1);
  }

  console.log(`Destino Firestore: project=${ctx.projectId}, database=${ctx.databaseId}`);

  if (!applyMode) {
    console.log('Dry-run concluído com sucesso. Execute com --apply para gravar no Firestore.');
    return;
  }

  const sync = new FirestoreStateSync(ctx);
  const result = await sync.commitDiff(parsed);
  console.log(`Migração concluída: ${result.writes} documento(s) gravado(s), ${result.deletes} eliminado(s).`);

  // Post-migration verification read-back
  const verified = await sync.loadState(parsed);
  const remoteCounts = {
    users: verified.state.users.length,
    primaryApis: verified.state.primaryApis.length,
    secondaryApis: verified.state.secondaryApis.length,
    webhooks: verified.state.webhooks.length,
    eventDefinitions: verified.state.eventDefinitions.length,
    deliveryLogs: verified.state.deliveryLogs.length,
    requestLogs: verified.state.requestLogs.length,
    auditLogs: verified.state.auditLogs.length,
    plans: verified.state.plans.length,
    retryJobs: verified.state.retryJobs.length,
    idempotencyKeys: Object.keys(verified.state.idempotencyKeys).length,
  };
  console.log('Verificação pós-migração (Firestore):', JSON.stringify(remoteCounts, null, 2));
  console.log('Ficheiro local original preservado sem alterações.');
}

main().catch((err) => {
  console.error('Erro na migração:', err instanceof Error ? err.message : err);
  process.exit(1);
});
