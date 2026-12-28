import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canDecryptSecret, getEncryptionKeyStatus } from '../src/server/crypto.ts';
import type { DatabaseState } from '../src/server/store.ts';

const STATE_PATH = path.resolve(process.cwd(), '.apigrade-data', 'state.json');

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function validateScryptFormat(hash: string): {
  valid: boolean;
  saltUtf8Bytes: number;
  derivedKeyBytes: number;
} {
  const parts = hash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return { valid: false, saltUtf8Bytes: 0, derivedKeyBytes: 0 };
  }
  const [, salt, derivedHex] = parts;
  const saltBytes = Buffer.byteLength(salt, 'utf8');
  const keyBytes = /^[0-9a-f]+$/i.test(derivedHex) ? derivedHex.length / 2 : 0;
  return {
    valid: saltBytes === 32 && keyBytes === 64,
    saltUtf8Bytes: saltBytes,
    derivedKeyBytes: keyBytes,
  };
}

function main(): void {
  if (!fs.existsSync(STATE_PATH)) {
    console.error('Ficheiro .apigrade-data/state.json não encontrado.');
    process.exit(1);
  }

  const stateSha256 = sha256File(STATE_PATH);
  const raw = fs.readFileSync(STATE_PATH, 'utf8');
  const state = JSON.parse(raw) as DatabaseState;
  const keyStatus = getEncryptionKeyStatus();

  const scryptSummary = (state.users ?? []).map((u) => {
    const check = validateScryptFormat(u.passwordHash ?? '');
    return {
      userId: u.id,
      role: u.role,
      status: u.status,
      hasFirebaseUid: Boolean(u.firebaseUid),
      scryptCompatibleWithFirebaseStandardScrypt: check.valid,
      saltUtf8Bytes: check.saltUtf8Bytes,
      derivedKeyBytes: check.derivedKeyBytes,
    };
  });

  const primarySecretsAudit = (state.primaryApis ?? []).map((p) => {
    const secondaries = (state.secondaryApis ?? []).filter((s) => s.primaryApiId === p.id);
    return {
      primaryApiId: p.id,
      name: p.name,
      secondaryCount: secondaries.length,
      withinMax10Limit: secondaries.length <= 10,
      secondarySlugs: secondaries.map((s) => s.slug),
      hasPrimarySecret: Boolean(p.secretEncrypted),
      primarySecretDecryptable: p.secretEncrypted ? canDecryptSecret(p.secretEncrypted) : true,
      hasWebhookSigningSecret: Boolean(p.webhookSigningSecretEncrypted),
      webhookSigningSecretDecryptable: p.webhookSigningSecretEncrypted
        ? canDecryptSecret(p.webhookSigningSecretEncrypted)
        : true,
    };
  });

  const webhookSecretsAudit = (state.webhooks ?? []).map((w) => ({
    webhookId: w.id,
    name: w.name,
    direction: w.direction,
    hasSigningSecret: Boolean(w.signingSecretEncrypted),
    signingSecretDecryptable: w.signingSecretEncrypted ? canDecryptSecret(w.signingSecretEncrypted) : true,
  }));

  const twoFactorAudit = (state.users ?? [])
    .filter((u) => u.twoFactorSecretEncrypted)
    .map((u) => ({
      userId: u.id,
      twoFactorEnabled: u.twoFactorEnabled,
      twoFactorSecretDecryptable: canDecryptSecret(u.twoFactorSecretEncrypted ?? ''),
    }));

  const report = {
    auditedAt: new Date().toISOString(),
    stateFileBytes: Buffer.byteLength(raw, 'utf8'),
    stateFileSha256: stateSha256,
    encryptionKeyStatus: keyStatus,
    entityCounts: {
      users: state.users?.length ?? 0,
      sessions: state.sessions?.length ?? 0,
      verificationTokens: state.verificationTokens?.length ?? 0,
      passwordResetTokens: state.passwordResetTokens?.length ?? 0,
      loginAttempts: state.loginAttempts?.length ?? 0,
      plans: state.plans?.length ?? 0,
      promoCodes: state.promoCodes?.length ?? 0,
      invoices: state.invoices?.length ?? 0,
      primaryApis: state.primaryApis?.length ?? 0,
      secondaryApis: state.secondaryApis?.length ?? 0,
      webhooks: state.webhooks?.length ?? 0,
      eventDefinitions: state.eventDefinitions?.length ?? 0,
      deliveryLogs: state.deliveryLogs?.length ?? 0,
      requestLogs: state.requestLogs?.length ?? 0,
      auditLogs: state.auditLogs?.length ?? 0,
      supportTickets: state.supportTickets?.length ?? 0,
      idempotencyKeys: Object.keys(state.idempotencyKeys ?? {}).length,
      settingsFields: Object.keys(state.settings ?? {}).length,
    },
    scryptCompatibility: {
      firebaseAlgorithm: 'STANDARD_SCRYPT',
      parameters: { memoryCpuCost: 16384, blockSize: 8, parallelization: 1, derivedKeyLength: 64, saltEncoding: 'utf8' },
      users: scryptSummary,
    },
    primaryApis: primarySecretsAudit,
    webhooks: webhookSecretsAudit,
    twoFactorSecrets: twoFactorAudit,
  };

  console.log(JSON.stringify(report, null, 2));
}

main();
