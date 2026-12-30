import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, type AppConfig } from './config.ts';

export interface StoredFileMeta {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  provider: 'local' | 's3' | 'r2' | 'gcs';
  createdAt: string;
}

export interface StorageAdapter {
  readonly provider: 'local' | 's3' | 'r2' | 'gcs';
  put(args: {
    ownerId: string;
    filename: string;
    contentType: string;
    data: Buffer;
  }): Promise<StoredFileMeta>;
  get(objectKey: string): Promise<Buffer | null>;
  delete(objectKey: string): Promise<boolean>;
  exists(objectKey: string): Promise<boolean>;
  getSignedDownloadUrl(objectKey: string, expiresInSec?: number): Promise<string | null>;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/json',
  'text/plain',
  'text/csv',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.sh',
  '.bat',
  '.cmd',
  '.ps1',
  '.php',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.html',
  '.htm',
  '.jar',
  '.dll',
  '.so',
]);

export function validateUploadInput(args: {
  filename: string;
  contentType: string;
  sizeBytes: number;
  maxBytes?: number;
}): { ok: true; safeExtension: string; normalizedMime: string } | { ok: false; error: string } {
  const maxBytes = args.maxBytes ?? 5 * 1024 * 1024;
  if (!Number.isFinite(args.sizeBytes) || args.sizeBytes <= 0) {
    return { ok: false, error: 'Ficheiro vazio ou tamanho inválido.' };
  }
  if (args.sizeBytes > maxBytes) {
    return { ok: false, error: `Tamanho excede o limite máximo permitido (${maxBytes} bytes).` };
  }
  const normalizedMime = args.contentType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
    return { ok: false, error: `Tipo de ficheiro não permitido: ${normalizedMime || 'desconhecido'}.` };
  }
  const baseName = path.basename(args.filename || '');
  const ext = path.extname(baseName).toLowerCase();
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Extensão de ficheiro bloqueada por segurança: ${ext}.` };
  }
  const safeExtension = /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '';
  return { ok: true, safeExtension, normalizedMime };
}

export function buildSafeObjectKey(ownerId: string, safeExtension: string): string {
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'anon';
  const id = crypto.randomUUID();
  return `${safeOwner}/${id}${safeExtension}`;
}

function assertObjectKeySafe(objectKey: string): string {
  if (!objectKey || objectKey.includes('\0') || objectKey.includes('..') || objectKey.startsWith('/')) {
    throw new Error('Invalid storage object key.');
  }
  if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(objectKey)) {
    throw new Error('Storage object key format not permitted.');
  }
  return objectKey;
}

export class LocalStorageAdapter implements StorageAdapter {
  public readonly provider = 'local' as const;
  private readonly baseDir: string;
  private readonly maxBytes: number;

  constructor(baseDir?: string, maxBytes = 5 * 1024 * 1024) {
    this.baseDir = path.resolve(baseDir || path.join(process.cwd(), '.apigrade-data', 'uploads'));
    this.maxBytes = maxBytes;
  }

  private resolveSafePath(objectKey: string): string {
    const cleanKey = assertObjectKeySafe(objectKey);
    const resolved = path.resolve(this.baseDir, cleanKey);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Path traversal blocked by storage confinement.');
    }
    return resolved;
  }

  public async put(args: {
    ownerId: string;
    filename: string;
    contentType: string;
    data: Buffer;
  }): Promise<StoredFileMeta> {
    const check = validateUploadInput({
      filename: args.filename,
      contentType: args.contentType,
      sizeBytes: args.data.byteLength,
      maxBytes: this.maxBytes,
    });
    if (!check.ok) throw new Error(check.error);
    const objectKey = buildSafeObjectKey(args.ownerId, check.safeExtension);
    const targetPath = this.resolveSafePath(objectKey);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(targetPath, args.data, { mode: 0o600 });
    return {
      objectKey,
      contentType: check.normalizedMime,
      sizeBytes: args.data.byteLength,
      sha256: crypto.createHash('sha256').update(args.data).digest('hex'),
      provider: 'local',
      createdAt: new Date().toISOString(),
    };
  }

  public async get(objectKey: string): Promise<Buffer | null> {
    const targetPath = this.resolveSafePath(objectKey);
    if (!fs.existsSync(targetPath)) return null;
    return fs.readFileSync(targetPath);
  }

  public async delete(objectKey: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(objectKey);
    if (!fs.existsSync(targetPath)) return false;
    fs.unlinkSync(targetPath);
    return true;
  }

  public async exists(objectKey: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(objectKey);
    return fs.existsSync(targetPath);
  }

  public async getSignedDownloadUrl(_objectKey: string): Promise<string | null> {
    // Local private files must be streamed via an authenticated backend route.
    return null;
  }
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export class S3CompatibleStorageAdapter implements StorageAdapter {
  public readonly provider: 's3' | 'r2' | 'gcs';
  private readonly bucket: string;
  private readonly endpoint: string;
  private readonly region: string;
  private readonly accessKey: string;
  private readonly secretKey: string;
  private readonly maxBytes: number;

  constructor(args: {
    provider: 's3' | 'r2' | 'gcs';
    bucket: string;
    endpoint?: string;
    region?: string;
    accessKey: string;
    secretKey: string;
    maxBytes?: number;
  }) {
    this.provider = args.provider;
    this.bucket = args.bucket;
    this.region = args.region || (args.provider === 'r2' ? 'auto' : 'us-east-1');
    this.endpoint = (
      args.endpoint ||
      (args.provider === 'gcs'
        ? 'https://storage.googleapis.com'
        : `https://s3.${this.region}.amazonaws.com`)
    ).replace(/\/+$/, '');
    this.accessKey = args.accessKey;
    this.secretKey = args.secretKey;
    this.maxBytes = args.maxBytes ?? 5 * 1024 * 1024;
  }

  private getObjectUrl(objectKey: string): URL {
    const cleanKey = assertObjectKeySafe(objectKey);
    return new URL(`${this.endpoint}/${encodeRfc3986(this.bucket)}/${cleanKey.split('/').map(encodeRfc3986).join('/')}`);
  }

  private signHeaders(method: string, url: URL, payloadHash: string, extraHeaders: Record<string, string> = {}) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k] ?? headers[Object.keys(headers).find((h) => h.toLowerCase() === k)!]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    headers['authorization'] = `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return headers;
  }

  public async put(args: {
    ownerId: string;
    filename: string;
    contentType: string;
    data: Buffer;
  }): Promise<StoredFileMeta> {
    const check = validateUploadInput({
      filename: args.filename,
      contentType: args.contentType,
      sizeBytes: args.data.byteLength,
      maxBytes: this.maxBytes,
    });
    if (!check.ok) throw new Error(check.error);

    const objectKey = buildSafeObjectKey(args.ownerId, check.safeExtension);
    const url = this.getObjectUrl(objectKey);
    const hash = sha256Hex(args.data);
    const headers = this.signHeaders('PUT', url, hash, { 'content-type': check.normalizedMime });
    const res = await fetch(url.toString(), {
      method: 'PUT',
      headers,
      body: new Uint8Array(args.data),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Falha ao gravar ficheiro no storage ${this.provider} (HTTP ${res.status}).`);
    }
    return {
      objectKey,
      contentType: check.normalizedMime,
      sizeBytes: args.data.byteLength,
      sha256: hash,
      provider: this.provider,
      createdAt: new Date().toISOString(),
    };
  }

  public async get(objectKey: string): Promise<Buffer | null> {
    const url = this.getObjectUrl(objectKey);
    const headers = this.signHeaders('GET', url, sha256Hex(''));
    const res = await fetch(url.toString(), { method: 'GET', headers, signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Falha ao ler ficheiro no storage ${this.provider} (HTTP ${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  }

  public async delete(objectKey: string): Promise<boolean> {
    const url = this.getObjectUrl(objectKey);
    const headers = this.signHeaders('DELETE', url, sha256Hex(''));
    const res = await fetch(url.toString(), { method: 'DELETE', headers, signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`Falha ao remover ficheiro no storage ${this.provider} (HTTP ${res.status}).`);
    return true;
  }

  public async exists(objectKey: string): Promise<boolean> {
    const url = this.getObjectUrl(objectKey);
    const headers = this.signHeaders('HEAD', url, sha256Hex(''));
    const res = await fetch(url.toString(), { method: 'HEAD', headers, signal: AbortSignal.timeout(10_000) });
    return res.ok;
  }

  public async getSignedDownloadUrl(objectKey: string, expiresInSec = 300): Promise<string> {
    const url = this.getObjectUrl(objectKey);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const boundedExpiry = Math.max(30, Math.min(3600, Math.floor(expiresInSec)));

    const query: Array<[string, string]> = [
      ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
      ['X-Amz-Credential', `${this.accessKey}/${credentialScope}`],
      ['X-Amz-Date', amzDate],
      ['X-Amz-Expires', String(boundedExpiry)],
      ['X-Amz-SignedHeaders', 'host'],
    ];
    query.sort((a, b) => a[0].localeCompare(b[0]));
    const canonicalQuery = query.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join('&');
    const canonicalRequest = ['GET', url.pathname, canonicalQuery, `host:${url.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }
}

export function createStorageAdapter(cfg: AppConfig = loadConfig()): StorageAdapter {
  if (cfg.storageProvider === 'local') {
    return new LocalStorageAdapter(cfg.storageLocalDir || undefined, cfg.maxUploadBytes);
  }
  if (!cfg.storageBucket || !cfg.storageAccessKey || !cfg.storageSecretKey) {
    throw new Error(
      `Storage provider "${cfg.storageProvider}" requer STORAGE_BUCKET, STORAGE_ACCESS_KEY e STORAGE_SECRET_KEY.`
    );
  }
  return new S3CompatibleStorageAdapter({
    provider: cfg.storageProvider,
    bucket: cfg.storageBucket,
    endpoint: cfg.storageEndpoint || undefined,
    region: cfg.storageRegion,
    accessKey: cfg.storageAccessKey,
    secretKey: cfg.storageSecretKey,
    maxBytes: cfg.maxUploadBytes,
  });
}
