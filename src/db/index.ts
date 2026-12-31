import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { and, eq, lte, sql as drizzleSql } from 'drizzle-orm';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema.ts';

let cachedDb: NeonHttpDatabase<typeof schema> | null = null;
let cachedUrl: string | null = null;

export function isDatabaseConfigured(): boolean {
  const url = process.env['DATABASE_URL']?.trim() ?? '';
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
}

export function getDatabaseProviderLabel(): 'neon_postgres' | 'postgres' | 'local_json' {
  if (!isDatabaseConfigured()) return 'local_json';
  const url = (process.env['DATABASE_URL'] ?? '').toLowerCase();
  if (url.includes('neon.tech')) return 'neon_postgres';
  return 'postgres';
}

export function getDb(): NeonHttpDatabase<typeof schema> | null {
  if (!isDatabaseConfigured()) return null;
  const url = process.env['DATABASE_URL']!.trim();
  if (!cachedDb || cachedUrl !== url) {
    const sql = neon(url);
    cachedDb = drizzle(sql, { schema });
    cachedUrl = url;
  }
  return cachedDb;
}

export async function loadNeonStateSnapshot<T>(): Promise<{ payload: T; version: number } | null> {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(schema.stateSnapshots)
    .where(eq(schema.stateSnapshots.id, 'primary'))
    .limit(1);
  if (!rows.length) return null;
  return {
    payload: rows[0].payload as T,
    version: rows[0].version ?? 1,
  };
}

/**
 * Optimistic concurrency compare-and-swap save.
 * Prevents multiple instances/serverless invocations from silently overwriting each other.
 */
export async function saveNeonStateSnapshotWithVersion(
  payload: unknown,
  expectedVersion: number | null
): Promise<{ ok: true; version: number } | { ok: false; conflict: true; currentVersion: number }> {
  const db = getDb();
  if (!db) {
    throw new Error('PostgreSQL database is not configured.');
  }
  const serialized = JSON.stringify(payload);
  const sha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  const now = new Date();

  if (expectedVersion === null || expectedVersion <= 0) {
    const inserted = await db
      .insert(schema.stateSnapshots)
      .values({
        id: 'primary',
        payload,
        sha256,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ version: schema.stateSnapshots.version });

    if (inserted.length > 0) {
      return { ok: true, version: inserted[0].version };
    }
    const existing = await db
      .select({ version: schema.stateSnapshots.version })
      .from(schema.stateSnapshots)
      .where(eq(schema.stateSnapshots.id, 'primary'))
      .limit(1);
    return { ok: false, conflict: true, currentVersion: existing[0]?.version ?? 1 };
  }

  const nextVersion = expectedVersion + 1;
  const updated = await db
    .update(schema.stateSnapshots)
    .set({
      payload,
      sha256,
      version: nextVersion,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.stateSnapshots.id, 'primary'),
        eq(schema.stateSnapshots.version, expectedVersion)
      )
    )
    .returning({ version: schema.stateSnapshots.version });

  if (updated.length > 0) {
    return { ok: true, version: updated[0].version };
  }

  const existing = await db
    .select({ version: schema.stateSnapshots.version })
    .from(schema.stateSnapshots)
    .where(eq(schema.stateSnapshots.id, 'primary'))
    .limit(1);

  if (!existing.length) {
    await db
      .insert(schema.stateSnapshots)
      .values({
        id: 'primary',
        payload,
        sha256,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoNothing();
    return { ok: true, version: 1 };
  }

  return { ok: false, conflict: true, currentVersion: existing[0].version ?? 1 };
}

export async function saveNeonStateSnapshot(payload: unknown): Promise<void> {
  const existing = await loadNeonStateSnapshot<unknown>();
  const res = await saveNeonStateSnapshotWithVersion(payload, existing?.version ?? null);
  if (!res.ok) {
    throw new Error(
      `Snapshot concurrency conflict (expected ${existing?.version ?? 'none'}, current ${res.currentVersion}). Retry after reload.`
    );
  }
}

export interface CoreEntitySyncPayload {
  plans?: Array<{
    id: string;
    name: string;
    audience?: string;
    priceMonthlyEur: number;
    maxPrimaryApis: number;
    maxSecondaryPerPrimary: number;
    maxWebhooks: number;
    maxEventsPerMonth: number;
    maxRequestsPerMonth: number;
    trialDays: number;
    active: boolean;
  }>;
  users?: Array<{
    id: string;
    betterAuthUserId?: string | null;
    fullName: string;
    email: string;
    passwordHash: string;
    avatarUrl?: string | null;
    role: string;
    isStaff?: boolean;
    adminPermissions?: string[];
    status: string;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    twoFactorSecretEncrypted?: string | null;
    planId: string;
    quotas: object;
    preferences: object;
    failedLoginCount?: number;
    lockedUntil?: string | null;
    lastLoginAt?: string | null;
    lastActivityAt?: string | null;
    createdAt?: string;
  }>;
  sessions?: Array<{
    id: string;
    tokenHash: string;
    userId: string;
    scope: string;
    userAgent: string;
    ipAddress: string;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
    revokedAt: string | null;
  }>;
  primaryApis?: Array<{
    id: string;
    ownerId: string;
    name: string;
    description?: string;
    baseUrl: string;
    authType: string;
    authHeaderName?: string;
    secretEncrypted?: string;
    webhookSigningSecretEncrypted?: string;
    inboundWebhookToken?: string;
    isManaged?: boolean;
    managedSlug?: string | null;
    status: string;
    totalRequests?: number;
    totalLatencyMs?: number;
    createdAt?: string;
    updatedAt?: string;
  }>;
  secondaryApis?: Array<{
    id: string;
    ownerId: string;
    primaryApiId: string;
    name: string;
    slug: string;
    apiKeyHash: string;
    keyPrefix?: string;
    status: string;
    rateLimitPerMin: number;
    subscribedEvents?: string[];
    allowedMethods?: string[];
    totalRequests?: number;
    successCount?: number;
    failureCount?: number;
    lastUsedAt?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }>;
  webhooks?: Array<{
    id: string;
    ownerId: string;
    name: string;
    slug?: string;
    direction: string;
    targetUrl: string;
    ingestToken?: string;
    primaryApiId?: string | null;
    secondaryApiId?: string | null;
    subscribedEvents?: string[];
    authType: string;
    signingSecretEncrypted?: string;
    maxRetries?: number;
    retryBackoffMs?: number;
    status: string;
    deliveredCount?: number;
    failedCount?: number;
    lastTriggeredAt?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }>;
  settings?: Record<string, unknown>;
}

/**
 * Idempotently syncs critical business entities into normalized PostgreSQL relational tables.
 */
export async function syncCoreEntitiesToPostgres(state: CoreEntitySyncPayload): Promise<{
  syncedPlans: number;
  syncedUsers: number;
  syncedSessions: number;
  syncedPrimaryApis: number;
  syncedSecondaryApis: number;
  syncedWebhooks: number;
}> {
  const db = getDb();
  if (!db) {
    throw new Error('PostgreSQL database is not configured.');
  }
  const now = new Date();
  let syncedPlans = 0;
  let syncedUsers = 0;
  let syncedSessions = 0;
  let syncedPrimaryApis = 0;
  let syncedSecondaryApis = 0;
  let syncedWebhooks = 0;

  const runInChunks = async <T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> => {
    for (let i = 0; i < items.length; i += size) {
      const chunk = items.slice(i, i + size);
      await Promise.all(
        chunk.map(async (item) => {
          try {
            await fn(item);
          } catch (err) {
            const info = sanitizeDbError(err);
            // Ignore benign unique-slug/email drift on secondary mirror rows; state_snapshots remains authoritative.
            if (info.code === '23505' || info.code === '23503') {
              console.warn(
                '[ApiGrade Postgres] Aviso ao sincronizar registo relacional:',
                `${info.code}: ${info.summary}`
              );
              return;
            }
            throw err;
          }
        })
      );
    }
  };

  await runInChunks(state.plans ?? [], 8, async (p) => {
    await db
      .insert(schema.plans)
      .values({
        id: p.id,
        name: p.name,
        audience: p.audience ?? '',
        priceMonthlyEur: String(p.priceMonthlyEur ?? 0),
        maxPrimaryApis: p.maxPrimaryApis,
        maxSecondaryPerPrimary: p.maxSecondaryPerPrimary,
        maxWebhooks: p.maxWebhooks,
        maxEventsPerMonth: p.maxEventsPerMonth,
        maxRequestsPerMonth: p.maxRequestsPerMonth,
        trialDays: p.trialDays ?? 0,
        active: Boolean(p.active),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.plans.id,
        set: {
          name: p.name,
          audience: p.audience ?? '',
          priceMonthlyEur: String(p.priceMonthlyEur ?? 0),
          maxPrimaryApis: p.maxPrimaryApis,
          maxSecondaryPerPrimary: p.maxSecondaryPerPrimary,
          maxWebhooks: p.maxWebhooks,
          maxEventsPerMonth: p.maxEventsPerMonth,
          maxRequestsPerMonth: p.maxRequestsPerMonth,
          trialDays: p.trialDays ?? 0,
          active: Boolean(p.active),
          updatedAt: now,
        },
      });
    syncedPlans += 1;
  });

  const syncedUserIds = new Set<string>();
  await runInChunks(state.users ?? [], 8, async (u) => {
    await db
      .insert(schema.apigradeUsers)
      .values({
        id: u.id,
        betterAuthUserId: u.betterAuthUserId ?? null,
        fullName: u.fullName,
        email: u.email.toLowerCase(),
        passwordHash: u.passwordHash,
        avatarUrl: u.avatarUrl ?? null,
        role: u.role,
        isStaff: Boolean(u.isStaff),
        adminPermissions: u.adminPermissions ?? [],
        status: u.status,
        emailVerified: Boolean(u.emailVerified),
        twoFactorEnabled: Boolean(u.twoFactorEnabled),
        twoFactorSecretEncrypted: u.twoFactorSecretEncrypted ?? null,
        planId: u.planId,
        quotas: u.quotas ?? {},
        preferences: u.preferences ?? {},
        failedLoginCount: u.failedLoginCount ?? 0,
        lockedUntil: u.lockedUntil ? new Date(u.lockedUntil) : null,
        lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt) : null,
        lastActivityAt: u.lastActivityAt ? new Date(u.lastActivityAt) : null,
        createdAt: u.createdAt ? new Date(u.createdAt) : now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.apigradeUsers.id,
        set: {
          betterAuthUserId: u.betterAuthUserId ?? null,
          fullName: u.fullName,
          email: u.email.toLowerCase(),
          passwordHash: u.passwordHash,
          avatarUrl: u.avatarUrl ?? null,
          role: u.role,
          isStaff: Boolean(u.isStaff),
          adminPermissions: u.adminPermissions ?? [],
          status: u.status,
          emailVerified: Boolean(u.emailVerified),
          twoFactorEnabled: Boolean(u.twoFactorEnabled),
          twoFactorSecretEncrypted: u.twoFactorSecretEncrypted ?? null,
          planId: u.planId,
          quotas: u.quotas ?? {},
          preferences: u.preferences ?? {},
          failedLoginCount: u.failedLoginCount ?? 0,
          lockedUntil: u.lockedUntil ? new Date(u.lockedUntil) : null,
          lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt) : null,
          lastActivityAt: u.lastActivityAt ? new Date(u.lastActivityAt) : null,
          updatedAt: now,
        },
      });
    syncedUserIds.add(u.id);
    syncedUsers += 1;
  });

  const validSessions = (state.sessions ?? []).filter(
    (s) => syncedUserIds.size === 0 || syncedUserIds.has(s.userId)
  );
  await runInChunks(validSessions, 10, async (s) => {
    await db
      .insert(schema.apigradeSessions)
      .values({
        id: s.id,
        tokenHash: s.tokenHash,
        userId: s.userId,
        scope: s.scope,
        userAgent: s.userAgent ?? '',
        ipAddress: s.ipAddress ?? '',
        createdAt: s.createdAt ? new Date(s.createdAt) : now,
        lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : now,
        expiresAt: new Date(s.expiresAt),
        revokedAt: s.revokedAt ? new Date(s.revokedAt) : null,
      })
      .onConflictDoUpdate({
        target: schema.apigradeSessions.id,
        set: {
          lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : now,
          expiresAt: new Date(s.expiresAt),
          revokedAt: s.revokedAt ? new Date(s.revokedAt) : null,
        },
      });
    syncedSessions += 1;
  });

  await runInChunks(state.primaryApis ?? [], 8, async (api) => {
    await db
      .insert(schema.primaryApis)
      .values({
        id: api.id,
        ownerId: api.ownerId,
        name: api.name,
        description: api.description ?? '',
        baseUrl: api.baseUrl,
        authType: api.authType,
        authHeaderName: api.authHeaderName ?? 'X-API-Key',
        secretEncrypted: api.secretEncrypted ?? '',
        webhookSigningSecretEncrypted: api.webhookSigningSecretEncrypted ?? '',
        inboundWebhookToken: api.inboundWebhookToken ?? '',
        isManaged: Boolean(api.isManaged),
        managedSlug: api.managedSlug ?? null,
        status: api.status,
        totalRequests: api.totalRequests ?? 0,
        totalLatencyMs: api.totalLatencyMs ?? 0,
        createdAt: api.createdAt ? new Date(api.createdAt) : now,
        updatedAt: api.updatedAt ? new Date(api.updatedAt) : now,
      })
      .onConflictDoUpdate({
        target: schema.primaryApis.id,
        set: {
          name: api.name,
          description: api.description ?? '',
          baseUrl: api.baseUrl,
          authType: api.authType,
          authHeaderName: api.authHeaderName ?? 'X-API-Key',
          secretEncrypted: api.secretEncrypted ?? '',
          webhookSigningSecretEncrypted: api.webhookSigningSecretEncrypted ?? '',
          inboundWebhookToken: api.inboundWebhookToken ?? '',
          isManaged: Boolean(api.isManaged),
          managedSlug: api.managedSlug ?? null,
          status: api.status,
          totalRequests: api.totalRequests ?? 0,
          totalLatencyMs: api.totalLatencyMs ?? 0,
          updatedAt: now,
        },
      });
    syncedPrimaryApis += 1;
  });

  await runInChunks(state.secondaryApis ?? [], 8, async (sec) => {
    await db
      .insert(schema.secondaryApis)
      .values({
        id: sec.id,
        ownerId: sec.ownerId,
        primaryApiId: sec.primaryApiId,
        name: sec.name,
        slug: sec.slug,
        apiKeyHash: sec.apiKeyHash,
        keyPrefix: sec.keyPrefix ?? '',
        status: sec.status,
        rateLimitPerMin: sec.rateLimitPerMin,
        subscribedEvents: sec.subscribedEvents ?? [],
        allowedMethods: sec.allowedMethods ?? ['GET', 'POST'],
        totalRequests: sec.totalRequests ?? 0,
        successCount: sec.successCount ?? 0,
        failureCount: sec.failureCount ?? 0,
        lastUsedAt: sec.lastUsedAt ? new Date(sec.lastUsedAt) : null,
        createdAt: sec.createdAt ? new Date(sec.createdAt) : now,
        updatedAt: sec.updatedAt ? new Date(sec.updatedAt) : now,
      })
      .onConflictDoUpdate({
        target: schema.secondaryApis.id,
        set: {
          name: sec.name,
          slug: sec.slug,
          apiKeyHash: sec.apiKeyHash,
          keyPrefix: sec.keyPrefix ?? '',
          status: sec.status,
          rateLimitPerMin: sec.rateLimitPerMin,
          subscribedEvents: sec.subscribedEvents ?? [],
          allowedMethods: sec.allowedMethods ?? ['GET', 'POST'],
          totalRequests: sec.totalRequests ?? 0,
          successCount: sec.successCount ?? 0,
          failureCount: sec.failureCount ?? 0,
          lastUsedAt: sec.lastUsedAt ? new Date(sec.lastUsedAt) : null,
          updatedAt: now,
        },
      });
    syncedSecondaryApis += 1;
  });

  await runInChunks(state.webhooks ?? [], 8, async (wh) => {
    const slug = wh.slug || wh.ingestToken || wh.id;
    await db
      .insert(schema.webhooks)
      .values({
        id: wh.id,
        ownerId: wh.ownerId,
        name: wh.name,
        slug,
        direction: wh.direction,
        targetUrl: wh.targetUrl ?? '',
        ingestToken: wh.ingestToken ?? '',
        primaryApiId: wh.primaryApiId ?? null,
        secondaryApiId: wh.secondaryApiId ?? null,
        subscribedEvents: wh.subscribedEvents ?? ['*'],
        authType: wh.authType,
        signingSecretEncrypted: wh.signingSecretEncrypted ?? '',
        maxRetries: wh.maxRetries ?? 3,
        retryBackoffMs: wh.retryBackoffMs ?? 1500,
        status: wh.status,
        deliveredCount: wh.deliveredCount ?? 0,
        failedCount: wh.failedCount ?? 0,
        lastTriggeredAt: wh.lastTriggeredAt ? new Date(wh.lastTriggeredAt) : null,
        createdAt: wh.createdAt ? new Date(wh.createdAt) : now,
        updatedAt: wh.updatedAt ? new Date(wh.updatedAt) : now,
      })
      .onConflictDoUpdate({
        target: schema.webhooks.id,
        set: {
          name: wh.name,
          slug,
          direction: wh.direction,
          targetUrl: wh.targetUrl ?? '',
          ingestToken: wh.ingestToken ?? '',
          primaryApiId: wh.primaryApiId ?? null,
          secondaryApiId: wh.secondaryApiId ?? null,
          subscribedEvents: wh.subscribedEvents ?? ['*'],
          authType: wh.authType,
          signingSecretEncrypted: wh.signingSecretEncrypted ?? '',
          maxRetries: wh.maxRetries ?? 3,
          retryBackoffMs: wh.retryBackoffMs ?? 1500,
          status: wh.status,
          deliveredCount: wh.deliveredCount ?? 0,
          failedCount: wh.failedCount ?? 0,
          lastTriggeredAt: wh.lastTriggeredAt ? new Date(wh.lastTriggeredAt) : null,
          updatedAt: now,
        },
      });
    syncedWebhooks += 1;
  });

  if (state.settings) {
    await db
      .insert(schema.platformSettings)
      .values({ id: 'default', settings: state.settings, updatedAt: now })
      .onConflictDoUpdate({
        target: schema.platformSettings.id,
        set: { settings: state.settings, updatedAt: now },
      });
  }

  return {
    syncedPlans,
    syncedUsers,
    syncedSessions,
    syncedPrimaryApis,
    syncedSecondaryApis,
    syncedWebhooks,
  };
}

/**
 * Multi-instance safe claiming of due retry jobs in PostgreSQL.
 */
export async function claimDueRetryJobsInPostgres(workerId: string, limit = 15): Promise<string[]> {
  const db = getDb();
  if (!db) return [];
  const now = new Date();
  const candidates = await db
    .select({ id: schema.retryJobs.id })
    .from(schema.retryJobs)
    .where(and(eq(schema.retryJobs.status, 'pending'), lte(schema.retryJobs.nextRetryAt, now)))
    .limit(Math.max(1, Math.min(50, limit)));

  const claimed: string[] = [];
  for (const row of candidates) {
    const updated = await db
      .update(schema.retryJobs)
      .set({ status: 'processing', lockedBy: workerId, lockedAt: now, updatedAt: now })
      .where(and(eq(schema.retryJobs.id, row.id), eq(schema.retryJobs.status, 'pending')))
      .returning({ id: schema.retryJobs.id });
    if (updated.length > 0) claimed.push(updated[0].id);
  }
  return claimed;
}

export async function recordConsentInNeon(entry: {
  id: string;
  visitorId: string;
  necessary: boolean;
  analytics: boolean;
  marketing: boolean;
  policyVersion: string;
  locale: string;
  ipHash: string;
  userAgent: string;
}): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await db.insert(schema.consentRecords).values({
      ...entry,
      createdAt: new Date(),
    });
    return true;
  } catch (err) {
    const info = sanitizeDbError(err);
    console.warn(
      '[ApiGrade Postgres] Não foi possível gravar consentimento no Postgres:',
      info.code ? `${info.code}: ${info.summary}` : info.summary
    );
    return false;
  }
}

export function sanitizeDbError(err: unknown): { code: string | null; summary: string } {
  const rawErr = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
  const code =
    typeof rawErr?.code === 'string'
      ? rawErr.code
      : typeof rawErr?.cause?.code === 'string'
      ? rawErr.cause.code
      : null;
  const rawMessage = err instanceof Error ? err.message : String(err);
  // Drop Drizzle `params: ...` section completely so user data/secrets never enter logs
  const withoutParams = rawMessage.split(/\r?\nparams:/i)[0] ?? rawMessage;
  let cleaned = withoutParams
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DB_URL]')
    .replace(/password\s*[:=]\s*[^\s,'"]+/gi, 'password=[REDACTED]')
    .replace(/-----begin [^-]+-----[\s\S]*?(-----end [^-]+-----|$)/gi, '[REDACTED_PEM]')
    .slice(0, 200);
  if (process.env['NODE_ENV'] === 'production' && cleaned.startsWith('Failed query:')) {
    cleaned = code === '42P01' ? 'Required table missing — run database migrations.' : 'Database query failed.';
  }
  return { code, summary: cleaned };
}

export async function checkDatabaseHealth(): Promise<{
  configured: boolean;
  reachable: boolean;
  schemaReady?: boolean;
  provider: 'neon_postgres' | 'postgres' | 'local_json';
  latencyMs: number;
  version?: number;
  errorCode?: string | null;
  errorSummary?: string;
}> {
  const provider = getDatabaseProviderLabel();
  if (!isDatabaseConfigured()) {
    return { configured: false, reachable: true, schemaReady: true, provider: 'local_json', latencyMs: 0 };
  }
  const db = getDb();
  if (!db) {
    return {
      configured: true,
      reachable: false,
      schemaReady: false,
      provider,
      latencyMs: 0,
      errorSummary: 'Cliente Drizzle/PostgreSQL não inicializado.',
    };
  }
  const started = Date.now();
  try {
    await db.execute(drizzleSql`SELECT 1 AS ok`);
  } catch (err) {
    const info = sanitizeDbError(err);
    return {
      configured: true,
      reachable: false,
      schemaReady: false,
      provider,
      latencyMs: Date.now() - started,
      errorCode: info.code,
      errorSummary: info.summary,
    };
  }

  try {
    const rows = await db
      .select({ id: schema.stateSnapshots.id, version: schema.stateSnapshots.version })
      .from(schema.stateSnapshots)
      .limit(1);
    return {
      configured: true,
      reachable: true,
      schemaReady: true,
      provider,
      latencyMs: Date.now() - started,
      version: rows[0]?.version ?? 0,
    };
  } catch (err) {
    const info = sanitizeDbError(err);
    return {
      configured: true,
      reachable: true,
      schemaReady: false,
      provider,
      latencyMs: Date.now() - started,
      errorCode: info.code,
      errorSummary: info.summary,
    };
  }
}

export const REQUIRED_POSTGRES_TABLES = [
  'user',
  'session',
  'account',
  'verification',
  'apigrade_state_snapshots',
  'plans',
  'apigrade_users',
  'apigrade_sessions',
  'promo_codes',
  'billing_invoices',
  'primary_apis',
  'secondary_apis',
  'api_key_records',
  'webhooks',
  'event_definitions',
  'delivery_logs',
  'request_logs',
  'retry_jobs',
  'idempotency_keys',
  'notifications',
  'content_pages',
  'page_views',
  'support_tickets',
  'platform_settings',
  'consent_records',
  'audit_logs',
  'integrations',
  'integration_credentials',
  'integration_routes',
  'integration_events',
  'integration_deliveries',
  'integration_resource_links',
] as const;

export async function verifyPostgresSchema(): Promise<{
  ok: boolean;
  presentTables: string[];
  missingTables: string[];
}> {
  const db = getDb();
  if (!db) {
    throw new Error('PostgreSQL database is not configured.');
  }
  const result = await db.execute(
    drizzleSql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
  );
  const rows = Array.isArray(result)
    ? (result as Array<{ table_name: string }>)
    : (result as unknown as { rows?: Array<{ table_name: string }> }).rows ?? [];
  const existingSet = new Set(rows.map((r) => r.table_name));
  const presentTables = REQUIRED_POSTGRES_TABLES.filter((t) => existingSet.has(t));
  const missingTables = REQUIRED_POSTGRES_TABLES.filter((t) => !existingSet.has(t));
  return {
    ok: missingTables.length === 0,
    presentTables: [...presentTables],
    missingTables: [...missingTables],
  };
}

const SAFE_MIGRATION_STATEMENT_RE =
  /^(CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX)\s+IF\s+NOT\s+EXISTS|ALTER\s+TABLE\s+"[a-z_]+"\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS)\b/i;

const DESTRUCTIVE_SQL_RE =
  /\b(DROP\s+(TABLE|DATABASE|INDEX|SCHEMA|COLUMN)|TRUNCATE\s+|DELETE\s+FROM)\b/i;

/**
 * Splits an idempotent migration SQL file into individual statements and
 * enforces a strict non-destructive DDL allowlist before execution.
 */
export function parseSafeMigrationStatements(sqlContent: string): string[] {
  const withoutComments = sqlContent
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');

  const statements = withoutComments
    .split(';')
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0 && !/^(BEGIN|COMMIT)$/i.test(stmt));

  for (const stmt of statements) {
    if (!SAFE_MIGRATION_STATEMENT_RE.test(stmt) || DESTRUCTIVE_SQL_RE.test(stmt)) {
      const preview = stmt.replace(/\s+/g, ' ').slice(0, 64);
      throw new Error(`Unsafe migration statement blocked by safety allowlist: "${preview}"`);
    }
  }

  return statements;
}

export interface EnsureSchemaResult {
  applied: boolean;
  alreadyReady: boolean;
  appliedStatements: number;
  ok: boolean;
  presentCount: number;
  requiredCount: number;
  missingTables: string[];
}

/**
 * Safely applies drizzle/0000_initial.sql if any required PostgreSQL table is missing.
 * Runs each statement individually over the Neon HTTP / Drizzle driver without dropping data.
 */
export async function ensurePostgresSchema(): Promise<EnsureSchemaResult> {
  const db = getDb();
  if (!db) {
    throw new Error('PostgreSQL database is not configured.');
  }

  const before = await verifyPostgresSchema();
  if (before.ok) {
    return {
      applied: false,
      alreadyReady: true,
      appliedStatements: 0,
      ok: true,
      presentCount: before.presentTables.length,
      requiredCount: REQUIRED_POSTGRES_TABLES.length,
      missingTables: [],
    };
  }

  const migrationPath = path.resolve(process.cwd(), 'drizzle', '0000_initial.sql');
  const sqlContent = fs.readFileSync(migrationPath, 'utf8');
  const statements = parseSafeMigrationStatements(sqlContent);

  let appliedStatements = 0;
  for (const stmt of statements) {
    await db.execute(drizzleSql.raw(stmt));
    appliedStatements += 1;
  }

  const after = await verifyPostgresSchema();
  return {
    applied: true,
    alreadyReady: false,
    appliedStatements,
    ok: after.ok,
    presentCount: after.presentTables.length,
    requiredCount: REQUIRED_POSTGRES_TABLES.length,
    missingTables: after.missingTables,
  };
}

