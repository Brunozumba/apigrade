import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

let cachedKey: Buffer | null = null;
let cachedKeyMode: 'configured' | 'ephemeral_dev' | null = null;
let warnedEphemeral = false;

export function resetEncryptionKeyCacheForTests(): void {
  cachedKey = null;
  cachedKeyMode = null;
  warnedEphemeral = false;
}

export function getEncryptionKeyStatus(): {
  configured: boolean;
  mode: 'configured' | 'ephemeral_dev';
  minLengthMet: boolean;
  previousKeysCount: number;
} {
  const envKey = process.env['APIGRADE_ENCRYPTION_KEY']?.trim() ?? '';
  const isProd = process.env['NODE_ENV'] === 'production';
  const minLen = isProd ? 32 : 16;
  const configured = envKey.length >= minLen;
  const previousKeysCount = getPreviousEncryptionKeys().length;
  return {
    configured,
    mode: configured ? 'configured' : 'ephemeral_dev',
    minLengthMet: configured,
    previousKeysCount,
  };
}

function getPreviousEncryptionKeys(): Buffer[] {
  const raw = process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'] ?? '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 16)
    .map((s) => crypto.createHash('sha256').update(s).digest());
}

export function assertEncryptionKeyReady(options?: { strict?: boolean }): void {
  const isProduction = process.env['NODE_ENV'] === 'production';
  const allowEphemeral = !isProduction && process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'] === 'true';
  const strict =
    isProduction ||
    (options?.strict ?? (process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'] === 'true' && !allowEphemeral));
  const envKey = process.env['APIGRADE_ENCRYPTION_KEY']?.trim() ?? '';
  if (strict && envKey.length < 32) {
    throw new Error(
      'APIGRADE_ENCRYPTION_KEY é obrigatória quando APIGRADE_REQUIRE_ENCRYPTION_KEY=true e deve ter pelo menos 32 caracteres. Configure-a no Secret Manager / Secrets antes de iniciar.'
    );
  }
  getEncryptionKey();
}

function getEncryptionKey(): Buffer {
  const isProd = process.env['NODE_ENV'] === 'production';
  const allowEphemeral = !isProd && process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'] === 'true';
  const strict = isProd || (process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'] === 'true' && !allowEphemeral);
  const envKey = process.env['APIGRADE_ENCRYPTION_KEY']?.trim() ?? '';
  const minLen = isProd ? 32 : 16;

  if (envKey.length >= minLen) {
    const derived = crypto.createHash('sha256').update(envKey).digest();
    if (!cachedKey || cachedKeyMode !== 'configured' || !cachedKey.equals(derived)) {
      cachedKey = derived;
      cachedKeyMode = 'configured';
    }
    return cachedKey;
  }

  if (strict) {
    throw new Error(
      'APIGRADE_ENCRYPTION_KEY ausente ou demasiado curta (< 32 caracteres) em ambiente de produção.'
    );
  }

  if (!cachedKey) {
    // Ephemeral fallback ONLY for local development / test harnesses
    cachedKey = crypto.randomBytes(32);
    cachedKeyMode = 'ephemeral_dev';
    if (!warnedEphemeral) {
      warnedEphemeral = true;
      console.warn(
        '[ApiGrade Security] APIGRADE_ENCRYPTION_KEY não configurada no ambiente actual. A usar chave temporária de sessão (configure APIGRADE_ENCRYPTION_KEY com >= 32 caracteres para persistência de segredos entre reinícios).'
      );
    }
  }
  return cachedKey;
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptWithKey(key: Buffer, iv: Buffer, tag: Buffer, data: Buffer): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');

  const candidateKeys = [getEncryptionKey(), ...getPreviousEncryptionKeys()];
  let lastError: unknown = null;
  for (const key of candidateKeys) {
    try {
      return decryptWithKey(key, iv, tag, data);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Failed to decrypt secret with configured keys.');
}

export function reencryptSecret(ciphertext: string): { ciphertext: string; rotated: boolean } {
  if (!ciphertext) return { ciphertext: '', rotated: false };
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  try {
    decryptWithKey(getEncryptionKey(), iv, tag, data);
    return { ciphertext, rotated: false };
  } catch {
    const plaintext = decryptSecret(ciphertext);
    return { ciphertext: encryptSecret(plaintext), rotated: true };
  }
}

export function canDecryptSecret(ciphertext: string): boolean {
  if (!ciphertext) return true;
  try {
    decryptSecret(ciphertext);
    return true;
  } catch {
    return false;
  }
}

export function maskSecretHint(secret: string): string {
  if (!secret) return 'Não configurada';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 4)}••••${secret.slice(-3)}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function verifyTokenHash(rawToken: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashToken(rawToken), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function generatePrefixedKey(
  prefix: 'ag_live' | 'ag_api' | 'ag_int' | 'intsec' | 'whsec' | 'int_wh' | 'ing'
): {
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
} {
  const random = crypto.randomBytes(24).toString('base64url');
  const rawKey = `${prefix}_${random}`;
  return {
    rawKey,
    keyHash: hashToken(rawKey),
    keyPrefix: `${rawKey.slice(0, prefix.length + 7)}...`,
  };
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function signHmacPayload(
  secret: string,
  payloadString: string,
  timestampSec = Math.floor(Date.now() / 1000)
): { signatureHeader: string; timestamp: number; digest: string } {
  const signedPayload = `${timestampSec}.${payloadString}`;
  const digest = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return {
    signatureHeader: `t=${timestampSec},v1=${digest}`,
    timestamp: timestampSec,
    digest,
  };
}

function parseWebhookTimestamp(rawValue: string): { valid: true; raw: string; sec: number } | { valid: false } {
  const raw = rawValue.trim();
  if (!raw) return { valid: false };

  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return { valid: false };
    // >= 1e12 unambiguously indicates Unix epoch milliseconds (dates >= 2001-09-09)
    const sec = num >= 1e12 ? Math.floor(num / 1000) : Math.floor(num);
    return { valid: true, raw, sec };
  }

  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs) || parsedMs <= 0) {
    return { valid: false };
  }
  return { valid: true, raw, sec: Math.floor(parsedMs / 1000) };
}

export const DEFAULT_WEBHOOK_MAX_SKEW_SEC = 300; // 5-minute replay protection tolerance

function decodeHmacDigest(rawDigest: string): { buf: Buffer; kind: 'hex' | 'base64' } | null {
  const clean = rawDigest.trim();
  if (!clean) return null;
  if (/^[a-f0-9]{64}$/i.test(clean)) {
    const buf = Buffer.from(clean, 'hex');
    return buf.length === 32 ? { buf, kind: 'hex' } : null;
  }
  // Support standard or URL-safe Base64 SHA-256 digests (32 bytes = 43-44 chars)
  if (/^[A-Za-z0-9+/=_-]{43,44}$/.test(clean)) {
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(normalized, 'base64');
    return buf.length === 32 ? { buf, kind: 'base64' } : null;
  }
  return null;
}

export function verifyHmacSignature(
  secret: string,
  payloadString: string,
  signatureHeader: string,
  maxSkewSec = DEFAULT_WEBHOOK_MAX_SKEW_SEC,
  nowSec = Math.floor(Date.now() / 1000),
  timestampHeader?: string,
  webhookIdHeader?: string
): { valid: boolean; reason?: string; digestKind?: 'hex' | 'base64' | 'invalid' } {
  const cleanSecret = secret.trim();
  if (!cleanSecret) return { valid: false, reason: 'Segredo HMAC não configurado.' };
  if (!signatureHeader) return { valid: false, reason: 'Assinatura HMAC ausente.' };

  const parts: Record<string, string> = {};
  const digestCandidates: string[] = [];

  for (const segment of signatureHeader.split(',')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (key && val) {
        parts[key] = val;
        if (key === 'v1' || key === 'sha256' || key === 'hmac-sha256' || key === 'sig') {
          digestCandidates.push(val);
        }
      }
    }
  }

  // Support Svix / Standard Webhooks space-separated format: `v1,<base64> v1,<base64>`
  for (const token of signatureHeader.trim().split(/\s+/)) {
    const cleanTok = token.trim();
    if (!cleanTok) continue;
    const svixMatch = /^v1,([A-Za-z0-9+/=_-]{43,44})$/i.exec(cleanTok);
    if (svixMatch) {
      digestCandidates.push(svixMatch[1]);
      continue;
    }
    const kvMatch = /^(?:v1|sha256|hmac-sha256|sig)=([A-Za-z0-9+/=_-]+)$/i.exec(cleanTok);
    if (kvMatch) {
      digestCandidates.push(kvMatch[1]);
    }
  }

  if (digestCandidates.length === 0) {
    const fallback = signatureHeader
      .trim()
      .replace(/^(?:hmac-)?sha256=/i, '')
      .replace(/^v1,/i, '')
      .trim();
    if (fallback) digestCandidates.push(fallback);
  }

  const rawTimestampValue = parts['t'] || timestampHeader?.trim() || '';
  const hasTimestamp = Boolean(rawTimestampValue);
  let parsedTimestamp: { valid: true; raw: string; sec: number } | null = null;
  if (hasTimestamp) {
    const parsed = parseWebhookTimestamp(rawTimestampValue);
    if (!parsed.valid) {
      return {
        valid: false,
        reason: 'Timestamp inválido (formato não reconhecido — protecção contra replay attack).',
      };
    }
    if (Math.abs(nowSec - parsed.sec) > maxSkewSec) {
      return {
        valid: false,
        reason: `Timestamp expirado (diferença superior ao limite de segurança de ${Math.round(maxSkewSec / 60)} min — protecção contra replay attack).`,
      };
    }
    parsedTimestamp = parsed;
  }

  const decodedDigests = Array.from(new Set(digestCandidates))
    .map((candidate) => decodeHmacDigest(candidate))
    .filter((d): d is { buf: Buffer; kind: 'hex' | 'base64' } => d !== null);

  if (decodedDigests.length === 0) {
    return { valid: false, reason: 'Formato de assinatura HMAC inválido.', digestKind: 'invalid' };
  }

  const cleanWebhookId = webhookIdHeader?.trim() || '';
  const candidateSet = new Set<string>([payloadString]);
  if (parsedTimestamp) {
    candidateSet.add(`${parsedTimestamp.raw}.${payloadString}`);
    candidateSet.add(`${parsedTimestamp.sec}.${payloadString}`);
    candidateSet.add(`${parsedTimestamp.raw}:${payloadString}`);
    candidateSet.add(`${parsedTimestamp.sec}:${payloadString}`);
    candidateSet.add(`${parsedTimestamp.raw}\n${payloadString}`);
    candidateSet.add(`${parsedTimestamp.sec}\n${payloadString}`);
    candidateSet.add(`${parsedTimestamp.raw}${payloadString}`);
    candidateSet.add(`${payloadString}.${parsedTimestamp.raw}`);
    candidateSet.add(`${payloadString}.${parsedTimestamp.sec}`);
    if (cleanWebhookId) {
      candidateSet.add(`${cleanWebhookId}.${parsedTimestamp.raw}.${payloadString}`);
      candidateSet.add(`${cleanWebhookId}.${parsedTimestamp.sec}.${payloadString}`);
    }
  } else if (cleanWebhookId) {
    candidateSet.add(`${cleanWebhookId}.${payloadString}`);
  }

  const signedPayloads = Array.from(candidateSet);
  const expectedBuffers = signedPayloads.map((signedPayload) =>
    crypto.createHmac('sha256', cleanSecret).update(signedPayload).digest()
  );

  for (const decoded of decodedDigests) {
    const matched = expectedBuffers.some(
      (expectedBuf) => decoded.buf.length === expectedBuf.length && crypto.timingSafeEqual(decoded.buf, expectedBuf)
    );
    if (matched) {
      return { valid: true, digestKind: decoded.kind };
    }
  }
  return { valid: false, reason: 'Assinatura HMAC não corresponde.', digestKind: decodedDigests[0].kind };
}

// RFC 6238 TOTP (Base32)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function generateTotpCode(secret: string, timeMs = Date.now(), stepSec = 30): string {
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);
  const key = base32Decode(secret);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string, timeMs = Date.now()): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, timeMs + offset * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export function buildTotpUri(secret: string, email: string, issuer = 'ApiGrade'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryCodes(count = 10): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += RECOVERY_CODE_ALPHABET[bytes[j] % RECOVERY_CODE_ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    codes.push(formatted);
    hashes.push(hashRecoveryCode(formatted));
  }
  return { codes, hashes };
}

export function hashRecoveryCode(code: string): string {
  return hashToken(`recovery:${normalizeRecoveryCode(code)}`);
}

export function consumeRecoveryCode(
  code: string,
  storedHashes: string[] | undefined
): { matched: boolean; remainingHashes: string[] } {
  if (!Array.isArray(storedHashes) || storedHashes.length === 0) {
    return { matched: false, remainingHashes: storedHashes ?? [] };
  }
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length < 8) {
    return { matched: false, remainingHashes: storedHashes };
  }
  const candidate = Buffer.from(hashToken(`recovery:${normalized}`), 'hex');
  let matchedIdx = -1;
  for (let i = 0; i < storedHashes.length; i += 1) {
    const expected = Buffer.from(storedHashes[i], 'hex');
    if (candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)) {
      matchedIdx = i;
      break;
    }
  }
  if (matchedIdx === -1) {
    return { matched: false, remainingHashes: storedHashes };
  }
  return {
    matched: true,
    remainingHashes: storedHashes.filter((_, idx) => idx !== matchedIdx),
  };
}

// SSRF Protection
function parseHexMappedIpv4(lowerIpv6: string): string | null {
  const match = lowerIpv6.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!match) return null;
  const hi = parseInt(match[1], 16);
  const lo = parseInt(match[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase();
  const hexMapped = parseHexMappedIpv4(trimmed);
  const normalized = hexMapped ?? trimmed.replace(/^::ffff:/i, '');
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (trimmed === '::1' || trimmed === '::') return true;
    if (trimmed.startsWith('fc') || trimmed.startsWith('fd')) return true;
    if (trimmed.startsWith('ff')) return true;
    if (
      trimmed.startsWith('fe8') ||
      trimmed.startsWith('fe9') ||
      trimmed.startsWith('fea') ||
      trimmed.startsWith('feb')
    ) {
      return true;
    }
    if (trimmed.startsWith('2001:db8:')) return true;
    return false;
  }
  return true;
}

export function validateExternalUrl(
  rawUrl: string,
  options: { requireHttps?: boolean } = {}
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'URL inválido.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Apenas protocolos HTTP/HTTPS são permitidos.' };
  }
  if (options.requireHttps && parsed.protocol !== 'https:') {
    return { ok: false, error: 'HTTPS é obrigatório para este destino.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credenciais embutidas no URL não são permitidas.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  const blockedHosts = new Set([
    'localhost',
    'localhost.localdomain',
    'ip6-localhost',
    'metadata.google.internal',
    'metadata',
    '169.254.169.254',
    '0.0.0.0',
  ]);
  if (
    blockedHosts.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    return { ok: false, error: 'Acesso a endereços internos ou locais bloqueado (protecção SSRF).' };
  }
  const bareHost = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) && isPrivateOrReservedIp(bareHost)) {
    return { ok: false, error: 'Acesso a IPs privados ou reservados bloqueado (protecção SSRF).' };
  }
  return { ok: true, url: parsed };
}

export async function validateExternalUrlWithDns(
  rawUrl: string,
  options: { requireHttps?: boolean } = {}
): Promise<{ ok: true; url: URL; resolvedIps: string[] } | { ok: false; error: string }> {
  const staticCheck = validateExternalUrl(rawUrl, options);
  if (!staticCheck.ok) return staticCheck;
  const bareHost = staticCheck.url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost)) {
    return { ok: true, url: staticCheck.url, resolvedIps: [bareHost] };
  }
  try {
    const addresses = await dns.lookup(bareHost, { all: true });
    if (!addresses.length) {
      return {
        ok: false,
        error: 'O domínio de destino não resolveu nenhum endereço IP público (protecção SSRF).',
      };
    }
    const resolvedIps: string[] = [];
    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address)) {
        return {
          ok: false,
          error: 'O domínio resolve para um endereço IP privado ou interno (protecção SSRF).',
        };
      }
      resolvedIps.push(addr.address);
    }
    return { ok: true, url: staticCheck.url, resolvedIps };
  } catch {
    return {
      ok: false,
      error: 'Falha na resolução DNS do domínio de destino (bloqueio preventivo SSRF).',
    };
  }
}

export async function safeExternalFetch(
  rawUrl: string,
  init: RequestInit,
  options: {
    requireHttps?: boolean;
    maxRedirects?: number;
    fetchImpl?: typeof fetch;
    validateUrlFn?: typeof validateExternalUrlWithDns;
  } = {}
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  const fetchImpl = options.fetchImpl ?? fetch;
  const validateFn = options.validateUrlFn ?? validateExternalUrlWithDns;

  let currentUrl = rawUrl;
  let currentInit: RequestInit = { ...init, redirect: 'manual' };

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validateFn(currentUrl, { requireHttps: options.requireHttps });
    if (!check.ok) {
      throw new Error(check.error);
    }
    const res = await fetchImpl(check.url.toString(), currentInit);
    const isRedirect = res.status >= 300 && res.status < 400;
    const location = res.headers.get('location');
    if (!isRedirect || !location || maxRedirects === 0) {
      return res;
    }
    if (hop === maxRedirects) {
      throw new Error('Limite máximo de redireccionamentos HTTP excedido (protecção SSRF).');
    }
    const nextUrl = new URL(location, check.url).toString();
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentInit.method === 'POST')) {
      currentInit = { ...currentInit, method: 'GET', body: undefined };
    }
    currentUrl = nextUrl;
  }

  throw new Error('Limite máximo de redireccionamentos HTTP excedido (protecção SSRF).');
}

const SENSITIVE_KEY_PATTERN =
  /(authorization|api[-_]?key|x-apigrade-key|token|secret|password|passwd|cookie|set-cookie|credential|private[-_]?key|bearer|signature)/i;

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    result[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : v;
  }
  return result;
}

export function redactSensitiveData(input: unknown, depth = 0): unknown {
  if (depth > 8 || input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[REDACTED]');
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return input;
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
