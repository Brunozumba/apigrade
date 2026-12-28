import crypto from 'node:crypto';
import fs from 'node:fs';
import { applicationDefault, cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { DatabaseState } from './store.ts';

export interface ParsedServiceAccount extends ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FirebaseAdminContext {
  app: App;
  db: Firestore;
  auth: Auth;
  projectId: string;
  databaseId: string;
}

const ARRAY_COLLECTIONS: ReadonlyArray<{
  stateKey: keyof DatabaseState;
  collectionName: string;
  idField: string;
}> = [
  { stateKey: 'users', collectionName: 'users', idField: 'id' },
  { stateKey: 'sessions', collectionName: 'sessions', idField: 'id' },
  { stateKey: 'verificationTokens', collectionName: 'verification_tokens', idField: 'id' },
  { stateKey: 'passwordResetTokens', collectionName: 'password_reset_tokens', idField: 'id' },
  { stateKey: 'loginAttempts', collectionName: 'login_attempts', idField: 'id' },
  { stateKey: 'plans', collectionName: 'plans', idField: 'id' },
  { stateKey: 'promoCodes', collectionName: 'promo_codes', idField: 'id' },
  { stateKey: 'invoices', collectionName: 'invoices', idField: 'id' },
  { stateKey: 'primaryApis', collectionName: 'primary_apis', idField: 'id' },
  { stateKey: 'secondaryApis', collectionName: 'secondary_apis', idField: 'id' },
  { stateKey: 'webhooks', collectionName: 'webhooks', idField: 'id' },
  { stateKey: 'eventDefinitions', collectionName: 'event_definitions', idField: 'id' },
  { stateKey: 'deliveryLogs', collectionName: 'delivery_logs', idField: 'id' },
  { stateKey: 'requestLogs', collectionName: 'request_logs', idField: 'id' },
  { stateKey: 'auditLogs', collectionName: 'audit_logs', idField: 'id' },
  { stateKey: 'supportTickets', collectionName: 'support_tickets', idField: 'id' },
  { stateKey: 'retryJobs', collectionName: 'retry_jobs', idField: 'id' },
];

export function isCloudRunRuntime(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env['K_SERVICE']?.trim());
}

export function parseFirebaseServiceAccountFromEnv(
  env: Record<string, string | undefined> = process.env
): ParsedServiceAccount | null {
  let rawJson = '';

  const b64 = env['FIREBASE_SERVICE_ACCOUNT_BASE64']?.trim();
  const plainJson = env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  const credFile = env['GOOGLE_APPLICATION_CREDENTIALS']?.trim();

  if (b64) {
    try {
      rawJson = Buffer.from(b64, 'base64').toString('utf8');
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_BASE64 contém Base64 inválido.');
    }
  } else if (plainJson) {
    rawJson = plainJson;
  } else if (credFile && fs.existsSync(credFile)) {
    rawJson = fs.readFileSync(credFile, 'utf8');
  } else {
    return null;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Credenciais da Firebase Service Account não estão em formato JSON válido.');
  }

  const projectId = String(parsed['project_id'] ?? parsed['projectId'] ?? '').trim();
  const clientEmail = String(parsed['client_email'] ?? parsed['clientEmail'] ?? '').trim();
  const rawPrivateKey = String(parsed['private_key'] ?? parsed['privateKey'] ?? '').trim();
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey.includes('BEGIN')) {
    throw new Error('Firebase Service Account incompleta: project_id, client_email e private_key são obrigatórios.');
  }

  return {
    projectId,
    clientEmail,
    privateKey,
  };
}

export function verifyCronSecret(provided: string | undefined, expected: string | undefined): boolean {
  const a = (provided ?? '').trim();
  const b = (expected ?? '').trim();
  if (!a || !b || b.length < 16) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

let cachedContext: FirebaseAdminContext | null = null;

export function getFirebaseAdminContext(): FirebaseAdminContext | null {
  if (cachedContext) return cachedContext;

  const serviceAccount = parseFirebaseServiceAccountFromEnv();
  // Cloud Run supplies an attached service identity through the metadata server.
  // Prefer Application Default Credentials there; never ship a service-account key in the image.
  if (!serviceAccount && !isCloudRunRuntime()) return null;

  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() || serviceAccount?.projectId || firebaseConfig.projectId;
  const databaseId =
    process.env['FIREBASE_DATABASE_ID']?.trim() || firebaseConfig.firestoreDatabaseId || '(default)';

  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          credential: serviceAccount ? cert(serviceAccount) : applicationDefault(),
          projectId,
        });

  // CRITICAL: Explicitly pass the named Firestore database ID (never default silently)
  const db = databaseId && databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app);
  const auth = getAuth(app);

  cachedContext = { app, db, auth, projectId, databaseId };
  return cachedContext;
}

export async function verifyIdTokenWithFirebaseAdmin(idToken: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
} | null> {
  const ctx = getFirebaseAdminContext();
  if (!ctx) return null;
  try {
    const decoded = await ctx.auth.verifyIdToken(idToken, true);
    if (!decoded.uid || !decoded.email) return null;
    return {
      uid: decoded.uid,
      email: decoded.email.toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' && decoded.name.trim() ? decoded.name.trim() : decoded.email.split('@')[0],
      picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
    };
  } catch {
    return null;
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

/**
 * Spark-quota-optimized Firestore persistence adapter:
 * - Reads all collections ONCE on startup (minimizing daily read consumption).
 * - Tracks per-document SHA-256 hashes in memory so each save() writes ONLY changed/deleted docs.
 * - Uses Firestore WriteBatches (max 400 ops/batch) and supports clean flush on SIGTERM.
 */
export class FirestoreStateSync {
  private readonly ctx: FirebaseAdminContext;
  private docHashes = new Map<string, string>();
  private syncChain: Promise<void> = Promise.resolve();
  private lastSyncedAt: string | null = null;
  private totalWritesThisProcess = 0;

  constructor(ctx: FirebaseAdminContext) {
    this.ctx = ctx;
  }

  public getDiagnostics(): {
    mode: 'firestore';
    projectId: string;
    databaseId: string;
    trackedDocuments: number;
    totalWritesThisProcess: number;
    lastSyncedAt: string | null;
  } {
    return {
      mode: 'firestore',
      projectId: this.ctx.projectId,
      databaseId: this.ctx.databaseId,
      trackedDocuments: this.docHashes.size,
      totalWritesThisProcess: this.totalWritesThisProcess,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  private hashDoc(data: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
  }

  public async loadState(initialState: DatabaseState): Promise<{ state: DatabaseState; hasRemoteData: boolean }> {
    const nextState: DatabaseState = structuredClone(initialState);
    const nextHashes = new Map<string, string>();
    let hasRemoteData = false;

    for (const spec of ARRAY_COLLECTIONS) {
      const snap = await this.ctx.db.collection(spec.collectionName).get();
      if (!snap.empty) {
        hasRemoteData = true;
        const items: unknown[] = [];
        for (const docSnap of snap.docs) {
          const data = docSnap.data();
          items.push(data);
          nextHashes.set(`${spec.collectionName}/${docSnap.id}`, this.hashDoc(data));
        }
        // Sort newest-first where createdAt exists to match in-memory ordering
        items.sort((a, b) => {
          const aTime = typeof (a as Record<string, unknown>)['createdAt'] === 'string'
            ? String((a as Record<string, unknown>)['createdAt'])
            : '';
          const bTime = typeof (b as Record<string, unknown>)['createdAt'] === 'string'
            ? String((b as Record<string, unknown>)['createdAt'])
            : '';
          return bTime.localeCompare(aTime);
        });
        (nextState as unknown as Record<string, unknown>)[spec.stateKey] = items;
      }
    }

    const settingsSnap = await this.ctx.db.collection('platform_meta').doc('settings').get();
    if (settingsSnap.exists) {
      hasRemoteData = true;
      const data = settingsSnap.data() ?? {};
      nextState.settings = { ...initialState.settings, ...(data as Partial<DatabaseState['settings']>) };
      nextHashes.set('platform_meta/settings', this.hashDoc(nextState.settings));
    }

    const idemSnap = await this.ctx.db.collection('platform_meta').doc('idempotency').get();
    if (idemSnap.exists) {
      hasRemoteData = true;
      const raw = idemSnap.data() as { keys?: Record<string, string> } | undefined;
      nextState.idempotencyKeys = raw?.keys && typeof raw.keys === 'object' ? { ...raw.keys } : {};
      nextHashes.set('platform_meta/idempotency', this.hashDoc({ keys: nextState.idempotencyKeys }));
    }

    this.docHashes = nextHashes;
    return { state: nextState, hasRemoteData };
  }

  public enqueueSync(state: DatabaseState): Promise<void> {
    const snapshot = structuredClone(state);
    this.syncChain = this.syncChain
      .then(async () => {
        await this.commitDiff(snapshot);
      })
      .catch((err) => {
        console.error('[ApiGrade Firestore] Erro ao sincronizar alterações com Firestore:', err);
      });
    return this.syncChain;
  }

  public async flush(): Promise<void> {
    await this.syncChain;
  }

  public async commitDiff(state: DatabaseState): Promise<{ writes: number; deletes: number }> {
    const currentHashes = new Map<string, string>();
    const ops: Array<
      | { type: 'set'; collection: string; id: string; data: Record<string, unknown>; hash: string }
      | { type: 'delete'; collection: string; id: string }
    > = [];

    for (const spec of ARRAY_COLLECTIONS) {
      const list = (state as unknown as Record<string, unknown>)[spec.stateKey];
      if (!Array.isArray(list)) continue;
      for (const rawItem of list) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = stripUndefinedDeep(rawItem as Record<string, unknown>);
        const id = String(item[spec.idField] ?? '').trim();
        if (!id) continue;
        const key = `${spec.collectionName}/${id}`;
        const h = this.hashDoc(item);
        currentHashes.set(key, h);
        if (this.docHashes.get(key) !== h) {
          ops.push({ type: 'set', collection: spec.collectionName, id, data: item, hash: h });
        }
      }
    }

    // Platform settings doc
    const settingsDoc = stripUndefinedDeep(state.settings as unknown as Record<string, unknown>);
    const settingsHash = this.hashDoc(settingsDoc);
    currentHashes.set('platform_meta/settings', settingsHash);
    if (this.docHashes.get('platform_meta/settings') !== settingsHash) {
      ops.push({ type: 'set', collection: 'platform_meta', id: 'settings', data: settingsDoc, hash: settingsHash });
    }

    // Compact idempotency keys doc (1 write instead of N docs)
    const idemDoc = stripUndefinedDeep({ keys: state.idempotencyKeys });
    const idemHash = this.hashDoc(idemDoc);
    currentHashes.set('platform_meta/idempotency', idemHash);
    if (this.docHashes.get('platform_meta/idempotency') !== idemHash) {
      ops.push({ type: 'set', collection: 'platform_meta', id: 'idempotency', data: idemDoc, hash: idemHash });
    }

    // Detect deletions
    for (const prevKey of this.docHashes.keys()) {
      if (!currentHashes.has(prevKey)) {
        const slashIdx = prevKey.indexOf('/');
        if (slashIdx > 0) {
          ops.push({
            type: 'delete',
            collection: prevKey.slice(0, slashIdx),
            id: prevKey.slice(slashIdx + 1),
          });
        }
      }
    }

    if (ops.length === 0) {
      return { writes: 0, deletes: 0 };
    }

    let writes = 0;
    let deletes = 0;
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      const batch = this.ctx.db.batch();
      for (const op of chunk) {
        const ref = this.ctx.db.collection(op.collection).doc(op.id);
        if (op.type === 'set') {
          batch.set(ref, op.data, { merge: false });
          writes += 1;
        } else {
          batch.delete(ref);
          deletes += 1;
        }
      }
      await batch.commit();
    }

    this.docHashes = currentHashes;
    this.totalWritesThisProcess += writes + deletes;
    this.lastSyncedAt = new Date().toISOString();
    return { writes, deletes };
  }
}
