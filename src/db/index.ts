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
  syncedUserIds: Set<string>;
  userIdMap: Map<string, string>;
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

  // Prefetch existing unique keys so mirror upserts never trigger 23505/23503 violations
  // when Postgres already contains a matching email, tokenHash, slug, or Better Auth user FK.
  const [
    existingAuthUsers,
    existingApigradeUsers,
    existingSessions,
    existingPrimarySlugs,
    existingSecondarySlugs,
    existingWebhookSlugs,
  ] = await Promise.all([
    db.select({ id: schema.user.id }).from(schema.user).catch(() => [] as Array<{ id: string }>),
    db
      .select({ id: schema.apigradeUsers.id, email: schema.apigradeUsers.email })
      .from(schema.apigradeUsers)
      .catch(() => [] as Array<{ id: string; email: string }>),
    db
      .select({ id: schema.apigradeSessions.id, tokenHash: schema.apigradeSessions.tokenHash })
      .from(schema.apigradeSessions)
      .catch(() => [] as Array<{ id: string; tokenHash: string }>),
    db
      .select({ id: schema.primaryApis.id, managedSlug: schema.primaryApis.managedSlug })
      .from(schema.primaryApis)
      .catch(() => [] as Array<{ id: string; managedSlug: string | null }>),
    db
      .select({ id: schema.secondaryApis.id, slug: schema.secondaryApis.slug })
      .from(schema.secondaryApis)
      .catch(() => [] as Array<{ id: string; slug: string }>),
    db
      .select({ id: schema.webhooks.id, slug: schema.webhooks.slug })
      .from(schema.webhooks)
      .catch(() => [] as Array<{ id: string; slug: string }>),
  ]);

  const existingAuthUserIds = new Set(existingAuthUsers.map((r) => r.id));
  const existingUserIdByEmail = new Map<string, string>();
  const existingUserIds = new Set<string>();
  for (const row of existingApigradeUsers) {
    existingUserIds.add(row.id);
    existingUserIdByEmail.set(row.email.toLowerCase(), row.id);
  }

  // Deduplicate incoming users by email (keeping the most recently active record)
  const dedupedUsers = new Map<string, NonNullable<CoreEntitySyncPayload['users']>[number]>();
  const userIdMap = new Map<string, string>();
  for (const u of state.users ?? []) {
    const emailKey = u.email.trim().toLowerCase();
    const prev = dedupedUsers.get(emailKey);
    if (!prev) {
      dedupedUsers.set(emailKey, u);
      continue;
    }
    const prevTs = Date.parse(prev.lastActivityAt || prev.lastLoginAt || prev.createdAt || '') || 0;
    const currTs = Date.parse(u.lastActivityAt || u.lastLoginAt || u.createdAt || '') || 0;
    if (currTs >= prevTs) {
      userIdMap.set(prev.id, u.id);
      dedupedUsers.set(emailKey, u);
    } else {
      userIdMap.set(u.id, prev.id);
    }
  }

  const syncedUserIds = new Set<string>();
  await runInChunks(Array.from(dedupedUsers.values()), 8, async (u) => {
    const normalizedEmail = u.email.trim().toLowerCase();
    const safeBetterAuthUserId =
      u.betterAuthUserId && existingAuthUserIds.has(u.betterAuthUserId) ? u.betterAuthUserId : null;
    const userSet = {
      betterAuthUserId: safeBetterAuthUserId,
      fullName: u.fullName,
      email: normalizedEmail,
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
    };

    const existingIdForEmail = existingUserIdByEmail.get(normalizedEmail);
    if (existingIdForEmail && existingIdForEmail !== u.id && !existingUserIds.has(u.id)) {
      await db
        .update(schema.apigradeUsers)
        .set(userSet)
        .where(eq(schema.apigradeUsers.id, existingIdForEmail));
      userIdMap.set(u.id, existingIdForEmail);
      syncedUserIds.add(existingIdForEmail);
      syncedUsers += 1;
      return;
    }

    try {
      await db
        .insert(schema.apigradeUsers)
        .values({
          id: u.id,
          ...userSet,
          createdAt: u.createdAt ? new Date(u.createdAt) : now,
        })
        .onConflictDoUpdate({
          target: schema.apigradeUsers.id,
          set: userSet,
        });
      existingUserIdByEmail.set(normalizedEmail, u.id);
      existingUserIds.add(u.id);
      userIdMap.set(u.id, u.id);
      syncedUserIds.add(u.id);
      syncedUsers += 1;
    } catch (err) {
      const info = sanitizeDbError(err);
      if (info.code === '23505') {
        const updated = await db
          .update(schema.apigradeUsers)
          .set(userSet)
          .where(eq(schema.apigradeUsers.email, normalizedEmail))
          .returning({ id: schema.apigradeUsers.id });
        const resolvedId = updated[0]?.id;
        if (resolvedId) {
          existingUserIdByEmail.set(normalizedEmail, resolvedId);
          userIdMap.set(u.id, resolvedId);
          syncedUserIds.add(resolvedId);
          syncedUsers += 1;
          return;
        }
      }
      throw err;
    }
  });

  // Ensure chained remaps (deduped user -> existing DB user) resolve to final DB user id
  for (const [origId, mappedId] of Array.from(userIdMap.entries())) {
    const finalId = userIdMap.get(mappedId);
    if (finalId && finalId !== mappedId) {
      userIdMap.set(origId, finalId);
    }
  }

  const existingSessionIdByHash = new Map<string, string>();
  for (const row of existingSessions) {
    existingSessionIdByHash.set(row.tokenHash, row.id);
  }

  const validSessions = (state.sessions ?? [])
    .map((s) => ({ ...s, userId: userIdMap.get(s.userId) ?? s.userId }))
    .filter((s) => syncedUserIds.has(s.userId));
  await runInChunks(validSessions, 10, async (s) => {
    const existingIdForHash = existingSessionIdByHash.get(s.tokenHash);
    if (existingIdForHash && existingIdForHash !== s.id) {
      await db
        .update(schema.apigradeSessions)
        .set({
          lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : now,
          expiresAt: new Date(s.expiresAt),
          revokedAt: s.revokedAt ? new Date(s.revokedAt) : null,
        })
        .where(eq(schema.apigradeSessions.id, existingIdForHash));
      syncedSessions += 1;
      return;
    }
    try {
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
      existingSessionIdByHash.set(s.tokenHash, s.id);
      syncedSessions += 1;
    } catch (err) {
      const info = sanitizeDbError(err);
      if (info.code === '23505') {
        await db
          .update(schema.apigradeSessions)
          .set({
            lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : now,
            expiresAt: new Date(s.expiresAt),
            revokedAt: s.revokedAt ? new Date(s.revokedAt) : null,
          })
          .where(eq(schema.apigradeSessions.tokenHash, s.tokenHash));
        syncedSessions += 1;
        return;
      }
      throw err;
    }
  });

  const claimedManagedSlugs = new Map<string, string>();
  for (const row of existingPrimarySlugs) {
    if (row.managedSlug) claimedManagedSlugs.set(row.managedSlug, row.id);
  }
  await runInChunks(state.primaryApis ?? [], 8, async (api) => {
    let managedSlug = api.managedSlug ?? null;
    if (managedSlug) {
      const ownerRowId = claimedManagedSlugs.get(managedSlug);
      if (ownerRowId && ownerRowId !== api.id) {
        managedSlug = null;
      } else {
        claimedManagedSlugs.set(managedSlug, api.id);
      }
    }
    const ownerId = userIdMap.get(api.ownerId) ?? api.ownerId;
    await db
      .insert(schema.primaryApis)
      .values({
        id: api.id,
        ownerId,
        name: api.name,
        description: api.description ?? '',
        baseUrl: api.baseUrl,
        authType: api.authType,
        authHeaderName: api.authHeaderName ?? 'X-API-Key',
        secretEncrypted: api.secretEncrypted ?? '',
        webhookSigningSecretEncrypted: api.webhookSigningSecretEncrypted ?? '',
        inboundWebhookToken: api.inboundWebhookToken ?? '',
        isManaged: Boolean(api.isManaged),
        managedSlug,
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
          managedSlug,
          status: api.status,
          totalRequests: api.totalRequests ?? 0,
          totalLatencyMs: api.totalLatencyMs ?? 0,
          updatedAt: now,
        },
      });
    syncedPrimaryApis += 1;
  });

  const claimedSecondarySlugs = new Map<string, string>();
  for (const row of existingSecondarySlugs) {
    claimedSecondarySlugs.set(row.slug, row.id);
  }
  await runInChunks(state.secondaryApis ?? [], 8, async (sec) => {
    let slug = sec.slug;
    const ownerRowId = claimedSecondarySlugs.get(slug);
    if (ownerRowId && ownerRowId !== sec.id) {
      slug = `${sec.slug}-${sec.id.slice(-6)}`;
    }
    claimedSecondarySlugs.set(slug, sec.id);
    const ownerId = userIdMap.get(sec.ownerId) ?? sec.ownerId;
    await db
      .insert(schema.secondaryApis)
      .values({
        id: sec.id,
        ownerId,
        primaryApiId: sec.primaryApiId,
        name: sec.name,
        slug,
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
          slug,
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

  const claimedWebhookSlugs = new Map<string, string>();
  for (const row of existingWebhookSlugs) {
    claimedWebhookSlugs.set(row.slug, row.id);
  }
  await runInChunks(state.webhooks ?? [], 8, async (wh) => {
    let slug = wh.slug || wh.ingestToken || wh.id;
    const ownerRowId = claimedWebhookSlugs.get(slug);
    if (ownerRowId && ownerRowId !== wh.id) {
      slug = `${slug}-${wh.id.slice(-6)}`;
    }
    claimedWebhookSlugs.set(slug, wh.id);
    const ownerId = userIdMap.get(wh.ownerId) ?? wh.ownerId;
    await db
      .insert(schema.webhooks)
      .values({
        id: wh.id,
        ownerId,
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
    syncedUserIds,
    userIdMap,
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
  'integration_categories',
  'integrations',
  'integration_environments',
  'integration_credentials',
  'integration_apis',
  'integration_endpoints',
  'integration_webhooks',
  'integration_events',
  'integration_connections',
  'integration_routes',
  'integration_deliveries',
  'integration_logs',
  'integration_audit_logs',
  'payment_operations',
  'payment_webhook_receipts',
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
 * Safely applies additive migrations (0000_initial.sql and 0001_integrations.sql)
 * if any required PostgreSQL table is missing, without dropping existing data.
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

  const migrationFiles = ['0000_initial.sql', '0001_integrations.sql', '0002_payment_gateway.sql'];
  let appliedStatements = 0;
  for (const fileName of migrationFiles) {
    const migrationPath = path.resolve(process.cwd(), 'drizzle', fileName);
    if (!fs.existsSync(migrationPath)) continue;
    const sqlContent = fs.readFileSync(migrationPath, 'utf8');
    const statements = parseSafeMigrationStatements(sqlContent);
    for (const stmt of statements) {
      await db.execute(drizzleSql.raw(stmt));
      appliedStatements += 1;
    }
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

/**
 * Mirrors Integrations Module entities into normalized PostgreSQL tables
 * using idempotent upserts. Never deletes user data automatically.
 */
export async function syncIntegrationsToPostgres(input: {
  categories: Array<{ id: string; ownerId: string | null; slug: string; name: string; color: string; description: string; isSystem: boolean; createdAt: string; updatedAt: string }>;
  integrations: Array<{ id: string; ownerId: string; slug: string; name: string; color: string; logoUrl: string | null; description: string; category: string; environment: string; environmentId: string; mainUrl: string; domain: string; status: string; tags: string[]; apiKeyHash: string; apiKeyPrefix: string; inboundWebhookToken: string; securityConfig: unknown; lastActivityAt: string | null; createdAt: string; updatedAt: string }>;
  environments: Array<{ id: string; integrationId: string; ownerId: string; code: string; label: string; baseUrlOverride: string; isDefault: boolean; createdAt: string; updatedAt: string }>;
  credentials: Array<{ id: string; integrationId: string; ownerId: string; name: string; type: string; origin: string; direction: string; environment: string; valueEncrypted: string; valueHash: string; valueHint: string; previousValueEncrypted: string | null; previousValueHash: string | null; graceUntil: string | null; headerName: string; scopes: string[]; status: string; expiresAt: string | null; lastUsedAt: string | null; history: unknown; createdAt: string; updatedAt: string }>;
  apis: Array<{ id: string; integrationId: string; ownerId: string; name: string; kind: string; baseUrl: string; version: string; environment: string; defaultMethod: string; defaultHeaders: Record<string, string>; defaultQueryParams: Record<string, string>; authCredentialId: string | null; timeoutMs: number; rateLimitPerMin: number; retries: number; status: string; description: string; lastTestStatus: number | null; lastTestLatencyMs: number | null; lastTestedAt: string | null; createdAt: string; updatedAt: string }>;
  endpoints: Array<{ id: string; integrationId: string; apiId: string | null; ownerId: string; name: string; path: string; method: string; environment: string; headers: Record<string, string>; queryParams: Record<string, string>; authCredentialId: string | null; timeoutMs: number; rateLimitPerMin: number; description: string; sampleBody: unknown; status: string; lastTestStatus: number | null; lastTestLatencyMs: number | null; lastTestedAt: string | null; createdAt: string; updatedAt: string }>;
  webhooks: Array<{ id: string; integrationId: string; ownerId: string; name: string; direction: string; environment: string; url: string; ingestToken: string; method: string; events: string[]; headers: Record<string, string>; authCredentialId: string | null; signingCredentialId: string | null; requireHmac: boolean; verifyTimestamp: boolean; timestampToleranceSec: number; timeoutMs: number; maxRetries: number; retryBackoffMs: number; rateLimitPerMin: number; status: string; deliveredCount: number; failedCount: number; lastTriggeredAt: string | null; lastTestStatus: number | null; lastTestLatencyMs: number | null; createdAt: string; updatedAt: string }>;
  connections: Array<{ id: string; ownerId: string; name: string; description: string; sourceIntegrationId: string; environment: string; triggerEvents: string[]; filters: unknown; transform: unknown; headers: Record<string, string>; timeoutMs: number; maxRetries: number; retryBackoffMs: number; status: string; createdAt: string; updatedAt: string }>;
  routes: Array<{ id: string; connectionId: string; ownerId: string; targetIntegrationId: string | null; targetWebhookId: string | null; targetUrl: string; method: string; headers: Record<string, string>; authCredentialId: string | null; signingCredentialId: string | null; filters: unknown; transform: unknown; timeoutMs: number; maxRetries: number; retryBackoffMs: number; status: string; createdAt: string; updatedAt: string }>;
  validUserIds: Set<string>;
}): Promise<void> {
  const db = getDb();
  if (!db) return;
  const toDate = (v: string | null | undefined): Date | null => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  for (const c of input.categories) {
    if (c.ownerId && !input.validUserIds.has(c.ownerId)) continue;
    await db
      .insert(schema.integrationCategories)
      .values({
        id: c.id,
        ownerId: c.ownerId,
        slug: c.slug,
        name: c.name,
        color: c.color,
        description: c.description,
        isSystem: c.isSystem,
        createdAt: toDate(c.createdAt) ?? new Date(),
        updatedAt: toDate(c.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationCategories.id,
        set: { name: c.name, color: c.color, description: c.description, updatedAt: toDate(c.updatedAt) ?? new Date() },
      });
  }

  const validIntIds = new Set<string>();
  for (const i of input.integrations) {
    if (!input.validUserIds.has(i.ownerId)) continue;
    validIntIds.add(i.id);
    await db
      .insert(schema.integrations)
      .values({
        id: i.id,
        ownerId: i.ownerId,
        slug: i.slug,
        name: i.name,
        color: i.color,
        logoUrl: i.logoUrl,
        description: i.description,
        category: i.category,
        environment: i.environment,
        environmentId: i.environmentId,
        mainUrl: i.mainUrl,
        domain: i.domain,
        status: i.status,
        tags: i.tags,
        apiKeyHash: i.apiKeyHash,
        apiKeyPrefix: i.apiKeyPrefix,
        inboundWebhookToken: i.inboundWebhookToken,
        securityConfig: i.securityConfig ?? {},
        lastActivityAt: toDate(i.lastActivityAt),
        createdAt: toDate(i.createdAt) ?? new Date(),
        updatedAt: toDate(i.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrations.id,
        set: {
          name: i.name,
          color: i.color,
          logoUrl: i.logoUrl,
          description: i.description,
          category: i.category,
          environment: i.environment,
          mainUrl: i.mainUrl,
          domain: i.domain,
          status: i.status,
          tags: i.tags,
          apiKeyHash: i.apiKeyHash,
          apiKeyPrefix: i.apiKeyPrefix,
          securityConfig: i.securityConfig ?? {},
          lastActivityAt: toDate(i.lastActivityAt),
          updatedAt: toDate(i.updatedAt) ?? new Date(),
        },
      });
  }

  for (const e of input.environments) {
    if (!validIntIds.has(e.integrationId) || !input.validUserIds.has(e.ownerId)) continue;
    await db
      .insert(schema.integrationEnvironments)
      .values({
        id: e.id,
        integrationId: e.integrationId,
        ownerId: e.ownerId,
        code: e.code,
        label: e.label,
        baseUrlOverride: e.baseUrlOverride,
        isDefault: e.isDefault,
        createdAt: toDate(e.createdAt) ?? new Date(),
        updatedAt: toDate(e.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationEnvironments.id,
        set: { label: e.label, baseUrlOverride: e.baseUrlOverride, isDefault: e.isDefault, updatedAt: toDate(e.updatedAt) ?? new Date() },
      });
  }

  const validCredIds = new Set<string>();
  for (const cr of input.credentials) {
    if (!validIntIds.has(cr.integrationId) || !input.validUserIds.has(cr.ownerId)) continue;
    validCredIds.add(cr.id);
    await db
      .insert(schema.integrationCredentials)
      .values({
        id: cr.id,
        integrationId: cr.integrationId,
        ownerId: cr.ownerId,
        name: cr.name,
        type: cr.type,
        origin: cr.origin,
        direction: cr.direction,
        environment: cr.environment,
        valueEncrypted: cr.valueEncrypted,
        valueHash: cr.valueHash,
        valueHint: cr.valueHint,
        previousValueEncrypted: cr.previousValueEncrypted,
        previousValueHash: cr.previousValueHash,
        graceUntil: toDate(cr.graceUntil),
        headerName: cr.headerName,
        scopes: cr.scopes,
        status: cr.status,
        expiresAt: toDate(cr.expiresAt),
        lastUsedAt: toDate(cr.lastUsedAt),
        history: cr.history ?? [],
        createdAt: toDate(cr.createdAt) ?? new Date(),
        updatedAt: toDate(cr.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationCredentials.id,
        set: {
          name: cr.name,
          direction: cr.direction,
          environment: cr.environment,
          valueEncrypted: cr.valueEncrypted,
          valueHash: cr.valueHash,
          valueHint: cr.valueHint,
          previousValueEncrypted: cr.previousValueEncrypted,
          previousValueHash: cr.previousValueHash,
          graceUntil: toDate(cr.graceUntil),
          headerName: cr.headerName,
          scopes: cr.scopes,
          status: cr.status,
          expiresAt: toDate(cr.expiresAt),
          lastUsedAt: toDate(cr.lastUsedAt),
          history: cr.history ?? [],
          updatedAt: toDate(cr.updatedAt) ?? new Date(),
        },
      });
  }

  const validApiIds = new Set<string>();
  for (const a of input.apis) {
    if (!validIntIds.has(a.integrationId) || !input.validUserIds.has(a.ownerId)) continue;
    validApiIds.add(a.id);
    await db
      .insert(schema.integrationApis)
      .values({
        id: a.id,
        integrationId: a.integrationId,
        ownerId: a.ownerId,
        name: a.name,
        kind: a.kind,
        baseUrl: a.baseUrl,
        version: a.version,
        environment: a.environment,
        defaultMethod: a.defaultMethod,
        defaultHeaders: a.defaultHeaders,
        defaultQueryParams: a.defaultQueryParams,
        authCredentialId: a.authCredentialId && validCredIds.has(a.authCredentialId) ? a.authCredentialId : null,
        timeoutMs: a.timeoutMs,
        rateLimitPerMin: a.rateLimitPerMin,
        retries: a.retries,
        status: a.status,
        description: a.description,
        lastTestStatus: a.lastTestStatus,
        lastTestLatencyMs: a.lastTestLatencyMs,
        lastTestedAt: toDate(a.lastTestedAt),
        createdAt: toDate(a.createdAt) ?? new Date(),
        updatedAt: toDate(a.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationApis.id,
        set: {
          name: a.name,
          kind: a.kind,
          baseUrl: a.baseUrl,
          version: a.version,
          environment: a.environment,
          defaultMethod: a.defaultMethod,
          defaultHeaders: a.defaultHeaders,
          defaultQueryParams: a.defaultQueryParams,
          authCredentialId: a.authCredentialId && validCredIds.has(a.authCredentialId) ? a.authCredentialId : null,
          timeoutMs: a.timeoutMs,
          rateLimitPerMin: a.rateLimitPerMin,
          retries: a.retries,
          status: a.status,
          description: a.description,
          lastTestStatus: a.lastTestStatus,
          lastTestLatencyMs: a.lastTestLatencyMs,
          lastTestedAt: toDate(a.lastTestedAt),
          updatedAt: toDate(a.updatedAt) ?? new Date(),
        },
      });
  }

  for (const ep of input.endpoints) {
    if (!validIntIds.has(ep.integrationId) || !input.validUserIds.has(ep.ownerId)) continue;
    await db
      .insert(schema.integrationEndpoints)
      .values({
        id: ep.id,
        integrationId: ep.integrationId,
        apiId: ep.apiId && validApiIds.has(ep.apiId) ? ep.apiId : null,
        ownerId: ep.ownerId,
        name: ep.name,
        path: ep.path,
        method: ep.method,
        environment: ep.environment,
        headers: ep.headers,
        queryParams: ep.queryParams,
        authCredentialId: ep.authCredentialId && validCredIds.has(ep.authCredentialId) ? ep.authCredentialId : null,
        timeoutMs: ep.timeoutMs,
        rateLimitPerMin: ep.rateLimitPerMin,
        description: ep.description,
        sampleBody: ep.sampleBody ?? null,
        status: ep.status,
        lastTestStatus: ep.lastTestStatus,
        lastTestLatencyMs: ep.lastTestLatencyMs,
        lastTestedAt: toDate(ep.lastTestedAt),
        createdAt: toDate(ep.createdAt) ?? new Date(),
        updatedAt: toDate(ep.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationEndpoints.id,
        set: {
          name: ep.name,
          path: ep.path,
          method: ep.method,
          environment: ep.environment,
          headers: ep.headers,
          queryParams: ep.queryParams,
          authCredentialId: ep.authCredentialId && validCredIds.has(ep.authCredentialId) ? ep.authCredentialId : null,
          timeoutMs: ep.timeoutMs,
          rateLimitPerMin: ep.rateLimitPerMin,
          description: ep.description,
          sampleBody: ep.sampleBody ?? null,
          status: ep.status,
          lastTestStatus: ep.lastTestStatus,
          lastTestLatencyMs: ep.lastTestLatencyMs,
          lastTestedAt: toDate(ep.lastTestedAt),
          updatedAt: toDate(ep.updatedAt) ?? new Date(),
        },
      });
  }

  const validWhIds = new Set<string>();
  for (const w of input.webhooks) {
    if (!validIntIds.has(w.integrationId) || !input.validUserIds.has(w.ownerId)) continue;
    validWhIds.add(w.id);
    await db
      .insert(schema.integrationWebhooks)
      .values({
        id: w.id,
        integrationId: w.integrationId,
        ownerId: w.ownerId,
        name: w.name,
        direction: w.direction,
        environment: w.environment,
        url: w.url,
        ingestToken: w.ingestToken,
        method: w.method,
        events: w.events,
        headers: w.headers,
        authCredentialId: w.authCredentialId && validCredIds.has(w.authCredentialId) ? w.authCredentialId : null,
        signingCredentialId: w.signingCredentialId && validCredIds.has(w.signingCredentialId) ? w.signingCredentialId : null,
        requireHmac: w.requireHmac,
        verifyTimestamp: w.verifyTimestamp,
        timestampToleranceSec: w.timestampToleranceSec,
        timeoutMs: w.timeoutMs,
        maxRetries: w.maxRetries,
        retryBackoffMs: w.retryBackoffMs,
        rateLimitPerMin: w.rateLimitPerMin,
        status: w.status,
        deliveredCount: w.deliveredCount,
        failedCount: w.failedCount,
        lastTriggeredAt: toDate(w.lastTriggeredAt),
        lastTestStatus: w.lastTestStatus,
        lastTestLatencyMs: w.lastTestLatencyMs,
        createdAt: toDate(w.createdAt) ?? new Date(),
        updatedAt: toDate(w.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationWebhooks.id,
        set: {
          name: w.name,
          url: w.url,
          method: w.method,
          events: w.events,
          headers: w.headers,
          authCredentialId: w.authCredentialId && validCredIds.has(w.authCredentialId) ? w.authCredentialId : null,
          signingCredentialId: w.signingCredentialId && validCredIds.has(w.signingCredentialId) ? w.signingCredentialId : null,
          requireHmac: w.requireHmac,
          verifyTimestamp: w.verifyTimestamp,
          timestampToleranceSec: w.timestampToleranceSec,
          timeoutMs: w.timeoutMs,
          maxRetries: w.maxRetries,
          retryBackoffMs: w.retryBackoffMs,
          rateLimitPerMin: w.rateLimitPerMin,
          status: w.status,
          deliveredCount: w.deliveredCount,
          failedCount: w.failedCount,
          lastTriggeredAt: toDate(w.lastTriggeredAt),
          lastTestStatus: w.lastTestStatus,
          lastTestLatencyMs: w.lastTestLatencyMs,
          updatedAt: toDate(w.updatedAt) ?? new Date(),
        },
      });
  }

  const validConnIds = new Set<string>();
  for (const cn of input.connections) {
    if (!validIntIds.has(cn.sourceIntegrationId) || !input.validUserIds.has(cn.ownerId)) continue;
    validConnIds.add(cn.id);
    await db
      .insert(schema.integrationConnections)
      .values({
        id: cn.id,
        ownerId: cn.ownerId,
        name: cn.name,
        description: cn.description,
        sourceIntegrationId: cn.sourceIntegrationId,
        environment: cn.environment,
        triggerEvents: cn.triggerEvents,
        filters: cn.filters ?? [],
        transform: cn.transform ?? { mode: 'passthrough' },
        headers: cn.headers,
        timeoutMs: cn.timeoutMs,
        maxRetries: cn.maxRetries,
        retryBackoffMs: cn.retryBackoffMs,
        status: cn.status,
        createdAt: toDate(cn.createdAt) ?? new Date(),
        updatedAt: toDate(cn.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationConnections.id,
        set: {
          name: cn.name,
          description: cn.description,
          environment: cn.environment,
          triggerEvents: cn.triggerEvents,
          filters: cn.filters ?? [],
          transform: cn.transform ?? { mode: 'passthrough' },
          headers: cn.headers,
          timeoutMs: cn.timeoutMs,
          maxRetries: cn.maxRetries,
          retryBackoffMs: cn.retryBackoffMs,
          status: cn.status,
          updatedAt: toDate(cn.updatedAt) ?? new Date(),
        },
      });
  }

  for (const r of input.routes) {
    if (!validConnIds.has(r.connectionId) || !input.validUserIds.has(r.ownerId)) continue;
    await db
      .insert(schema.integrationRoutes)
      .values({
        id: r.id,
        connectionId: r.connectionId,
        ownerId: r.ownerId,
        targetIntegrationId: r.targetIntegrationId && validIntIds.has(r.targetIntegrationId) ? r.targetIntegrationId : null,
        targetWebhookId: r.targetWebhookId && validWhIds.has(r.targetWebhookId) ? r.targetWebhookId : null,
        targetUrl: r.targetUrl,
        method: r.method,
        headers: r.headers,
        authCredentialId: r.authCredentialId && validCredIds.has(r.authCredentialId) ? r.authCredentialId : null,
        signingCredentialId: r.signingCredentialId && validCredIds.has(r.signingCredentialId) ? r.signingCredentialId : null,
        filters: r.filters ?? [],
        transform: r.transform ?? { mode: 'passthrough' },
        timeoutMs: r.timeoutMs,
        maxRetries: r.maxRetries,
        retryBackoffMs: r.retryBackoffMs,
        status: r.status,
        createdAt: toDate(r.createdAt) ?? new Date(),
        updatedAt: toDate(r.updatedAt) ?? new Date(),
      })
      .onConflictDoUpdate({
        target: schema.integrationRoutes.id,
        set: {
          targetIntegrationId: r.targetIntegrationId && validIntIds.has(r.targetIntegrationId) ? r.targetIntegrationId : null,
          targetWebhookId: r.targetWebhookId && validWhIds.has(r.targetWebhookId) ? r.targetWebhookId : null,
          targetUrl: r.targetUrl,
          method: r.method,
          headers: r.headers,
          authCredentialId: r.authCredentialId && validCredIds.has(r.authCredentialId) ? r.authCredentialId : null,
          signingCredentialId: r.signingCredentialId && validCredIds.has(r.signingCredentialId) ? r.signingCredentialId : null,
          filters: r.filters ?? [],
          transform: r.transform ?? { mode: 'passthrough' },
          timeoutMs: r.timeoutMs,
          maxRetries: r.maxRetries,
          retryBackoffMs: r.retryBackoffMs,
          status: r.status,
          updatedAt: toDate(r.updatedAt) ?? new Date(),
        },
      });
  }
}

