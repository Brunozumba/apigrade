import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { eq } from 'drizzle-orm';
import crypto from 'node:crypto';
import * as schema from './schema.ts';

let cachedDb: NeonHttpDatabase<typeof schema> | null = null;
let cachedUrl: string | null = null;

export function isDatabaseConfigured(): boolean {
  const url = process.env['DATABASE_URL']?.trim() ?? '';
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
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

export async function loadNeonStateSnapshot<T>(): Promise<T | null> {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(schema.stateSnapshots)
    .where(eq(schema.stateSnapshots.id, 'primary'))
    .limit(1);
  if (!rows.length) return null;
  return rows[0].payload as T;
}

export async function saveNeonStateSnapshot(payload: unknown): Promise<void> {
  const db = getDb();
  if (!db) return;
  const serialized = JSON.stringify(payload);
  const sha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  await db
    .insert(schema.stateSnapshots)
    .values({
      id: 'primary',
      payload,
      sha256,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.stateSnapshots.id,
      set: {
        payload,
        sha256,
        updatedAt: new Date(),
      },
    });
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
    console.warn('[ApiGrade Neon] Não foi possível gravar consentimento no Postgres:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function checkDatabaseHealth(): Promise<{
  configured: boolean;
  reachable: boolean;
  provider: 'neon_postgres' | 'local_json';
}> {
  if (!isDatabaseConfigured()) {
    return { configured: false, reachable: true, provider: 'local_json' };
  }
  const db = getDb();
  if (!db) {
    return { configured: true, reachable: false, provider: 'neon_postgres' };
  }
  try {
    await db.select({ id: schema.stateSnapshots.id }).from(schema.stateSnapshots).limit(1);
    return { configured: true, reachable: true, provider: 'neon_postgres' };
  } catch {
    return { configured: true, reachable: false, provider: 'neon_postgres' };
  }
}
