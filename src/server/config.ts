export type AppEnvironment = 'development' | 'test' | 'production';
export type PersistenceMode = 'auto' | 'postgres' | 'local_json';
export type StorageProvider = 'local' | 's3' | 'r2' | 'gcs';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface AppConfig {
  appEnv: AppEnvironment;
  nodeEnv: string;
  isProduction: boolean;
  isTest: boolean;
  port: number;
  appUrl: string;
  apiBaseUrl: string;
  publicWebhookOrigin: string;
  allowedOrigins: string[];
  persistenceMode: PersistenceMode;
  effectivePersistence: 'postgres' | 'local_json';
  databaseUrl: string;
  directUrl: string;
  sessionSecret: string;
  betterAuthSecret: string;
  betterAuthUrl: string;
  encryptionKey: string;
  encryptionKeysPrevious: string[];
  allowEphemeralKey: boolean;
  requireEncryptionKey: boolean;
  allowLocalJsonInProduction: boolean;
  cronSecret: string;
  redisUrl: string;
  storageProvider: StorageProvider;
  storageBucket: string;
  storageEndpoint: string;
  storageRegion: string;
  storageAccessKey: string;
  storageSecretKey: string;
  storageLocalDir: string;
  maxUploadBytes: number;
  neonRealtimeUrl: string;
  neonRealtimeSecret: string;
  logLevel: LogLevel;
  requestTimeoutMs: number;
  runtimeTarget: 'node' | 'vercel' | 'cloudflare' | 'cloudrun' | 'docker';
}

export interface ConfigValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

function parseAppEnv(env: NodeJS.ProcessEnv): AppEnvironment {
  const raw = (env['APP_ENV'] || env['NODE_ENV'] || 'development').trim().toLowerCase();
  if (raw === 'production' || raw === 'prod') return 'production';
  if (raw === 'test') return 'test';
  return 'development';
}

function parsePersistenceMode(env: NodeJS.ProcessEnv): PersistenceMode {
  const raw = (env['PERSISTENCE_MODE'] || 'auto').trim().toLowerCase();
  if (raw === 'postgres' || raw === 'postgresql' || raw === 'neon') return 'postgres';
  if (raw === 'local_json' || raw === 'local' || raw === 'json') return 'local_json';
  return 'auto';
}

function parseStorageProvider(env: NodeJS.ProcessEnv): StorageProvider {
  const raw = (env['STORAGE_PROVIDER'] || '').trim().toLowerCase();
  if (raw === 's3' || raw === 'r2' || raw === 'gcs' || raw === 'local') return raw;
  // Auto-detect Neon Object Storage / AWS-standard S3 credentials when STORAGE_PROVIDER is unset
  if (
    env['AWS_ENDPOINT_URL_S3']?.trim() &&
    env['AWS_ACCESS_KEY_ID']?.trim() &&
    env['AWS_SECRET_ACCESS_KEY']?.trim()
  ) {
    return 's3';
  }
  return 'local';
}

function parseLogLevel(env: NodeJS.ProcessEnv, isProd: boolean): LogLevel {
  const raw = (env['LOG_LEVEL'] || (isProd ? 'info' : 'info')).trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' || raw === 'silent') {
    return raw;
  }
  return 'info';
}

function detectRuntimeTarget(env: NodeJS.ProcessEnv): AppConfig['runtimeTarget'] {
  if (env['VERCEL']) return 'vercel';
  if (env['CF_PAGES'] || env['CLOUDFLARE_WORKERS']) return 'cloudflare';
  if (env['K_SERVICE']) return 'cloudrun';
  if (env['DOCKER_CONTAINER']) return 'docker';
  return 'node';
}

function cleanUrl(value: string | undefined): string {
  const trimmed = (value ?? '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('MY_APP_URL')) return '';
  return trimmed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const appEnv = parseAppEnv(env);
  const isProduction = appEnv === 'production';
  const isTest = appEnv === 'test';
  const databaseUrl = (env['DATABASE_URL'] ?? '').trim();
  const directUrl = (env['DIRECT_URL'] || env['DATABASE_URL_UNPOOLED'] || '').trim();
  const hasPostgres =
    databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://');

  const persistenceMode = parsePersistenceMode(env);
  const effectivePersistence: 'postgres' | 'local_json' =
    persistenceMode === 'postgres'
      ? 'postgres'
      : persistenceMode === 'local_json'
      ? 'local_json'
      : hasPostgres
      ? 'postgres'
      : 'local_json';

  const appUrl = cleanUrl(env['APP_URL']);
  const apiBaseUrl = cleanUrl(env['API_BASE_URL']) || appUrl;
  const publicWebhookOrigin = cleanUrl(env['PUBLIC_WEBHOOK_ORIGIN']) || apiBaseUrl || appUrl;

  const allowedSet = new Set<string>();
  for (const entry of (env['ALLOWED_ORIGINS'] ?? '').split(',')) {
    const cleaned = cleanUrl(entry);
    if (cleaned) allowedSet.add(cleaned);
  }
  if (appUrl && /^https?:\/\//i.test(appUrl)) allowedSet.add(appUrl);
  if (env['VERCEL_URL']) {
    allowedSet.add(`https://${env['VERCEL_URL'].trim().replace(/\/+$/, '')}`);
  }

  const parsedPort = Number(env['PORT']);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;

  const parsedUpload = Number(env['MAX_UPLOAD_BYTES']);
  const maxUploadBytes =
    Number.isFinite(parsedUpload) && parsedUpload > 0 ? Math.floor(parsedUpload) : 5 * 1024 * 1024;

  const parsedTimeout = Number(env['REQUEST_TIMEOUT_MS']);
  const requestTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 ? Math.floor(parsedTimeout) : 8000;

  return {
    appEnv,
    nodeEnv: env['NODE_ENV'] || appEnv,
    isProduction,
    isTest,
    port,
    appUrl,
    apiBaseUrl,
    publicWebhookOrigin,
    allowedOrigins: Array.from(allowedSet),
    persistenceMode,
    effectivePersistence,
    databaseUrl,
    directUrl,
    sessionSecret: (env['SESSION_SECRET'] ?? '').trim(),
    betterAuthSecret: (env['BETTER_AUTH_SECRET'] ?? '').trim(),
    betterAuthUrl: cleanUrl(env['BETTER_AUTH_URL']) || appUrl,
    encryptionKey: (env['APIGRADE_ENCRYPTION_KEY'] ?? '').trim(),
    encryptionKeysPrevious: (env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 16),
    allowEphemeralKey: env['APIGRADE_ALLOW_EPHEMERAL_KEY'] === 'true',
    requireEncryptionKey: env['APIGRADE_REQUIRE_ENCRYPTION_KEY'] === 'true',
    allowLocalJsonInProduction: env['ALLOW_LOCAL_JSON_IN_PRODUCTION'] === 'true',
    cronSecret: (env['CRON_SECRET'] ?? '').trim(),
    redisUrl: (env['REDIS_URL'] ?? '').trim(),
    storageProvider: parseStorageProvider(env),
    storageBucket:
      (env['STORAGE_BUCKET'] ?? '').trim() ||
      (env['AWS_ENDPOINT_URL_S3']?.trim() ? 'uploads' : ''),
    storageEndpoint: cleanUrl(env['STORAGE_ENDPOINT'] || env['AWS_ENDPOINT_URL_S3']),
    storageRegion:
      (env['STORAGE_REGION'] || env['AWS_REGION'] || 'auto').trim() || 'auto',
    storageAccessKey: (env['STORAGE_ACCESS_KEY'] || env['AWS_ACCESS_KEY_ID'] || '').trim(),
    storageSecretKey: (env['STORAGE_SECRET_KEY'] || env['AWS_SECRET_ACCESS_KEY'] || '').trim(),
    storageLocalDir: (env['STORAGE_LOCAL_DIR'] ?? '').trim(),
    maxUploadBytes,
    neonRealtimeUrl: cleanUrl(env['NEON_REALTIME_URL']),
    neonRealtimeSecret: (env['NEON_REALTIME_SECRET'] ?? '').trim(),
    logLevel: parseLogLevel(env, isProduction),
    requestTimeoutMs,
    runtimeTarget: detectRuntimeTarget(env),
  };
}

export function validateConfig(cfg: AppConfig = loadConfig()): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (cfg.isProduction) {
    if (cfg.encryptionKey.length < 32) {
      if (cfg.requireEncryptionKey && !cfg.allowEphemeralKey) {
        errors.push(
          'APIGRADE_ENCRYPTION_KEY is mandatory when APIGRADE_REQUIRE_ENCRYPTION_KEY=true and must be at least 32 characters.'
        );
      } else {
        warnings.push(
          'APIGRADE_ENCRYPTION_KEY is not configured in production; using an ephemeral in-memory session key until a >= 32 char secret is set.'
        );
      }
    }
    if (cfg.persistenceMode === 'local_json') {
      if (cfg.allowLocalJsonInProduction) {
        warnings.push(
          'PERSISTENCE_MODE=local_json is enabled in production via ALLOW_LOCAL_JSON_IN_PRODUCTION=true (ephemeral on serverless/containers).'
        );
      } else {
        errors.push(
          'PERSISTENCE_MODE=local_json is not allowed in production. Configure PostgreSQL (DATABASE_URL) or explicitly set ALLOW_LOCAL_JSON_IN_PRODUCTION=true for isolated preview testing.'
        );
      }
    }
    if (cfg.effectivePersistence === 'local_json' && cfg.persistenceMode === 'auto') {
      warnings.push(
        'DATABASE_URL is not configured in production; falling back to temporary local storage until Neon PostgreSQL DATABASE_URL is added.'
      );
    }
    if (cfg.appUrl && !cfg.appUrl.startsWith('https://')) {
      warnings.push('APP_URL does not use HTTPS in production.');
    }
  }

  if (cfg.persistenceMode === 'postgres') {
    const validDbUrl =
      cfg.databaseUrl.startsWith('postgres://') || cfg.databaseUrl.startsWith('postgresql://');
    if (!validDbUrl) {
      errors.push(
        'PERSISTENCE_MODE=postgres requires a valid DATABASE_URL starting with postgres:// or postgresql://.'
      );
    }
  }

  if (cfg.betterAuthSecret && cfg.betterAuthSecret.length < 32) {
    errors.push('BETTER_AUTH_SECRET must be at least 32 characters when configured.');
  }

  if (cfg.sessionSecret && cfg.sessionSecret.length < 32) {
    errors.push('SESSION_SECRET must be at least 32 characters when configured.');
  }

  if (cfg.cronSecret && cfg.cronSecret.length < 16) {
    errors.push('CRON_SECRET must be at least 16 characters when configured.');
  }

  if (cfg.storageProvider === 's3' || cfg.storageProvider === 'r2') {
    if (!cfg.storageBucket || !cfg.storageAccessKey || !cfg.storageSecretKey) {
      errors.push(
        `STORAGE_PROVIDER=${cfg.storageProvider} requires STORAGE_BUCKET, STORAGE_ACCESS_KEY, and STORAGE_SECRET_KEY.`
      );
    }
    if (cfg.storageProvider === 'r2' && !cfg.storageEndpoint) {
      errors.push('STORAGE_PROVIDER=r2 requires STORAGE_ENDPOINT (Cloudflare R2 S3 endpoint URL).');
    }
  }

  if (cfg.storageProvider === 'gcs' && !cfg.storageBucket) {
    errors.push('STORAGE_PROVIDER=gcs requires STORAGE_BUCKET.');
  }

  for (const labelAndUrl of [
    ['APP_URL', cfg.appUrl],
    ['API_BASE_URL', cfg.apiBaseUrl],
    ['PUBLIC_WEBHOOK_ORIGIN', cfg.publicWebhookOrigin],
    ['BETTER_AUTH_URL', cfg.betterAuthUrl],
  ] as const) {
    const [label, value] = labelAndUrl;
    if (value) {
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          errors.push(`${label} must use http:// or https://.`);
        }
      } catch {
        errors.push(`${label} is not a valid URL.`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

export function assertConfigValid(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cfg = loadConfig(env);
  const result = validateConfig(cfg);
  for (const warning of result.warnings) {
    console.warn(`[ApiGrade Config] ${warning}`);
  }
  if (!result.ok) {
    throw new Error(`Invalid ApiGrade configuration:\n- ${result.errors.join('\n- ')}`);
  }
  return cfg;
}
