import crypto from 'node:crypto';
import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { getDb } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import { assertEncryptionKeyReady, decryptSecret, encryptSecret, getEncryptionKeyStatus, validateExternalUrl } from './crypto.ts';

export type PaymentMethodCode = 'mcx_express' | 'bank_reference';
export type PaymentEnvironment = 'production' | 'test';
export type NormalizedPaymentStatus = 'processing' | 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';

export interface PaymentSettlementInput {
  iban?: string;
  beneficiaryName?: string;
  beneficiaryNif?: string;
  merchantDirectAmountAoa?: number;
  platformFeeAmountAoa?: number;
}

export interface CreatePaymentInput {
  integrationId: string;
  ownerId: string;
  environment: PaymentEnvironment;
  idempotencyKey: string;
  merchantReferenceId: string;
  reference?: string;
  amountAoa: number;
  methodCode: PaymentMethodCode;
  productName: string;
  customerPhone: string;
  customerName?: string;
  customerNif?: string;
  settlement?: PaymentSettlementInput;
  callbackUrl?: string;
  callbackSecret?: string;
}

export interface ProviderCreateResult {
  ok: boolean;
  providerCode: string;
  providerTransactionId?: string;
  status: NormalizedPaymentStatus;
  invoiceUrl?: string;
  entityCode?: string;
  referenceNumber?: string;
  splitConfirmed?: boolean;
  failureCode?: string;
  failureMessage?: string;
  safeToFallback?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ProviderStatusResult {
  ok: boolean;
  status: NormalizedPaymentStatus;
  invoiceUrl?: string;
  entityCode?: string;
  referenceNumber?: string;
  failureCode?: string;
  failureMessage?: string;
}

export interface PaymentProviderAdapter {
  readonly code: string;
  isConfigured(environment?: PaymentEnvironment): boolean;
  healthCheck(environment?: PaymentEnvironment): Promise<{ ok: boolean; status: number | null; code: string; message: string }>;
  createPayment(input: CreatePaymentInput, reference: string): Promise<ProviderCreateResult>;
  getPayment(providerTransactionId: string, environment?: PaymentEnvironment): Promise<ProviderStatusResult>;
  verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean;
}

type FetchLike = typeof fetch;
type JsonObject = Record<string, unknown>;

type PaymentOperation = typeof schema.paymentOperations.$inferSelect;
const memoryPayments = new Map<string, PaymentOperation>();
const memoryWebhookReceipts = new Set<string>();
const providerFactories = new Map<string, () => PaymentProviderAdapter>();

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}
function asString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const value = headers[name.toLowerCase()] ?? headers[name];
  return Array.isArray(value) ? String(value[0] ?? '').trim() : String(value ?? '').trim();
}
function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function safePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const local = digits.startsWith('244') ? digits.slice(3) : digits;
  if (!/^9\d{8}$/.test(local)) throw new PaymentGatewayError(400, 'INVALID_PHONE', 'Indique um número angolano válido com 9 dígitos.');
  return `244${local}`;
}
function stableReference(integrationId: string, idempotencyKey: string): string {
  return `PG-${sha256(`${integrationId}:${idempotencyKey}`).slice(0, 18).toUpperCase()}`;
}
function statusFromProvider(raw: unknown, success?: unknown): NormalizedPaymentStatus {
  const value = asString(raw).toLowerCase();
  if (['paid', 'confirmed', 'completed', 'succeeded', 'success'].includes(value)) return 'succeeded';
  if (['failed', 'rejected', 'declined', 'error'].includes(value)) return 'failed';
  if (['cancelled', 'canceled', 'expired'].includes(value)) return 'cancelled';
  if (['pending', 'open', 'created', 'processing', 'initiated'].includes(value)) return 'pending';
  if (success === false) return 'failed';
  return 'pending';
}
function moMenuOperationStatus(value: unknown): NormalizedPaymentStatus | null {
  const code = asString(value).toLowerCase();
  if (code === '1' || code === 'paid' || code === 'completed') return 'succeeded';
  if (code === '3' || code === 'cancelled' || code === 'expired') return 'cancelled';
  if (code === '4' || code === '5' || code === 'failed' || code === 'rejected' || code === 'error') return 'failed';
  return null;
}
function canonicalRequestHash(input: CreatePaymentInput): string {
  return sha256(JSON.stringify({
    merchantReferenceId: input.merchantReferenceId,
    amountAoa: Math.round(input.amountAoa),
    methodCode: input.methodCode,
    productName: input.productName.trim(),
    customerPhone: safePhone(input.customerPhone),
    customerName: input.customerName?.trim() ?? '',
    customerNif: input.customerNif?.trim() ?? '',
    settlement: input.settlement ?? null,
    callbackUrl: input.callbackUrl ?? '',
  }));
}
function safeCallbackUrl(value: string | undefined): string | null {
  if (!value) return null;
  const url = value.trim();
  const check = validateExternalUrl(url, { requireHttps: true });
  if (!check.ok) throw new PaymentGatewayError(400, 'CALLBACK_URL_INVALID', check.error || 'O URL de callback deve ser HTTPS público.');
  return url;
}
function validateSettlement(value?: PaymentSettlementInput): PaymentSettlementInput | undefined {
  if (!value) return undefined;
  const iban = String(value.iban ?? '').replace(/\s+/g, '').toUpperCase();
  const name = String(value.beneficiaryName ?? '').trim();
  const nif = String(value.beneficiaryNif ?? '').trim().replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const merchantAmount = Math.round(Number(value.merchantDirectAmountAoa));
  const platformAmount = Math.round(Number(value.platformFeeAmountAoa));
  if (!/^AO\d{23}$/.test(iban) || name.length < 2 || nif.length < 8 ||
      !Number.isFinite(merchantAmount) || merchantAmount < 0 ||
      !Number.isFinite(platformAmount) || platformAmount < 0) {
    throw new PaymentGatewayError(400, 'SETTLEMENT_DETAILS_INVALID', 'Os dados de liquidação directa (IBAN, titular, NIF e montantes) não são válidos.');
  }
  return { iban, beneficiaryName: name.slice(0, 120), beneficiaryNif: nif, merchantDirectAmountAoa: merchantAmount, platformFeeAmountAoa: platformAmount };
}

export class PaymentGatewayError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}

/** MoMenu is an upstream processor adapter only. Paguei must call ApiGrade, never this provider directly. */
export class MoMenuPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly code = 'momenu';
  constructor(private readonly fetcher: FetchLike = fetch) {}

  private runtime(environment: PaymentEnvironment) {
    const sandbox = environment === 'test';
    return {
      baseUrl: (sandbox
        ? process.env.MOMENU_SANDBOX_API_BASE_URL || ''
        : process.env.MOMENU_API_BASE_URL || process.env.MOMENU_BASE_URL || 'https://api.momenu.online')
        .trim().replace(/\/+$/, ''),
      apiKey: (sandbox ? process.env.MOMENU_SANDBOX_API_KEY || '' : process.env.MOMENU_API_KEY || '').trim(),
      webhookSecret: (sandbox
        ? process.env.MOMENU_SANDBOX_WEBHOOK_SECRET || ''
        : process.env.MOMENU_WEBHOOK_SECRET || process.env.MOMENU_API_KEY_WEBHOOK_SECRET || '').trim(),
    };
  }

  isConfigured(environment: PaymentEnvironment = 'production'): boolean {
    const config = this.runtime(environment);
    return Boolean(config.apiKey && /^https:\/\//i.test(config.baseUrl));
  }

  async healthCheck(environment: PaymentEnvironment = 'production') {
    const config = this.runtime(environment);
    if (!this.isConfigured(environment)) {
      return {
        ok: false, status: null, code: 'PROVIDER_NOT_CONFIGURED',
        message: `As credenciais MoMenu não estão configuradas para ${environment === 'test' ? 'Sandbox' : 'Produção'}.`,
      };
    }
    try {
      const response = await this.fetcher(`${config.baseUrl}/api/payment/status/__apigrade_connection_probe__`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'x-api-key': config.apiKey },
        signal: AbortSignal.timeout(7000),
      });
      if (response.status === 401) return { ok: false, status: 401, code: 'INVALID_API_KEY', message: 'A MoMenu recusou a API key (401). Confirme a chave e o ambiente.' };
      if (response.status === 403) return { ok: false, status: 403, code: 'ACCESS_DENIED', message: 'A MoMenu recusou o acesso (403). Verifique a conta e as permissões.' };
      if (response.status === 404 || response.ok) return { ok: true, status: response.status, code: 'AUTHENTICATED', message: `Credenciais MoMenu aceites em ${environment === 'test' ? 'Sandbox' : 'Produção'}. Nenhuma cobrança foi criada.` };
      return { ok: false, status: response.status, code: response.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_PROBE_UNCONFIRMED', message: `MoMenu respondeu com HTTP ${response.status}; a autenticação não foi confirmada.` };
    } catch {
      return { ok: false, status: null, code: 'PROVIDER_UNREACHABLE', message: 'Não foi possível contactar a MoMenu para validar as credenciais.' };
    }
  }

  async createPayment(input: CreatePaymentInput, reference: string): Promise<ProviderCreateResult> {
    const config = this.runtime(input.environment);
    if (!this.isConfigured(input.environment)) {
      return {
        ok: false, providerCode: this.code, status: 'failed',
        failureCode: 'PROVIDER_NOT_CONFIGURED',
        failureMessage: `MoMenu não está configurada para ${input.environment === 'test' ? 'Sandbox' : 'Produção'}.`,
        safeToFallback: true,
      };
    }
    const isReference = input.methodCode === 'bank_reference';
    const settlement = validateSettlement(input.settlement);
    const localPhone = safePhone(input.customerPhone).slice(3);
    const payload: JsonObject = {
      paymentInfo: isReference
        ? { amount: Math.round(input.amountAoa) }
        : { amount: Math.round(input.amountAoa), phoneNumber: safePhone(input.customerPhone) },
      products: [{
        id: '1',
        productName: input.productName.trim(),
        productPrice: Math.round(input.amountAoa),
        productQuantity: 1,
        iva: 0,
      }],
      customer: { phone: localPhone, ...(input.customerName ? { name: input.customerName.trim().slice(0, 120) } : {}), ...(input.customerNif ? { nif: input.customerNif.trim().slice(0, 40) } : {}) },
      merchantReferenceId: input.merchantReferenceId,
      externalReference: reference,
      instantWithdraw: true,
    };
    if (settlement) {
      Object.assign(payload, {
        split: true,
        iban: settlement.iban,
        isPercent: false,
        value: settlement.platformFeeAmountAoa,
        beneficiaryName: settlement.beneficiaryName,
        beneficiaryNif: settlement.beneficiaryNif,
        description: `Liquidação ApiGrade ${reference}`,
      });
    }
    const endpoint = isReference ? '/api/payment/reference' : '/api/payment/mcx';
    try {
      const response = await this.fetcher(`${config.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-key': config.apiKey,
          'Idempotency-Key': input.idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      const raw = await response.text();
      let parsed: JsonObject = {};
      try { parsed = raw ? JSON.parse(raw) as JsonObject : {}; }
      catch { parsed = { message: 'Resposta JSON inválida do fornecedor.' }; }
      const nested = asObject(parsed.data);
      const errorCode = asString(parsed.code || parsed.errorCode || parsed.error || nested.code || nested.errorCode || nested.error);
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false, providerCode: this.code, status: 'failed',
          failureCode: response.status === 401 ? 'INVALID_API_KEY' : 'ACCESS_DENIED',
          failureMessage: asString(parsed.message || nested.message) || `A MoMenu recusou a autenticação (HTTP ${response.status}).`,
          safeToFallback: true,
        };
      }
      if (response.status >= 500 || response.status === 408 || response.status === 429) {
        return {
          ok: false, providerCode: this.code, status: 'unknown',
          failureCode: 'PROVIDER_RESULT_UNKNOWN',
          failureMessage: 'A MoMenu não confirmou o resultado. Não repita a cobrança; consulte o mesmo identificador.',
          safeToFallback: false,
        };
      }
      if (!response.ok || parsed.success === false) {
        return {
          ok: false, providerCode: this.code, status: 'failed',
          failureCode: errorCode || `HTTP_${response.status}`,
          failureMessage: asString(parsed.message || nested.message || parsed.error || nested.error) || `A MoMenu recusou a operação (HTTP ${response.status}).`,
          safeToFallback: false,
        };
      }
      const transactionId = asString(parsed.transactionId || parsed.operationId || parsed.id || nested.transactionId || nested.operationId || nested.id) || reference;
      const rawStatus = parsed.status || nested.status;
      const status = isReference ? 'pending' : statusFromProvider(rawStatus, parsed.success ?? nested.success);
      const split = asObject(parsed.split || nested.split);
      return {
        ok: true,
        providerCode: this.code,
        providerTransactionId: transactionId,
        status,
        invoiceUrl: asString(parsed.invoiceUrl || nested.invoiceUrl) || undefined,
        entityCode: asString(parsed.entity || nested.entity) || undefined,
        referenceNumber: asString(parsed.referenceNumber || parsed.reference || nested.referenceNumber || nested.reference) || undefined,
        splitConfirmed: Boolean(settlement && ['completed', 'succeeded', 'confirmed'].includes(asString(split.status).toLowerCase())),
        metadata: { operationId: asString(parsed.operationId || nested.operationId) || null, providerStatus: asString(rawStatus) || null },
      };
    } catch {
      return {
        ok: false, providerCode: this.code, status: 'unknown',
        failureCode: 'PROVIDER_RESULT_UNKNOWN',
        failureMessage: 'A ligação à MoMenu terminou sem confirmação. A cobrança pode ter sido criada; consulte o estado antes de qualquer nova tentativa.',
        safeToFallback: false,
      };
    }
  }

  async getPayment(providerTransactionId: string, environment: PaymentEnvironment = 'production'): Promise<ProviderStatusResult> {
    const config = this.runtime(environment);
    if (!this.isConfigured(environment)) return { ok: false, status: 'unknown', failureCode: 'PROVIDER_NOT_CONFIGURED', failureMessage: 'Fornecedor não configurado neste ambiente.' };
    try {
      const response = await this.fetcher(`${config.baseUrl}/api/payment/status/${encodeURIComponent(providerTransactionId)}`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'x-api-key': config.apiKey },
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401) return { ok: false, status: 'unknown', failureCode: 'INVALID_API_KEY', failureMessage: 'API key MoMenu recusada.' };
      if (response.status === 403) return { ok: false, status: 'unknown', failureCode: 'ACCESS_DENIED', failureMessage: 'Acesso ao estado MoMenu recusado.' };
      if (!response.ok) return { ok: false, status: 'unknown', failureCode: `HTTP_${response.status}`, failureMessage: 'Não foi possível consultar o estado MoMenu.' };
      const body = asObject(await response.json().catch(() => ({})));
      return { ok: true, status: statusFromProvider(body.status), invoiceUrl: asString(body.invoiceUrl) || undefined };
    } catch {
      return { ok: false, status: 'unknown', failureCode: 'PROVIDER_STATUS_UNAVAILABLE', failureMessage: 'Consulta de estado MoMenu indisponível.' };
    }
  }

  verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean {
    const timestamp = headerValue(headers, 'x-webhook-timestamp');
    const signature = headerValue(headers, 'x-webhook-signature').replace(/^sha256=/i, '').toLowerCase();
    if (!timestamp || !/^[a-f0-9]{64}$/.test(signature)) return false;
    const parsedMs = Date.parse(timestamp);
    if (!Number.isFinite(parsedMs) || Math.abs(Date.now() - parsedMs) > 300000) return false;
    const secrets = [
      (process.env.MOMENU_WEBHOOK_SECRET || process.env.MOMENU_API_KEY_WEBHOOK_SECRET || '').trim(),
      (process.env.MOMENU_SANDBOX_WEBHOOK_SECRET || '').trim(),
    ].filter(Boolean);
    return secrets.some((secret) => {
      const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
      const received = Buffer.from(signature, 'hex');
      return received.length === expected.length && crypto.timingSafeEqual(received, expected);
    });
  }
}


type AppyPayRuntimeConfig = {
  environment: PaymentEnvironment;
  baseUrl: string;
  tokenUrl: string;
  resourceId: string;
  clientId: string;
  clientSecret: string;
  gpoApiKey: string;
  refApiKey: string;
  webhookUsername: string;
  webhookPassword: string;
};
const appyPayTokenCache = new Map<string, { token: string; expiresAt: number }>();

function appyPayConfig(environment: PaymentEnvironment): AppyPayRuntimeConfig {
  const sandbox = environment === 'test';
  const prefix = sandbox ? 'APPYPAY_SANDBOX_' : 'APPYPAY_';
  return {
    environment,
    baseUrl: (process.env[`${prefix}BASE_URL`] || (sandbox ? 'https://gwy-api-tst.appypay.co.ao' : 'https://gwy-api.appypay.co.ao')).trim().replace(/\/+$/, ''),
    tokenUrl: (process.env[`${prefix}TOKEN_URL`] || (sandbox
      ? 'https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token'
      : 'https://login.microsoftonline.com/appypay.co.ao/oauth2/token')).trim(),
    resourceId: (process.env[`${prefix}RESOURCE_ID`] || (sandbox
      ? '2aed7612-de64-46b5-9e59-1f48f8902d14'
      : 'bee57785-7a19-4f1c-9c8d-aa03f2f0e333')).trim(),
    clientId: (process.env[`${prefix}CLIENT_ID`] || '').trim(),
    clientSecret: (process.env[`${prefix}CLIENT_SECRET`] || '').trim(),
    gpoApiKey: (process.env[`${prefix}GPO_API_KEY`] || '').trim(),
    refApiKey: (process.env[`${prefix}REF_API_KEY`] || '').trim(),
    webhookUsername: (process.env[`${prefix}WEBHOOK_USERNAME`] || '').trim(),
    webhookPassword: (process.env[`${prefix}WEBHOOK_PASSWORD`] || '').trim(),
  };
}

function appyPayMerchantTransactionId(integrationId: string, idempotencyKey: string): string {
  return crypto.createHash('sha256').update(`apypay:${integrationId}:${idempotencyKey}`).digest('hex').slice(0, 15).toUpperCase();
}
function appyPayReferenceNumber(integrationId: string, idempotencyKey: string): string {
  const digest = crypto.createHash('sha256').update(`apypay-ref:${integrationId}:${idempotencyKey}`).digest('hex').slice(0, 16);
  return (BigInt(`0x${digest}`) % 1000000000n).toString().padStart(9, '0');
}
function appyPayResultStatus(value: unknown, successful?: unknown): NormalizedPaymentStatus {
  const response = asObject(value);
  const code = asString(response.code);
  const status = asString(response.status).toLowerCase();
  if (successful === false || ['failed', 'failure', 'rejected', 'declined', 'cancelled', 'canceled', 'expired'].includes(status)) {
    return status === 'cancelled' || status === 'canceled' || status === 'expired' ? 'cancelled' : 'failed';
  }
  // AppyPay code 101 means the request was accepted for processing. Only code 100 is final paid.
  if (code === '100') return 'succeeded';
  if (code === '101' || status === 'pending' || status === 'processing' || status === 'success') return 'pending';
  if (successful === true) return 'pending';
  return 'unknown';
}

export class AppyPayPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly code = 'appypay';
  constructor(private readonly fetcher: FetchLike = fetch) {}

  private config(environment: PaymentEnvironment): AppyPayRuntimeConfig {
    return appyPayConfig(environment);
  }

  isConfigured(environment: PaymentEnvironment = 'production'): boolean {
    const config = this.config(environment);
    return Boolean(config.clientId && config.clientSecret && (config.gpoApiKey || config.refApiKey));
  }

  private async accessToken(config: AppyPayRuntimeConfig): Promise<string> {
    if (!config.clientId || !config.clientSecret || !config.resourceId || !config.tokenUrl) {
      throw new Error('APPYPAY_CREDENTIALS_MISSING');
    }
    const cacheKey = crypto.createHash('sha256').update([
      config.environment, config.tokenUrl, config.clientId, config.resourceId,
    ].join(':')).digest('hex');
    const cached = appyPayTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 30000) return cached.token;

    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      resource: config.resourceId,
    });
    const response = await this.fetcher(config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const body = asObject(await response.json().catch(() => ({})));
    const token = asString(body.access_token);
    if (!response.ok || !token) {
      throw new Error(response.status === 401 || response.status === 403
        ? 'APPYPAY_AUTH_REJECTED'
        : `APPYPAY_TOKEN_HTTP_${response.status}`);
    }
    const expiresIn = Math.max(60, Number(body.expires_in) || 3600);
    appyPayTokenCache.set(cacheKey, { token, expiresAt: Date.now() + Math.max(30, expiresIn - 90) * 1000 });
    return token;
  }

  async healthCheck(environment: PaymentEnvironment = 'production') {
    const config = this.config(environment);
    if (!config.clientId || !config.clientSecret || !config.resourceId) {
      return { ok: false, status: null, code: 'PROVIDER_NOT_CONFIGURED', message: 'Credenciais OAuth AppyPay não configuradas no ApiGrade.' };
    }
    try {
      await this.accessToken(config);
      return {
        ok: true, status: 200, code: 'AUTHENTICATED',
        message: `OAuth AppyPay validado em ambiente ${environment === 'production' ? 'de produção' : 'Sandbox'}. Nenhuma cobrança foi criada.`,
      };
    } catch (error) {
      const code = error instanceof Error ? error.message : 'APPYPAY_AUTH_FAILED';
      return {
        ok: false, status: code === 'APPYPAY_AUTH_REJECTED' ? 401 : null,
        code: code === 'APPYPAY_AUTH_REJECTED' ? 'INVALID_CREDENTIALS' : 'PROVIDER_UNREACHABLE',
        message: code === 'APPYPAY_AUTH_REJECTED'
          ? 'A AppyPay rejeitou Client ID/Client Secret ou Resource ID. Confirme que pertencem ao mesmo ambiente.'
          : 'Não foi possível validar o OAuth AppyPay.',
      };
    }
  }

  async createPayment(input: CreatePaymentInput, reference: string): Promise<ProviderCreateResult> {
    const config = this.config(input.environment);
    const isReference = input.methodCode === 'bank_reference';
    const paymentMethodKey = isReference ? config.refApiKey : config.gpoApiKey;
    if (!config.clientId || !config.clientSecret || !paymentMethodKey) {
      return {
        ok: false, providerCode: this.code, status: 'failed',
        failureCode: 'PROVIDER_CREDENTIALS_MISSING',
        failureMessage: `Credenciais AppyPay ${input.environment === 'test' ? 'Sandbox' : 'Produção'} incompletas para ${isReference ? 'Referência' : 'MCX'}.`,
        safeToFallback: true,
      };
    }
    const merchantTransactionId = appyPayMerchantTransactionId(input.integrationId, input.idempotencyKey);
    const paymentInfo: JsonObject = isReference
      ? {
          referenceNumber: appyPayReferenceNumber(input.integrationId, input.idempotencyKey),
          dueDate: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
        }
      : { phoneNumber: safePhone(input.customerPhone).slice(3) };
    const payload: JsonObject = {
      amount: Math.round(input.amountAoa),
      currency: 'AOA',
      description: input.productName.trim().replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 100) || 'Pagamento',
      merchantTransactionId,
      paymentMethod: `${isReference ? 'REF' : 'GPO'}_${paymentMethodKey}`,
      paymentInfo,
    };

    let token: string;
    try {
      token = await this.accessToken(config);
    } catch (error) {
      const authRejected = error instanceof Error && error.message === 'APPYPAY_AUTH_REJECTED';
      return {
        ok: false, providerCode: this.code, status: 'failed',
        failureCode: authRejected ? 'INVALID_PROVIDER_CREDENTIALS' : 'PROVIDER_AUTH_UNAVAILABLE',
        failureMessage: authRejected
          ? 'A autenticação OAuth da AppyPay foi recusada. Verifique Client ID, Client Secret e Resource ID do ambiente.'
          : 'Não foi possível obter o token OAuth AppyPay.',
        safeToFallback: authRejected,
      };
    }

    try {
      const response = await this.fetcher(`${config.baseUrl}/v2.0/charges`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      });
      const body = asObject(await response.json().catch(() => ({})));
      const responseStatus = asObject(body.responseStatus);
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false, providerCode: this.code, status: 'failed',
          failureCode: response.status === 401 ? 'PROVIDER_TOKEN_REJECTED' : 'PROVIDER_PERMISSION_DENIED',
          failureMessage: response.status === 401
            ? 'A AppyPay recusou o token OAuth para criar a cobrança.'
            : 'A conta AppyPay não tem permissão para este método de pagamento.',
          safeToFallback: true,
        };
      }
      if (response.status >= 500 || response.status === 408 || response.status === 429) {
        return {
          ok: false, providerCode: this.code, providerTransactionId: merchantTransactionId,
          status: 'unknown', failureCode: 'PROVIDER_RESULT_UNKNOWN',
          failureMessage: 'A AppyPay não confirmou o resultado. A operação pode ter sido criada; consulte o mesmo merchantTransactionId antes de tentar outra vez.',
          safeToFallback: false,
          metadata: { merchantTransactionId },
        };
      }
      if (!response.ok) {
        return {
          ok: false, providerCode: this.code, status: 'failed',
          failureCode: asString(body.code || responseStatus.code) || `HTTP_${response.status}`,
          failureMessage: asString(responseStatus.message || body.message) || `A AppyPay recusou o pedido (HTTP ${response.status}).`,
          safeToFallback: false,
        };
      }
      const code = asString(responseStatus.code);
      const accepted = responseStatus.successful === true || code === '101' || code === '100';
      if (!accepted) {
        return {
          ok: false, providerCode: this.code, status: 'failed',
          failureCode: code || 'APPYPAY_CHARGE_REJECTED',
          failureMessage: asString(responseStatus.message || body.message) || 'A AppyPay não aceitou a cobrança.',
          safeToFallback: false,
        };
      }
      const referenceInfo = asObject(responseStatus.reference || body.reference);
      const status = appyPayResultStatus(responseStatus, responseStatus.successful);
      return {
        ok: true,
        providerCode: this.code,
        providerTransactionId: merchantTransactionId,
        status: status === 'unknown' ? 'pending' : status,
        entityCode: asString(referenceInfo.entity) || undefined,
        referenceNumber: asString(referenceInfo.referenceNumber || paymentInfo.referenceNumber) || undefined,
        invoiceUrl: asString(body.paymentUrl || body.invoiceUrl) || undefined,
        splitConfirmed: false,
        metadata: {
          chargeId: asString(body.id) || null,
          merchantTransactionId,
          appyPayStatusCode: code || null,
          appyPayStatus: asString(responseStatus.status) || null,
          environment: input.environment,
        },
      };
    } catch {
      // A POST timeout may have created the charge. Never fail over or resubmit automatically.
      return {
        ok: false, providerCode: this.code, providerTransactionId: merchantTransactionId,
        status: 'unknown', failureCode: 'PROVIDER_RESULT_UNKNOWN',
        failureMessage: 'A AppyPay não confirmou a resposta. Não repita a cobrança; consulte o mesmo merchantTransactionId.',
        safeToFallback: false,
        metadata: { merchantTransactionId },
      };
    }
  }

  async getPayment(providerTransactionId: string, environment: PaymentEnvironment = 'production'): Promise<ProviderStatusResult> {
    const config = this.config(environment);
    if (!config.clientId || !config.clientSecret) {
      return { ok: false, status: 'unknown', failureCode: 'APPYPAY_CREDENTIALS_MISSING' };
    }
    try {
      const token = await this.accessToken(config);
      const response = await this.fetcher(`${config.baseUrl}/v2.0/charges/${encodeURIComponent(providerTransactionId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 404) return { ok: true, status: 'unknown', failureCode: 'PAYMENT_NOT_FOUND' };
      if (response.status === 401 || response.status === 403) {
        return { ok: false, status: 'unknown', failureCode: response.status === 401 ? 'INVALID_PROVIDER_TOKEN' : 'PROVIDER_PERMISSION_DENIED' };
      }
      if (!response.ok) return { ok: false, status: 'unknown', failureCode: `HTTP_${response.status}` };
      const body = asObject(await response.json().catch(() => ({})));
      const responseStatus = asObject(body.responseStatus);
      const status = appyPayResultStatus(responseStatus, responseStatus.successful);
      const referenceInfo = asObject(responseStatus.reference || body.reference);
      return {
        ok: status !== 'unknown',
        status,
        invoiceUrl: asString(body.paymentUrl || body.invoiceUrl) || undefined,
        entityCode: asString(referenceInfo.entity) || undefined,
        referenceNumber: asString(referenceInfo.referenceNumber) || undefined,
      };
    } catch {
      return { ok: false, status: 'unknown', failureCode: 'APPYPAY_STATUS_UNAVAILABLE' };
    }
  }

  verifyWebhook(_rawBody: string, headers: Record<string, string | string[] | undefined>): boolean {
    const authorization = headerValue(headers, 'authorization');
    if (!authorization.startsWith('Basic ')) return false;
    let provided: Buffer;
    try {
      provided = Buffer.from(authorization.slice(6).trim(), 'base64');
    } catch {
      return false;
    }
    return (['production', 'test'] as const).some((environment) => {
      const config = this.config(environment);
      if (!config.webhookUsername || !config.webhookPassword) return false;
      const expected = Buffer.from(`${config.webhookUsername}:${config.webhookPassword}`, 'utf8');
      return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
    });
  }
}



export function registerPaymentProvider(factory: () => PaymentProviderAdapter, code: string): void {
  providerFactories.set(code, factory);
}
export function resetPaymentProvidersForTests(): void {
  providerFactories.clear();
  appyPayTokenCache.clear();
  memoryPayments.clear();
  memoryWebhookReceipts.clear();
}
function getProvider(code: string): PaymentProviderAdapter | null {
  const factory = providerFactories.get(code);
  if (factory) return factory();
  if (code === 'momenu') return new MoMenuPaymentProviderAdapter();
  if (code === 'appypay') return new AppyPayPaymentProviderAdapter();
  return null;
}
function configuredProviderCodes(): string[] {
  return (process.env.PAYMENT_PROVIDER_CODE || 'momenu').split(',').map((s) => s.trim()).filter(Boolean);
}
export function getPaymentProviderDiagnostics(environment: PaymentEnvironment = 'production') {
  const primary = configuredProviderCodes()[0] || 'momenu';
  const fallback = process.env.PAYMENT_PROVIDER_FALLBACK_CODE?.trim() || '';
  const a = getProvider(primary);
  const b = fallback ? getProvider(fallback) : null;
  const encryptionConfigured = getEncryptionKeyStatus().configured;
  const webhookConfigured = primary === 'momenu'
    ? Boolean(environment === 'test'
        ? process.env.MOMENU_SANDBOX_WEBHOOK_SECRET
        : process.env.MOMENU_WEBHOOK_SECRET || process.env.MOMENU_API_KEY_WEBHOOK_SECRET)
    : primary === 'appypay'
      ? Boolean(
          appyPayConfig(environment).webhookUsername &&
          appyPayConfig(environment).webhookPassword,
        )
      : false;
  return {
    primaryProvider: primary,
    primaryConfigured: Boolean(a?.isConfigured(environment)),
    fallbackProvider: fallback || null,
    fallbackConfigured: Boolean(b?.isConfigured(environment)),
    fallbackAvailable: Boolean(b?.isConfigured(environment)),
    webhookConfigured,
    encryptionConfigured,
    environment,
  };
}

export async function probePaymentGatewayHealth(environment: PaymentEnvironment = 'production') {
  const diagnostics = getPaymentProviderDiagnostics(environment);
  const primary = getProvider(diagnostics.primaryProvider);
  const primaryProbe = primary?.isConfigured(environment)
    ? await primary.healthCheck(environment)
    : { ok: false, status: null, code: 'PROVIDER_NOT_CONFIGURED', message: 'Fornecedor principal não configurado para este ambiente.' };
  const fallback = diagnostics.fallbackProvider ? getProvider(diagnostics.fallbackProvider) : null;
  const fallbackProbe = fallback?.isConfigured(environment) ? await fallback.healthCheck(environment) : null;
  const db = getDb();
  let databaseConnected = false;
  if (db) {
    try {
      await db.execute(sql`SELECT 1`);
      databaseConnected = true;
    } catch {
      databaseConnected = false;
    }
  }
  const activeProvider = primaryProbe.ok ? diagnostics.primaryProvider : fallbackProbe?.ok ? diagnostics.fallbackProvider : null;
  const encryptionReady = environment !== 'production' || process.env.NODE_ENV !== 'production' || diagnostics.encryptionConfigured;
  return {
    ok: Boolean(activeProvider && databaseConnected && encryptionReady),
    ready: Boolean(activeProvider && databaseConnected && encryptionReady),
    environment,
    databaseConfigured: Boolean(db),
    databaseConnected,
    activeProvider,
    diagnostics,
    primaryProbe,
    fallbackProbe,
    message: !db
      ? 'Neon PostgreSQL não está configurada. O motor não aceita pagamentos sem persistência durável.'
      : !databaseConnected
        ? 'Neon PostgreSQL não está acessível. Nenhuma cobrança pode ser iniciada.'
        : activeProvider
          ? `Motor de pagamentos ligado em ${environment === 'production' ? 'produção' : 'Sandbox'}. Fornecedor activo: ${activeProvider}. Esta verificação não criou qualquer cobrança.`
          : primaryProbe.message || 'Nenhum fornecedor de pagamentos passou na verificação de ligação.',
  };
}

function paymentPublic(row: PaymentOperation): JsonObject {
  return {
    id: row.id,
    integrationId: row.integrationId,
    merchantReferenceId: row.merchantReferenceId,
    reference: row.reference,
    amountAoa: row.amountAoa,
    currency: row.currency,
    methodCode: row.methodCode,
    productName: row.productName,
    providerCode: row.providerCode,
    providerTransactionId: row.providerTransactionId,
    status: row.status,
    invoiceUrl: row.invoiceUrl,
    entityCode: row.entityCode,
    referenceNumber: row.referenceNumber,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    splitConfirmed: row.splitConfirmed,
    callbackStatus: row.callbackStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

export async function findGatewayPaymentByIdempotency(integrationId: string, idempotencyKey: string) {
  const db = getDb();
  const row = db
    ? (await db.select().from(schema.paymentOperations)
        .where(and(
          eq(schema.paymentOperations.integrationId, integrationId),
          eq(schema.paymentOperations.idempotencyKey, idempotencyKey),
        )).limit(1))[0]
    : memoryPayments.get(`${integrationId}:${idempotencyKey}`);
  return row ? paymentPublic(row) : null;
}

async function findPaymentById(integrationId: string, paymentId: string): Promise<PaymentOperation | null> {
  const db = getDb();
  if (db) {
    const rows = await db.select().from(schema.paymentOperations)
      .where(and(eq(schema.paymentOperations.id, paymentId), eq(schema.paymentOperations.integrationId, integrationId))).limit(1);
    return rows[0] ?? null;
  }
  return Array.from(memoryPayments.values()).find((row) => row.id === paymentId && row.integrationId === integrationId) ?? null;
}

async function updatePayment(id: string, patch: Partial<typeof schema.paymentOperations.$inferInsert>): Promise<PaymentOperation | null> {
  const db = getDb();
  if (db) {
    const rows = await db.update(schema.paymentOperations).set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.paymentOperations.id, id)).returning();
    return rows[0] ?? null;
  }
  const current = Array.from(memoryPayments.values()).find((row) => row.id === id);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: new Date() } as PaymentOperation;
  memoryPayments.set(`${next.integrationId}:${next.idempotencyKey}`, next);
  return next;
}

export async function createGatewayPayment(input: CreatePaymentInput) {
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) throw new PaymentGatewayError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Envie um Idempotency-Key válido.');
  if (!input.integrationId || !input.ownerId || !input.merchantReferenceId.trim()) throw new PaymentGatewayError(400, 'MERCHANT_REFERENCE_REQUIRED', 'A integração e a referência do comerciante são obrigatórias.');
  if (!Number.isSafeInteger(Math.round(input.amountAoa)) || input.amountAoa < 100) throw new PaymentGatewayError(400, 'INVALID_AMOUNT', 'O montante deve ser superior a zero.');
  if (!['mcx_express', 'bank_reference'].includes(input.methodCode)) throw new PaymentGatewayError(400, 'INVALID_METHOD', 'Método de pagamento inválido.');
  if (!input.productName.trim() || input.productName.length > 120) throw new PaymentGatewayError(400, 'INVALID_PRODUCT', 'Nome do produto inválido.');
  const phone = safePhone(input.customerPhone);
  const callbackUrl = safeCallbackUrl(input.callbackUrl);
  if (callbackUrl && process.env.NODE_ENV === 'production') {
    try { assertEncryptionKeyReady({ strict: true }); }
    catch { throw new PaymentGatewayError(503, 'CALLBACK_ENCRYPTION_NOT_CONFIGURED', 'O APIGrade tem de ter APIGRADE_ENCRYPTION_KEY persistente (mínimo 32 caracteres) antes de aceitar callbacks de pagamento em Produção.'); }
  }
  if (callbackUrl && (!input.callbackSecret || input.callbackSecret.trim().length < 32)) throw new PaymentGatewayError(400, 'CALLBACK_SECRET_REQUIRED', 'O callback HTTPS requer um segredo HMAC com pelo menos 32 caracteres.');
  const settlement = validateSettlement(input.settlement);
  const requestHash = canonicalRequestHash({ ...input, customerPhone: phone, settlement, callbackUrl: callbackUrl || undefined });

  const db = getDb();
  if (!db && process.env.NODE_ENV === 'production') {
    throw new PaymentGatewayError(503, 'PAYMENT_DATABASE_UNAVAILABLE', 'A base de dados PostgreSQL não está disponível. O pedido de pagamento não foi iniciado.');
  }
  const existing = db
    ? (await db.select().from(schema.paymentOperations).where(and(eq(schema.paymentOperations.integrationId, input.integrationId), eq(schema.paymentOperations.idempotencyKey, idempotencyKey))).limit(1))[0]
    : memoryPayments.get(`${input.integrationId}:${idempotencyKey}`);
  if (existing) {
    if (existing.requestHash !== requestHash) throw new PaymentGatewayError(409, 'IDEMPOTENCY_CONFLICT', 'Esta Idempotency-Key já foi usada com dados diferentes.');
    return { payment: paymentPublic(existing), replayed: true, httpStatus: existing.status === 'processing' ? 202 : 200 };
  }

  const configured = configuredProviderCodes();
  const primaryCode = configured[0] || 'momenu';
  let activePrimaryCode = primaryCode;
  let primary = getProvider(primaryCode);
  if (!primary?.isConfigured(input.environment)) {
    const fallbackCode = process.env.PAYMENT_PROVIDER_FALLBACK_CODE?.trim() || '';
    const fallbackAdapter = fallbackCode && fallbackCode !== activePrimaryCode ? getProvider(fallbackCode) : null;
    if (fallbackAdapter?.isConfigured(input.environment)) {
      activePrimaryCode = fallbackCode;
      primary = fallbackAdapter;
    } else {
      throw new PaymentGatewayError(503, 'PAYMENT_PROVIDER_NOT_CONFIGURED', `Fornecedor principal '${primaryCode}' e alternativa configurada não estão prontos no servidor ApiGrade.`);
    }
  }
  const reference = input.reference?.trim() || stableReference(input.integrationId, idempotencyKey);
  const now = new Date();
  const id = `pay_${crypto.randomUUID().replace(/-/g, '')}`;
  const initial: typeof schema.paymentOperations.$inferInsert = {
    id,
    integrationId: input.integrationId,
    ownerId: input.ownerId,
    environment: input.environment,
    idempotencyKey,
    requestHash,
    merchantReferenceId: input.merchantReferenceId.trim().slice(0, 160),
    reference,
    amountAoa: Math.round(input.amountAoa),
    currency: 'AOA',
    methodCode: input.methodCode,
    productName: input.productName.trim().slice(0, 120),
    customerPhone: phone,
    customerName: input.customerName?.trim().slice(0, 120) || '',
    providerCode: activePrimaryCode,
    status: 'processing',
    callbackUrl,
    callbackSecretEncrypted: callbackUrl ? encryptSecret(input.callbackSecret!.trim()) : null,
    callbackStatus: callbackUrl ? 'pending' : 'not_configured',
    processingLeaseUntil: new Date(Date.now() + 45000),
    createdAt: now,
    updatedAt: now,
  };
  if (db) {
    const inserted = await db.insert(schema.paymentOperations).values(initial).onConflictDoNothing({
      target: [schema.paymentOperations.integrationId, schema.paymentOperations.idempotencyKey],
    }).returning();
    if (!inserted.length) {
      const raced = (await db.select().from(schema.paymentOperations).where(and(
        eq(schema.paymentOperations.integrationId, input.integrationId),
        eq(schema.paymentOperations.idempotencyKey, idempotencyKey),
      )).limit(1))[0];
      if (!raced) throw new PaymentGatewayError(503, 'IDEMPOTENCY_RESERVATION_FAILED', 'Não foi possível reservar a operação de pagamento.');
      if (raced.requestHash !== requestHash) throw new PaymentGatewayError(409, 'IDEMPOTENCY_CONFLICT', 'Esta Idempotency-Key já foi usada com dados diferentes.');
      return { payment: paymentPublic(raced), replayed: true, httpStatus: raced.status === 'processing' ? 202 : 200 };
    }
  } else {
    memoryPayments.set(`${input.integrationId}:${idempotencyKey}`, initial as PaymentOperation);
  }

  let result = await primary.createPayment({ ...input, customerPhone: phone, settlement, callbackUrl: callbackUrl || undefined }, reference);
  let activeCode = activePrimaryCode;
  // Fail over only for explicit authentication/config rejection before a charge can be created.
  // Timeouts, 5xx and malformed/ambiguous POST outcomes never trigger a second charge.
  if (!result.ok && result.safeToFallback) {
    const fallbackCode = process.env.PAYMENT_PROVIDER_FALLBACK_CODE?.trim() || '';
    const fallback = fallbackCode && fallbackCode !== primaryCode ? getProvider(fallbackCode) : null;
    if (fallback?.isConfigured(input.environment)) {
      result = await fallback.createPayment({ ...input, customerPhone: phone, settlement, callbackUrl: callbackUrl || undefined }, reference);
      activeCode = fallbackCode;
    }
  }
  const status = result.status;
  const updated = await updatePayment(id, {
    providerCode: activeCode,
    providerTransactionId: result.providerTransactionId ?? null,
    providerMetadata: result.metadata ?? {},
    status,
    invoiceUrl: result.invoiceUrl ?? null,
    entityCode: result.entityCode ?? null,
    referenceNumber: result.referenceNumber ?? null,
    failureCode: result.failureCode ?? null,
    failureMessage: result.failureMessage ?? null,
    splitConfirmed: Boolean(result.splitConfirmed),
    processingLeaseUntil: null,
    completedAt: ['succeeded', 'failed', 'cancelled'].includes(status) ? new Date() : null,
  });
  if (updated && updated.callbackUrl) await deliverPaymentCallback(updated, status === 'succeeded' ? 'payment.succeeded' : status === 'failed' ? 'payment.failed' : 'payment.pending');
  return { payment: updated ? paymentPublic(updated) : paymentPublic({ ...(initial as PaymentOperation), ...result, status } as PaymentOperation), replayed: false, httpStatus: status === 'processing' ? 202 : 201 };
}

async function saveWebhookReceipt(providerCode: string, webhookId: string, payloadHash: string, paymentId: string | null): Promise<boolean> {
  const db = getDb();
  if (db) {
    const inserted = await db.insert(schema.paymentWebhookReceipts).values({
      id: `pwh_${crypto.randomUUID().replace(/-/g, '')}`,
      providerCode, providerWebhookId: webhookId, paymentOperationId: paymentId,
      payloadHash, status: 'received', receivedAt: new Date(),
    }).onConflictDoNothing({
      target: [schema.paymentWebhookReceipts.providerCode, schema.paymentWebhookReceipts.providerWebhookId],
    }).returning();
    return inserted.length > 0;
  }
  const key = `${providerCode}:${webhookId}`;
  if (memoryWebhookReceipts.has(key)) return false;
  memoryWebhookReceipts.add(key);
  return true;
}

export function verifyMoMenuWebhookSignature(secret: string, timestamp: string, signature: string, rawBody: string, nowMs = Date.now()): boolean {
  if (!secret || !timestamp || !signature) return false;
  const timestampMs = Date.parse(timestamp);
  if (!Number.isFinite(timestampMs) || Math.abs(nowMs - timestampMs) > 300000) return false;
  const supplied = signature.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const actual = Buffer.from(supplied, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function deliverPaymentCallback(row: PaymentOperation, eventName: string): Promise<void> {
  if (!row.callbackUrl || !row.callbackSecretEncrypted) return;
  let callbackSecret = '';
  try { callbackSecret = decryptSecret(row.callbackSecretEncrypted); } catch {
    await updatePayment(row.id, { callbackStatus: 'failed', callbackLastError: 'CALLBACK_SECRET_DECRYPT_FAILED' });
    return;
  }
  const body = JSON.stringify({
    event: eventName,
    payment: paymentPublic(row),
    provider: row.providerCode,
    deliveredAt: new Date().toISOString(),
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `sha256=${crypto.createHmac('sha256', callbackSecret).update(`${timestamp}.${body}`).digest('hex')}`;
  try {
    const response = await fetch(row.callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ApiGrade-Event': eventName, 'X-ApiGrade-Timestamp': timestamp, 'X-ApiGrade-Signature': signature, 'X-ApiGrade-Payment-Id': row.id },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      await updatePayment(row.id, { callbackStatus: 'delivered', callbackAttempts: row.callbackAttempts + 1, callbackLastError: null, callbackNextRetryAt: null });
      return;
    }
    const attempts = row.callbackAttempts + 1;
    await updatePayment(row.id, {
      callbackStatus: attempts >= 6 ? 'failed' : 'retrying',
      callbackAttempts: attempts,
      callbackLastError: `HTTP_${response.status}`,
      callbackNextRetryAt: attempts >= 6 ? null : new Date(Date.now() + Math.min(3600000, 30000 * (2 ** (attempts - 1)))),
    });
  } catch {
    const attempts = row.callbackAttempts + 1;
    await updatePayment(row.id, {
      callbackStatus: attempts >= 6 ? 'failed' : 'retrying',
      callbackAttempts: attempts,
      callbackLastError: 'CALLBACK_NETWORK_ERROR',
      callbackNextRetryAt: attempts >= 6 ? null : new Date(Date.now() + Math.min(3600000, 30000 * (2 ** (attempts - 1)))),
    });
  }
}

export async function processProviderWebhook(providerCode: string, headers: Record<string, string | string[] | undefined>, rawBody: string) {
  const adapter = getProvider(providerCode);
  if (!adapter || !adapter.verifyWebhook(rawBody, headers)) throw new PaymentGatewayError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Assinatura do webhook inválida ou expirada.');
  let payload: JsonObject;
  try { payload = asObject(JSON.parse(rawBody)); } catch { throw new PaymentGatewayError(400, 'WEBHOOK_JSON_INVALID', 'O corpo do webhook não contém JSON válido.'); }
  const webhookId = headerValue(headers, 'x-webhook-id') || asString(payload.eventId || payload.notificationId || payload.id) || sha256(rawBody);
  const reference = asString(payload.merchantTransactionId || payload.externalReference || payload.reference);
  const providerTransactionId = asString(providerCode === 'appypay' ? payload.merchantTransactionId || payload.id : payload.ekwanzaTransactionId || payload.providerTransactionId || payload.transactionId || payload.operationId);
  let payment: PaymentOperation | null = null;
  const db = getDb();
  if (db) {
    const conditions = [];
    if (providerTransactionId) conditions.push(and(eq(schema.paymentOperations.providerCode, providerCode), eq(schema.paymentOperations.providerTransactionId, providerTransactionId)));
    if (reference) conditions.push(eq(schema.paymentOperations.reference, reference));
    if (conditions.length) {
      const rows = await db.select().from(schema.paymentOperations).where(or(...conditions)).limit(1);
      payment = rows[0] ?? null;
    }
  } else {
    payment = Array.from(memoryPayments.values()).find(row =>
      row.providerCode === providerCode &&
      ((providerTransactionId && row.providerTransactionId === providerTransactionId) || (reference && row.reference === reference))
    ) ?? null;
  }
  if (!payment) {
    const saved = await saveWebhookReceipt(providerCode, webhookId, sha256(rawBody), null);
    return { received: true, matched: false, duplicate: !saved };
  }
  const operationData = asObject(payload.operationData);
  const rawAmount = payload.amount ?? payload.montantePago ?? operationData.amount;
  const amount = rawAmount === undefined ? undefined : Number(rawAmount);
  if (Number.isFinite(amount) && Math.round(amount!) !== payment.amountAoa) {
    throw new PaymentGatewayError(409, 'WEBHOOK_AMOUNT_MISMATCH', 'O montante do webhook não corresponde à cobrança registada.');
  }
  const duplicate = await saveWebhookReceipt(providerCode, webhookId, sha256(rawBody), payment.id);
  if (!duplicate) return { received: true, duplicate: true, payment: paymentPublic(payment) };
  const responseStatus = asObject(payload.responseStatus);
  const rawStatus = providerCode === 'appypay'
    ? responseStatus
    : payload.operationStatus ?? payload.status ?? operationData.status;
  let status = providerCode === 'appypay'
    ? appyPayResultStatus(responseStatus, responseStatus.successful)
    : statusFromProvider(rawStatus);
  status = providerCode === 'momenu' ? moMenuOperationStatus(rawStatus) ?? status : status;
  if (asString(payload.event) === 'payment.confirmed') status = 'succeeded';
  if (asString(payload.event) === 'invoice.created') status = 'pending';

  // AppyPay explicitly recommends a second GET lookup after each callback.
  // A webhook claiming success is kept pending until the same merchantTransactionId
  // is independently confirmed by the provider API.
  if (providerCode === 'appypay' && status === 'succeeded') {
    const adapter = getProvider('appypay');
    if (adapter) {
      const environment: PaymentEnvironment = payment.environment === 'test' ? 'test' : 'production';
      const confirmed = await adapter.getPayment(
        payment.providerTransactionId || providerTransactionId,
        environment,
      );
      status = confirmed.ok && confirmed.status === 'succeeded' ? 'succeeded' : 'pending';
    } else {
      status = 'pending';
    }
  }
  const appyPayReference = asObject(responseStatus.reference || payload.reference);
  const updated = await updatePayment(payment.id, {
    providerTransactionId: providerTransactionId || payment.providerTransactionId,
    status,
    invoiceUrl: asString(payload.invoiceUrl || operationData.invoiceUrl) || payment.invoiceUrl,
    entityCode: asString(payload.entity || appyPayReference.entity || operationData.entity) || payment.entityCode,
    referenceNumber: asString(payload.referenceNumber || appyPayReference.referenceNumber || operationData.referenceNumber) || payment.referenceNumber,
    failureCode: status === 'failed' || status === 'cancelled' ? asString(payload.errorCode || rawStatus) || 'PROVIDER_PAYMENT_FAILED' : null,
    failureMessage: status === 'failed' || status === 'cancelled' ? asString(payload.message || operationData.message) || 'O fornecedor recusou ou cancelou o pagamento.' : null,
    completedAt: ['succeeded', 'failed', 'cancelled'].includes(status) ? new Date() : payment.completedAt,
  });
  if (updated && updated.callbackUrl) await deliverPaymentCallback(updated, status === 'succeeded' ? 'payment.succeeded' : status === 'failed' ? 'payment.failed' : 'payment.pending');
  if (db) {
    await db.update(schema.paymentWebhookReceipts).set({ paymentOperationId: updated?.id ?? null, status: 'processed', processedAt: new Date() })
      .where(and(eq(schema.paymentWebhookReceipts.providerCode, providerCode), eq(schema.paymentWebhookReceipts.providerWebhookId, webhookId)));
  }
  return { received: true, matched: true, duplicate: false, payment: updated ? paymentPublic(updated) : null };
}

export async function reconcileGatewayPayment(integrationId: string, paymentId: string) {
  let payment = await findPaymentById(integrationId, paymentId);
  if (!payment) throw new PaymentGatewayError(404, 'PAYMENT_NOT_FOUND', 'Pagamento não encontrado para esta integração.');
  if (['pending', 'unknown'].includes(payment.status) && payment.providerTransactionId) {
    const adapter = getProvider(payment.providerCode);
    if (adapter) {
      const paymentEnvironment: PaymentEnvironment = payment.environment === 'test' ? 'test' : 'production';
      const result = await adapter.getPayment(payment.providerTransactionId, paymentEnvironment);
      if (result.ok && result.status !== 'unknown' && result.status !== payment.status) {
        payment = (await updatePayment(payment.id, {
          status: result.status,
          invoiceUrl: result.invoiceUrl ?? payment.invoiceUrl,
          entityCode: result.entityCode ?? payment.entityCode,
          referenceNumber: result.referenceNumber ?? payment.referenceNumber,
          completedAt: ['succeeded', 'failed', 'cancelled'].includes(result.status) ? new Date() : payment.completedAt,
        })) ?? payment;
        if (payment.callbackUrl) await deliverPaymentCallback(payment, result.status === 'succeeded' ? 'payment.succeeded' : result.status === 'failed' ? 'payment.failed' : 'payment.pending');
      }
    }
  }
  return paymentPublic(payment);
}

export async function retryDuePaymentCallbacks(limit = 25): Promise<number> {
  const now = new Date();
  const db = getDb();
  const rows = db
    ? await db.select().from(schema.paymentOperations).where(and(eq(schema.paymentOperations.callbackStatus, 'retrying'), or(isNull(schema.paymentOperations.callbackNextRetryAt), lte(schema.paymentOperations.callbackNextRetryAt, now)))).orderBy(desc(schema.paymentOperations.updatedAt)).limit(limit)
    : Array.from(memoryPayments.values()).filter(row => row.callbackStatus === 'retrying' && (!row.callbackNextRetryAt || row.callbackNextRetryAt <= now)).slice(0, limit);
  for (const row of rows) {
    const event = row.status === 'succeeded' ? 'payment.succeeded' : row.status === 'failed' ? 'payment.failed' : 'payment.pending';
    await deliverPaymentCallback(row, event);
  }
  return rows.length;
}
