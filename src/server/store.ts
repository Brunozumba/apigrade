import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AccountStatus,
  AlertRulePublic,
  AuditLogPublic,
  DeliveryLogPublic,
  EventDefinitionPublic,
  HttpMethod,
  InboundWebhookAttemptPublic,
  PlanRecord,
  PlatformSettings,
  PrimaryApiEndpoint,
  PrimaryApiPublic,
  PrimaryAuthType,
  PromoCodeRecord,
  RequestLogPublic,
  RoleName,
  SecondaryApiPublic,
  SupportTicketPublic,
  UserPublic,
  UserQuotas,
  WebhookPublic,
} from '../shared/types.ts';
import type {
  IntegrationApiPublic,
  IntegrationAuditLogPublic,
  IntegrationCategoryPublic,
  IntegrationConnectionPublic,
  IntegrationCredentialHistoryEntry,
  IntegrationCredentialPublic,
  IntegrationDeliveryPublic,
  IntegrationEndpointPublic,
  IntegrationEnvironment,
  IntegrationEnvironmentPublic,
  IntegrationEventPublic,
  IntegrationLogPublic,
  IntegrationRouteTargetPublic,
  IntegrationSecurityConfig,
  IntegrationStatus,
  IntegrationWebhookPublic,
} from '../shared/integrations.ts';
import { DEFAULT_INTEGRATION_CATEGORIES } from '../shared/integrations.ts';
import { canDecryptSecret, encryptSecret, hashPassword, maskSecretHint } from './crypto.ts';
import { buildBrandedWebhookUrls, slugifyWebhookSlug } from './engine.ts';
import {
  ensurePostgresSchema,
  getDatabaseProviderLabel,
  isDatabaseConfigured,
  loadNeonStateSnapshot,
  sanitizeDbError,
  saveNeonStateSnapshotWithVersion,
  syncCoreEntitiesToPostgres,
  syncIntegrationsToPostgres,
} from '../db/index.ts';
import { loadConfig } from './config.ts';

export interface UserInternal {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  avatarUrl: string | null;
  phone?: string;
  company?: string;
  jobTitle?: string;
  website?: string;
  city?: string;
  country?: string;
  bio?: string;
  role: RoleName;
  adminPermissions?: string[];
  isStaff?: boolean;
  status: AccountStatus;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  twoFactorSecretEncrypted: string | null;
  twoFactorPendingSecretEncrypted?: string | null;
  twoFactorRecoveryCodeHashes?: string[];
  planId: string;
  quotas: UserQuotas;
  preferences: {
    emailAlerts: boolean;
    webhookFailureAlerts: boolean;
    timezone: string;
  };
  firebaseUid: string | null;
  betterAuthUserId?: string | null;
  failedLoginCount: number;
  lockedUntil: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
}

export interface SessionInternal {
  id: string;
  tokenHash: string;
  userId: string;
  scope: 'user' | 'admin';
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface VerificationTokenInternal {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface PasswordResetTokenInternal {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface MfaEnrollmentTokenInternal {
  tokenHash: string;
  userId: string;
  scope: 'admin' | 'user';
  failedAttempts: number;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface EmailChangeTokenInternal {
  tokenHash: string;
  userId: string;
  newEmail: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface UserNotificationInternal {
  id: string;
  userId: string;
  title: string;
  message: string;
  kind: 'security' | 'account' | 'system' | 'billing';
  read: boolean;
  createdAt: string;
}

export interface PrimaryApiInternal {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: PrimaryAuthType;
  authHeaderName: string;
  secretEncrypted: string;
  maskedSecretHint: string;
  customHeaders: Record<string, string>;
  allowedMethods: HttpMethod[];
  defaultParams: Record<string, string>;
  defaultPayload: string;
  endpoints: PrimaryApiEndpoint[];
  inboundWebhookToken: string;
  webhookSigningSecretEncrypted: string;
  pollingEnabled: boolean;
  pollingIntervalSec: number;
  pollingEventName: string;
  lastPolledAt: string | null;
  lastPollHash: string | null;
  status: 'active' | 'suspended';
  isManaged?: boolean;
  managedSlug?: string | null;
  accentColor?: string | null;
  managedRecords?: Array<Record<string, unknown>>;
  totalRequests: number;
  totalLatencyMs: number;
  lastTestAt?: string | null;
  lastTestStatus?: 'passed' | 'failed' | 'warning';
  lastTestHttpStatus?: number;
  lastTestLatencyMs?: number;
  lastTestError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SecondaryApiInternal {
  id: string;
  ownerId: string;
  primaryApiId: string;
  name: string;
  accentColor?: string | null;
  slug: string;
  webhookIngestToken: string;
  linkedWebhookId?: string | null;
  apiKeyHash: string;
  keyPrefix: string;
  status: 'active' | 'inactive';
  subscribedEvents: string[];
  allowedMethods: HttpMethod[];
  rateLimitPerMin: number;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  totalLatencyMs: number;
  lastUsedAt: string | null;
  lastTestAt?: string | null;
  lastTestStatus?: 'passed' | 'failed';
  lastTestHttpStatus?: number;
  lastTestLatencyMs?: number;
  lastTestError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookInternal {
  id: string;
  ownerId: string;
  name: string;
  accentColor?: string | null;
  slug?: string;
  direction: 'outbound' | 'inbound';
  targetUrl: string;
  ingestToken: string;
  primaryApiId: string | null;
  secondaryApiId: string | null;
  parentWebhookId?: string | null;
  variantIndex?: number | null;
  subscribedEvents: string[];
  customHeaders: Record<string, string>;
  authType: 'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header';
  authHeaderName?: string;
  method?: HttpMethod;
  signingSecretEncrypted: string;
  signingSecretHint: string;
  maxRetries: number;
  retryBackoffMs: number;
  status: 'active' | 'inactive';
  deliveredCount: number;
  failedCount: number;
  lastTriggeredAt: string | null;
  lastTestAt?: string | null;
  lastTestStatus?: 'passed' | 'failed';
  lastTestHttpStatus?: number;
  lastTestLatencyMs?: number;
  lastTestError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingInvoiceRecord {
  id: string;
  userId: string;
  planId: string;
  planName: string;
  amountEur: number;
  promoCode: string | null;
  status: 'paid' | 'trial' | 'pending';
  createdAt: string;
}

export interface LoginAttemptRecord {
  id: string;
  email: string;
  ipAddress: string;
  scope: 'user' | 'admin';
  success: boolean;
  reason: string;
  createdAt: string;
}

export interface RetryJobInternal {
  id: string;
  ownerId: string;
  deliveryId: string;
  webhookId: string;
  attempt: number;
  maxAttempts: number;
  nextRetryAt: string;
  status: 'pending' | 'processing' | 'done' | 'dead_letter';
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminNotificationRecord {
  id: string; title: string; message: string; kind: 'notification' | 'popup' | 'announcement' | 'advertisement' | 'cta';
  audience: 'all' | 'users' | 'staff'; actionUrl?: string | null; active: boolean; startsAt: string | null; endsAt: string | null; createdAt: string;
}
export interface ContentPageRecord {
  id: string; path: string; title: string; body: string; metaDescription: string; published: boolean; updatedAt: string;
}
export interface PageViewRecord {
  id: string; path: string; visitorHash: string; referrer: string; userAgent: string; createdAt: string;
}

export interface DatabaseState {
  users: UserInternal[];
  notifications: AdminNotificationRecord[];
  contentPages: ContentPageRecord[];
  pageViews: PageViewRecord[];
  sessions: SessionInternal[];
  verificationTokens: VerificationTokenInternal[];
  passwordResetTokens: PasswordResetTokenInternal[];
  mfaEnrollmentTokens?: MfaEnrollmentTokenInternal[];
  emailChangeTokens?: EmailChangeTokenInternal[];
  userNotifications?: UserNotificationInternal[];
  loginAttempts: LoginAttemptRecord[];
  plans: PlanRecord[];
  promoCodes: PromoCodeRecord[];
  invoices: BillingInvoiceRecord[];
  primaryApis: PrimaryApiInternal[];
  secondaryApis: SecondaryApiInternal[];
  webhooks: WebhookInternal[];
  eventDefinitions: EventDefinitionPublic[];
  deliveryLogs: DeliveryLogPublic[];
  requestLogs: RequestLogPublic[];
  inboundWebhookAttempts?: InboundWebhookAttemptPublic[];
  alertRules?: Record<string, AlertRulePublic>;
  auditLogs: AuditLogPublic[];
  supportTickets: SupportTicketPublic[];
  retryJobs: RetryJobInternal[];
  idempotencyKeys: Record<string, string>;
  settings: PlatformSettings;
  // Integrations Module collections (optional for seamless backward migration of existing snapshots)
  integrationCategories?: IntegrationCategoryPublic[];
  integrations?: IntegrationInternal[];
  integrationEnvironments?: IntegrationEnvironmentPublic[];
  integrationCredentials?: IntegrationCredentialInternal[];
  integrationApis?: IntegrationApiPublic[];
  integrationEndpoints?: IntegrationEndpointPublic[];
  integrationWebhooks?: IntegrationWebhookPublic[];
  integrationEvents?: IntegrationEventPublic[];
  integrationConnections?: Omit<IntegrationConnectionPublic, 'targets'>[];
  integrationRoutes?: IntegrationRouteTargetPublic[];
  integrationDeliveries?: IntegrationDeliveryPublic[];
  integrationLogs?: IntegrationLogPublic[];
  integrationAuditLogs?: IntegrationAuditLogPublic[];
}

export interface IntegrationInternal {
  id: string;
  ownerId: string;
  slug: string;
  name: string;
  color: string;
  logoUrl: string | null;
  description: string;
  category: string;
  environment: IntegrationEnvironment;
  environmentId: string;
  mainUrl: string;
  domain: string;
  status: IntegrationStatus;
  tags: string[];
  apiKeyHash: string;
  apiKeyPrefix: string;
  inboundWebhookToken: string;
  securityConfig: IntegrationSecurityConfig;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationCredentialInternal {
  id: string;
  integrationId: string;
  ownerId: string;
  name: string;
  type: IntegrationCredentialPublic['type'];
  origin: IntegrationCredentialPublic['origin'];
  direction: IntegrationCredentialPublic['direction'];
  environment: IntegrationEnvironment;
  valueEncrypted: string;
  valueHash: string;
  valueHint: string;
  previousValueEncrypted: string | null;
  previousValueHash: string | null;
  graceUntil: string | null;
  headerName: string;
  scopes: string[];
  status: IntegrationCredentialPublic['status'];
  expiresAt: string | null;
  lastUsedAt: string | null;
  history: IntegrationCredentialHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.apigrade-data');
const DATA_FILE = path.join(DATA_DIR, 'state.json');

export const DEFAULT_PLANS: PlanRecord[] = [
  {
    id: 'starter',
    name: 'Starter',
    audience: 'Para equipas em arranque',
    priceMonthlyEur: 0,
    maxPrimaryApis: 3,
    maxSecondaryPerPrimary: 10,
    maxWebhooks: 10,
    maxEventsPerMonth: 25_000,
    maxRequestsPerMonth: 50_000,
    trialDays: 0,
    active: true,
  },
  {
    id: 'growth',
    name: 'Growth',
    audience: 'Para operações em escala',
    priceMonthlyEur: 49,
    maxPrimaryApis: 15,
    maxSecondaryPerPrimary: 10,
    maxWebhooks: 50,
    maxEventsPerMonth: 500_000,
    maxRequestsPerMonth: 1_000_000,
    trialDays: 14,
    active: true,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    audience: 'Para infraestrutura crítica',
    priceMonthlyEur: 199,
    maxPrimaryApis: 100,
    maxSecondaryPerPrimary: 10,
    maxWebhooks: 500,
    maxEventsPerMonth: 10_000_000,
    maxRequestsPerMonth: 25_000_000,
    trialDays: 30,
    active: true,
  },
];

const SYSTEM_EVENTS: EventDefinitionPublic[] = [
  {
    id: 'evt_sys_payment_created',
    ownerId: null,
    eventName: 'payment.created',
    category: 'Pagamentos',
    description: 'Emitido quando uma nova intenção de pagamento é iniciada na API principal.',
    isSystem: true,
    samplePayload: { payment_id: 'pay_9021', amount: 14900, currency: 'EUR', status: 'pending' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_payment_success',
    ownerId: null,
    eventName: 'payment.success',
    category: 'Pagamentos',
    description: 'Emitido quando um pagamento é liquidado com sucesso.',
    isSystem: true,
    samplePayload: { payment_id: 'pay_9021', amount: 14900, currency: 'EUR', status: 'paid' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_payment_failed',
    ownerId: null,
    eventName: 'payment.failed',
    category: 'Pagamentos',
    description: 'Emitido quando uma cobrança é recusada ou falha no processamento.',
    isSystem: true,
    samplePayload: { payment_id: 'pay_9022', reason: 'insufficient_funds', status: 'failed' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_user_created',
    ownerId: null,
    eventName: 'user.created',
    category: 'Utilizadores',
    description: 'Emitido aquando da criação de uma nova conta de utilizador.',
    isSystem: true,
    samplePayload: { user_id: 'usr_482', email: 'cliente@empresa.pt' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_user_updated',
    ownerId: null,
    eventName: 'user.updated',
    category: 'Utilizadores',
    description: 'Emitido quando o perfil ou permissões de um utilizador são actualizados.',
    isSystem: true,
    samplePayload: { user_id: 'usr_482', changed_fields: ['email', 'plan'] },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_order_created',
    ownerId: null,
    eventName: 'order.created',
    category: 'Encomendas',
    description: 'Emitido quando uma nova encomenda é registada.',
    isSystem: true,
    samplePayload: { order_id: 'ord_771', total_eur: 89.5, items: 3 },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_order_completed',
    ownerId: null,
    eventName: 'order.completed',
    category: 'Encomendas',
    description: 'Emitido quando uma encomenda é concluída e entregue.',
    isSystem: true,
    samplePayload: { order_id: 'ord_771', status: 'completed' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_subscription_created',
    ownerId: null,
    eventName: 'subscription.created',
    category: 'Subscrições',
    description: 'Emitido quando uma subscrição recorrente é activada.',
    isSystem: true,
    samplePayload: { subscription_id: 'sub_301', plan: 'growth', cycle: 'monthly' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'evt_sys_subscription_cancelled',
    ownerId: null,
    eventName: 'subscription.cancelled',
    category: 'Subscrições',
    description: 'Emitido quando uma subscrição é cancelada pelo cliente ou sistema.',
    isSystem: true,
    samplePayload: { subscription_id: 'sub_301', cancelled_at: '2026-12-28T10:00:00Z' },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const DEFAULT_SETTINGS: PlatformSettings = {
  platformName: 'ApiGrade',
  supportEmail: 'suporte@apigrade.com',
  smtpConfigured: Boolean(process.env['SMTP_HOST']),
  smtpFrom: process.env['SMTP_FROM'] || 'no-reply@apigrade.com',
  maintenanceMode: false,
  maxLoginAttempts: 5,
  lockoutMinutes: 15,
  defaultRateLimitPerMin: 120,
  defaultWebhookRetries: 3,
  webhookTimeoutMs: 8000,
  enforceHttpsOutbound: true,
  notificationsEnabled: true,
  retentionRequestLogsDays: 30,
  retentionDeliveryLogsDays: 30,
  retentionInboundAttemptsDays: 14,
  retentionNotificationsDays: 60,
  retentionMetricsDays: 90,
  retentionAuditLogsDays: 180,
};

function createInitialState(): DatabaseState {
  return {
    users: [],
    notifications: [],
    contentPages: [],
    pageViews: [],
    sessions: [],
    verificationTokens: [],
    passwordResetTokens: [],
    mfaEnrollmentTokens: [],
    emailChangeTokens: [],
    userNotifications: [],
    loginAttempts: [],
    plans: structuredClone(DEFAULT_PLANS),
    promoCodes: [
      {
        id: 'promo_launch20',
        code: 'APIGRADE20',
        discountPercent: 20,
        maxUses: 100,
        usesCount: 0,
        expiresAt: null,
        active: true,
        createdAt: new Date().toISOString(),
      },
    ],
    invoices: [],
    primaryApis: [],
    secondaryApis: [],
    webhooks: [],
    eventDefinitions: structuredClone(SYSTEM_EVENTS),
    deliveryLogs: [],
    requestLogs: [],
    inboundWebhookAttempts: [],
    alertRules: {},
    auditLogs: [],
    supportTickets: [],
    retryJobs: [],
    idempotencyKeys: {},
    settings: { ...DEFAULT_SETTINGS },
    integrationCategories: DEFAULT_INTEGRATION_CATEGORIES.map((c) => ({
      id: `cat_sys_${c.slug}`,
      ownerId: null,
      slug: c.slug,
      name: c.name,
      color: c.color,
      description: c.description,
      isSystem: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })),
    integrations: [],
    integrationEnvironments: [],
    integrationCredentials: [],
    integrationApis: [],
    integrationEndpoints: [],
    integrationWebhooks: [],
    integrationEvents: [],
    integrationConnections: [],
    integrationRoutes: [],
    integrationDeliveries: [],
    integrationLogs: [],
    integrationAuditLogs: [],
  };
}

class ApiGradeStore {
  public state: DatabaseState;
  private initialized = false;
  private snapshotVersion: number | null = null;
  private pendingNeonSync: NodeJS.Timeout | null = null;
  private writeInFlight: Promise<void> | null = null;
  private dirtyRevision = 0;
  private flushedRevision = 0;
  private lastRemoteCheckAt = 0;
  private deletedIds: {
    primaryApis: Set<string>;
    secondaryApis: Set<string>;
    webhooks: Set<string>;
    eventDefinitions: Set<string>;
    integrations: Set<string>;
    integrationCredentials: Set<string>;
    integrationApis: Set<string>;
    integrationEndpoints: Set<string>;
    integrationWebhooks: Set<string>;
    integrationEvents: Set<string>;
    integrationConnections: Set<string>;
    integrationRoutes: Set<string>;
    integrationCategories: Set<string>;
  } = {
    primaryApis: new Set(),
    secondaryApis: new Set(),
    webhooks: new Set(),
    eventDefinitions: new Set(),
    integrations: new Set(),
    integrationCredentials: new Set(),
    integrationApis: new Set(),
    integrationEndpoints: new Set(),
    integrationWebhooks: new Set(),
    integrationEvents: new Set(),
    integrationConnections: new Set(),
    integrationRoutes: new Set(),
    integrationCategories: new Set(),
  };
  private postgresSchemaMissing = false;
  private warnedSchemaMissing = false;
  private schemaTablesPresent: number | null = null;
  private schemaTablesRequired: number | null = null;

  constructor() {
    const cfg = loadConfig();
    this.state = cfg.effectivePersistence === 'local_json' ? this.loadLocalFile() : createInitialState();
    this.bootstrapAdminFromEnvIfConfigured();
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    const cfg = loadConfig();
    if (cfg.effectivePersistence === 'postgres' && isDatabaseConfigured()) {
      try {
        const schemaStatus = await ensurePostgresSchema();
        this.schemaTablesPresent = schemaStatus.presentCount;
        this.schemaTablesRequired = schemaStatus.requiredCount;
        if (schemaStatus.ok) {
          this.postgresSchemaMissing = false;
          if (schemaStatus.applied) {
            console.log(
              `[ApiGrade Postgres] Migração inicial segura aplicada (${schemaStatus.appliedStatements} instruções; ${schemaStatus.presentCount}/${schemaStatus.requiredCount} tabelas verificadas).`
            );
          } else {
            console.log(
              `[ApiGrade Postgres] Esquema PostgreSQL verificado (${schemaStatus.presentCount}/${schemaStatus.requiredCount} tabelas presentes).`
            );
          }
        } else {
          this.postgresSchemaMissing = true;
          console.warn(
            `[ApiGrade Postgres] Ainda faltam tabelas após a migração (${schemaStatus.missingTables.length}): ${schemaStatus.missingTables.join(', ')}`
          );
        }

        const remote = await loadNeonStateSnapshot<Partial<DatabaseState>>();
        if (remote && typeof remote === 'object' && remote.payload) {
          this.snapshotVersion = remote.version;
          const initial = createInitialState();
          this.state = {
            ...initial,
            ...remote.payload,
            notifications: Array.isArray(remote.payload.notifications) ? remote.payload.notifications : [],
            contentPages: Array.isArray(remote.payload.contentPages) ? remote.payload.contentPages : [],
            pageViews: Array.isArray(remote.payload.pageViews) ? remote.payload.pageViews : [],
            retryJobs: Array.isArray(remote.payload.retryJobs) ? remote.payload.retryJobs : [],
            mfaEnrollmentTokens: Array.isArray(remote.payload.mfaEnrollmentTokens)
              ? remote.payload.mfaEnrollmentTokens
              : [],
            emailChangeTokens: Array.isArray(remote.payload.emailChangeTokens)
              ? remote.payload.emailChangeTokens
              : [],
            userNotifications: Array.isArray(remote.payload.userNotifications)
              ? remote.payload.userNotifications
              : [],
            inboundWebhookAttempts: Array.isArray(remote.payload.inboundWebhookAttempts)
              ? remote.payload.inboundWebhookAttempts
              : [],
            alertRules:
              remote.payload.alertRules && typeof remote.payload.alertRules === 'object'
                ? remote.payload.alertRules
                : {},
            settings: { ...initial.settings, ...(remote.payload.settings ?? {}) },
          };
          this.state.notifications ??= [];
          this.state.contentPages ??= [];
          this.state.pageViews ??= [];
          this.state.mfaEnrollmentTokens ??= [];
          this.state.emailChangeTokens ??= [];
          this.state.userNotifications ??= [];
          this.state.inboundWebhookAttempts ??= [];
          this.state.alertRules ??= {};
          this.ensureIntegrationCollections();
          this.bootstrapAdminFromEnvIfConfigured();
        } else if (schemaStatus.ok) {
          // Fresh empty PostgreSQL database: preserve valid local state (if any) and seed snapshot v1
          this.state = this.loadLocalFile();
          this.state.notifications ??= [];
          this.state.contentPages ??= [];
          this.state.pageViews ??= [];
          this.state.mfaEnrollmentTokens ??= [];
          this.state.emailChangeTokens ??= [];
          this.state.userNotifications ??= [];
          this.state.inboundWebhookAttempts ??= [];
          this.state.alertRules ??= {};
          this.ensureIntegrationCollections();
          this.bootstrapAdminFromEnvIfConfigured();
          if (this.pendingNeonSync) {
            clearTimeout(this.pendingNeonSync);
            this.pendingNeonSync = null;
          }
          await this.persistToPostgresWithCas();
          console.log(
            `[ApiGrade Postgres] Estado inicial persistido no PostgreSQL (snapshot v${this.snapshotVersion ?? 1}).`
          );
        }
      } catch (err) {
        const info = sanitizeDbError(err);
        if (info.code === '42P01') {
          this.postgresSchemaMissing = true;
          this.warnSchemaMissingOnce();
        }
        if (cfg.isProduction && cfg.persistenceMode === 'postgres') {
          throw new Error(
            `Falha crítica ao ligar ao PostgreSQL em produção (${info.code ?? 'DB_ERROR'}): ${info.summary}`
          );
        }
        if (info.code !== '42P01') {
          console.warn(
            '[ApiGrade Postgres] Falha ao inicializar esquema/snapshot — usando estado local:',
            info.code ? `${info.code}: ${info.summary}` : info.summary
          );
        }
        this.state = this.loadLocalFile();
      }
    } else {
      this.state = this.loadLocalFile();
    }
    this.state.notifications ??= [];
    this.state.contentPages ??= [];
    this.state.pageViews ??= [];
    this.state.mfaEnrollmentTokens ??= [];
    this.state.emailChangeTokens ??= [];
    this.state.userNotifications ??= [];
    this.bootstrapAdminFromEnvIfConfigured();
  }

  public getSnapshotVersion(): number | null {
    return this.snapshotVersion;
  }

  public getPersistenceStatus(): {
    mode: 'neon_postgres' | 'postgres' | 'local_json';
    configuredMode: string;
    snapshotVersion: number | null;
    schemaTables?: { present: number; required: number } | null;
  } {
    const cfg = loadConfig();
    return {
      mode: cfg.effectivePersistence === 'postgres' ? getDatabaseProviderLabel() : 'local_json',
      configuredMode: cfg.persistenceMode,
      snapshotVersion: this.snapshotVersion,
      schemaTables:
        this.schemaTablesPresent !== null && this.schemaTablesRequired !== null
          ? { present: this.schemaTablesPresent, required: this.schemaTablesRequired }
          : null,
    };
  }

  public ensureIntegrationCollections(): void {
    const initial = createInitialState();
    if (!Array.isArray(this.state.integrationCategories) || this.state.integrationCategories.length === 0) {
      this.state.integrationCategories = initial.integrationCategories ?? [];
    }
    this.state.integrations ??= [];
    this.state.integrationEnvironments ??= [];
    this.state.integrationCredentials ??= [];
    this.state.integrationApis ??= [];
    this.state.integrationEndpoints ??= [];
    this.state.integrationWebhooks ??= [];
    this.state.integrationEvents ??= [];
    this.state.integrationConnections ??= [];
    this.state.integrationRoutes ??= [];
    this.state.integrationDeliveries ??= [];
    this.state.integrationLogs ??= [];
    this.state.integrationAuditLogs ??= [];
  }

  public markDeleted(
    bucket:
      | 'primaryApis'
      | 'secondaryApis'
      | 'webhooks'
      | 'eventDefinitions'
      | 'integrations'
      | 'integrationCredentials'
      | 'integrationApis'
      | 'integrationEndpoints'
      | 'integrationWebhooks'
      | 'integrationEvents'
      | 'integrationConnections'
      | 'integrationRoutes'
      | 'integrationCategories',
    id: string
  ): void {
    if (id) this.deletedIds[bucket].add(id);
  }

  private clearDeletedTombstones(): void {
    for (const key of Object.keys(this.deletedIds) as Array<keyof typeof this.deletedIds>) {
      this.deletedIds[key].clear();
    }
  }

  private normalizeRemoteState(payload: Partial<DatabaseState>): DatabaseState {
    const initial = createInitialState();
    return {
      ...initial,
      ...payload,
      notifications: Array.isArray(payload.notifications) ? payload.notifications : [],
      contentPages: Array.isArray(payload.contentPages) ? payload.contentPages : [],
      pageViews: Array.isArray(payload.pageViews) ? payload.pageViews : [],
      retryJobs: Array.isArray(payload.retryJobs) ? payload.retryJobs : [],
      mfaEnrollmentTokens: Array.isArray(payload.mfaEnrollmentTokens)
        ? payload.mfaEnrollmentTokens
        : [],
      emailChangeTokens: Array.isArray(payload.emailChangeTokens)
        ? payload.emailChangeTokens
        : [],
      userNotifications: Array.isArray(payload.userNotifications)
        ? payload.userNotifications
        : [],
      inboundWebhookAttempts: Array.isArray(payload.inboundWebhookAttempts)
        ? payload.inboundWebhookAttempts
        : [],
      alertRules:
        payload.alertRules && typeof payload.alertRules === 'object' ? payload.alertRules : {},
      settings: { ...initial.settings, ...(payload.settings ?? {}) },
      integrationCategories:
        Array.isArray(payload.integrationCategories) && payload.integrationCategories.length > 0
          ? payload.integrationCategories
          : initial.integrationCategories,
      integrations: Array.isArray(payload.integrations) ? payload.integrations : [],
      integrationEnvironments: Array.isArray(payload.integrationEnvironments)
        ? payload.integrationEnvironments
        : [],
      integrationCredentials: Array.isArray(payload.integrationCredentials)
        ? payload.integrationCredentials
        : [],
      integrationApis: Array.isArray(payload.integrationApis) ? payload.integrationApis : [],
      integrationEndpoints: Array.isArray(payload.integrationEndpoints)
        ? payload.integrationEndpoints
        : [],
      integrationWebhooks: Array.isArray(payload.integrationWebhooks)
        ? payload.integrationWebhooks
        : [],
      integrationEvents: Array.isArray(payload.integrationEvents) ? payload.integrationEvents : [],
      integrationConnections: Array.isArray(payload.integrationConnections)
        ? payload.integrationConnections
        : [],
      integrationRoutes: Array.isArray(payload.integrationRoutes) ? payload.integrationRoutes : [],
      integrationDeliveries: Array.isArray(payload.integrationDeliveries)
        ? payload.integrationDeliveries
        : [],
      integrationLogs: Array.isArray(payload.integrationLogs) ? payload.integrationLogs : [],
      integrationAuditLogs: Array.isArray(payload.integrationAuditLogs)
        ? payload.integrationAuditLogs
        : [],
    };
  }

  private mergeById<T extends { id: string; updatedAt?: string; createdAt?: string; lastSeenAt?: string }>(
    remote: T[],
    local: T[],
    tombstones?: Set<string>
  ): T[] {
    const map = new Map<string, T>();
    const ts = (item: T): number => {
      const raw = item.updatedAt || item.lastSeenAt || item.createdAt || '';
      const parsed = raw ? Date.parse(raw) : 0;
      return Number.isFinite(parsed) ? parsed : 0;
    };
    for (const r of remote) {
      if (tombstones?.has(r.id)) continue;
      map.set(r.id, r);
    }
    for (const l of local) {
      if (tombstones?.has(l.id)) continue;
      const existing = map.get(l.id);
      if (!existing || ts(l) >= ts(existing)) {
        map.set(l.id, l);
      }
    }
    return [...map.values()].sort((a, b) => ts(b) - ts(a));
  }

  private mergeRemoteIntoLocal(remote: DatabaseState): void {
    this.state = {
      ...remote,
      plans: this.mergeById(remote.plans as Array<{ id: string }>, this.state.plans as Array<{ id: string }>) as DatabaseState['plans'],
      users: this.mergeById(
        remote.users as Array<{ id: string; createdAt?: string; lastActivityAt?: string | null }>,
        this.state.users as Array<{ id: string; createdAt?: string; lastActivityAt?: string | null }>
      ) as DatabaseState['users'],
      sessions: this.mergeById(remote.sessions, this.state.sessions).slice(0, 500),
      primaryApis: this.mergeById(remote.primaryApis, this.state.primaryApis, this.deletedIds.primaryApis),
      secondaryApis: this.mergeById(remote.secondaryApis, this.state.secondaryApis, this.deletedIds.secondaryApis),
      webhooks: this.mergeById(remote.webhooks, this.state.webhooks, this.deletedIds.webhooks),
      eventDefinitions: this.mergeById(
        remote.eventDefinitions,
        this.state.eventDefinitions,
        this.deletedIds.eventDefinitions
      ),
      deliveryLogs: this.mergeById(remote.deliveryLogs, this.state.deliveryLogs).slice(0, 1000),
      requestLogs: this.mergeById(remote.requestLogs, this.state.requestLogs).slice(0, 1000),
      inboundWebhookAttempts: this.mergeById(
        remote.inboundWebhookAttempts ?? [],
        this.state.inboundWebhookAttempts ?? []
      ).slice(0, 300),
      auditLogs: this.mergeById(remote.auditLogs, this.state.auditLogs).slice(0, 500),
      notifications: this.mergeById(remote.notifications, this.state.notifications),
      userNotifications: this.mergeById(
        remote.userNotifications ?? [],
        this.state.userNotifications ?? []
      ).slice(0, 500),
      supportTickets: this.mergeById(remote.supportTickets, this.state.supportTickets),
      invoices: this.mergeById(remote.invoices, this.state.invoices),
      contentPages: this.mergeById(remote.contentPages, this.state.contentPages),
      pageViews: this.mergeById(remote.pageViews, this.state.pageViews).slice(0, 2000),
      retryJobs: this.mergeById(remote.retryJobs, this.state.retryJobs),
      promoCodes: this.mergeById(remote.promoCodes, this.state.promoCodes),
      verificationTokens: this.mergeTokensByHash(remote.verificationTokens, this.state.verificationTokens),
      passwordResetTokens: this.mergeTokensByHash(remote.passwordResetTokens, this.state.passwordResetTokens),
      mfaEnrollmentTokens: this.mergeTokensByHash(
        remote.mfaEnrollmentTokens ?? [],
        this.state.mfaEnrollmentTokens ?? []
      ),
      emailChangeTokens: this.mergeTokensByHash(
        remote.emailChangeTokens ?? [],
        this.state.emailChangeTokens ?? []
      ),
      idempotencyKeys: { ...(remote.idempotencyKeys ?? {}), ...(this.state.idempotencyKeys ?? {}) },
      alertRules: { ...(remote.alertRules ?? {}), ...(this.state.alertRules ?? {}) },
      settings: { ...remote.settings, ...this.state.settings },
      integrationCategories: this.mergeById(
        remote.integrationCategories ?? [],
        this.state.integrationCategories ?? [],
        this.deletedIds.integrationCategories
      ),
      integrations: this.mergeById(
        remote.integrations ?? [],
        this.state.integrations ?? [],
        this.deletedIds.integrations
      ),
      integrationEnvironments: this.mergeById(
        remote.integrationEnvironments ?? [],
        this.state.integrationEnvironments ?? []
      ),
      integrationCredentials: this.mergeById(
        remote.integrationCredentials ?? [],
        this.state.integrationCredentials ?? [],
        this.deletedIds.integrationCredentials
      ),
      integrationApis: this.mergeById(
        remote.integrationApis ?? [],
        this.state.integrationApis ?? [],
        this.deletedIds.integrationApis
      ),
      integrationEndpoints: this.mergeById(
        remote.integrationEndpoints ?? [],
        this.state.integrationEndpoints ?? [],
        this.deletedIds.integrationEndpoints
      ),
      integrationWebhooks: this.mergeById(
        remote.integrationWebhooks ?? [],
        this.state.integrationWebhooks ?? [],
        this.deletedIds.integrationWebhooks
      ),
      integrationEvents: this.mergeById(
        remote.integrationEvents ?? [],
        this.state.integrationEvents ?? [],
        this.deletedIds.integrationEvents
      ).slice(0, 1500),
      integrationConnections: this.mergeById(
        remote.integrationConnections ?? [],
        this.state.integrationConnections ?? [],
        this.deletedIds.integrationConnections
      ),
      integrationRoutes: this.mergeById(
        remote.integrationRoutes ?? [],
        this.state.integrationRoutes ?? [],
        this.deletedIds.integrationRoutes
      ),
      integrationDeliveries: this.mergeById(
        remote.integrationDeliveries ?? [],
        this.state.integrationDeliveries ?? []
      ).slice(0, 1500),
      integrationLogs: this.mergeById(
        remote.integrationLogs ?? [],
        this.state.integrationLogs ?? []
      ).slice(0, 1500),
      integrationAuditLogs: this.mergeById(
        remote.integrationAuditLogs ?? [],
        this.state.integrationAuditLogs ?? []
      ).slice(0, 1000),
    };
  }

  private mergeTokensByHash<T extends { tokenHash: string; usedAt?: string | null; consumedAt?: string | null }>(
    remote: T[],
    local: T[]
  ): T[] {
    const map = new Map<string, T>();
    for (const r of remote) map.set(r.tokenHash, r);
    for (const l of local) {
      const existing = map.get(l.tokenHash);
      if (!existing) {
        map.set(l.tokenHash, l);
      } else if ((l.usedAt && !existing.usedAt) || (l.consumedAt && !existing.consumedAt)) {
        map.set(l.tokenHash, l);
      }
    }
    return [...map.values()];
  }

  public async syncFromPostgresIfNewer(force = false): Promise<boolean> {
    const cfg = loadConfig();
    if (cfg.effectivePersistence !== 'postgres' || !isDatabaseConfigured() || this.postgresSchemaMissing) {
      return false;
    }
    const now = Date.now();
    if (!force && now - this.lastRemoteCheckAt < 1500) {
      return false;
    }
    this.lastRemoteCheckAt = now;
    // Wait for any active write first so we don't overwrite in-progress local mutations
    if (this.writeInFlight) {
      await this.writeInFlight.catch(() => undefined);
    }
    try {
      const remote = await loadNeonStateSnapshot<Partial<DatabaseState>>();
      if (!remote || !remote.payload) return false;
      if (this.snapshotVersion !== null && remote.version <= this.snapshotVersion) {
        return false;
      }
      const normalized = this.normalizeRemoteState(remote.payload);
      if (this.dirtyRevision > this.flushedRevision) {
        this.mergeRemoteIntoLocal(normalized);
      } else {
        this.state = normalized;
      }
      this.snapshotVersion = remote.version;
      this.bootstrapAdminFromEnvIfConfigured();
      return true;
    } catch (err) {
      const info = sanitizeDbError(err);
      console.warn(
        '[ApiGrade Postgres] Falha ao sincronizar snapshot remoto:',
        info.code ? `${info.code}: ${info.summary}` : info.summary
      );
      return false;
    }
  }

  private async persistToPostgresWithCas(): Promise<void> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const result = await saveNeonStateSnapshotWithVersion(this.state, this.snapshotVersion);
      if (result.ok) {
        this.snapshotVersion = result.version;
        this.clearDeletedTombstones();
        try {
          const syncResult = await syncCoreEntitiesToPostgres({
            plans: this.state.plans,
            users: this.state.users,
            sessions: this.state.sessions,
            primaryApis: this.state.primaryApis,
            secondaryApis: this.state.secondaryApis,
            webhooks: this.state.webhooks,
            settings: this.state.settings as unknown as Record<string, unknown>,
          });
          this.ensureIntegrationCollections();
          const mapOwner = (id: string) => syncResult.userIdMap.get(id) ?? id;
          await syncIntegrationsToPostgres({
            categories: (this.state.integrationCategories ?? []).map((c) => ({
              ...c,
              ownerId: c.ownerId ? mapOwner(c.ownerId) : null,
            })),
            integrations: (this.state.integrations ?? []).map((i) => ({ ...i, ownerId: mapOwner(i.ownerId) })),
            environments: (this.state.integrationEnvironments ?? []).map((e) => ({ ...e, ownerId: mapOwner(e.ownerId) })),
            credentials: (this.state.integrationCredentials ?? []).map((cr) => ({ ...cr, ownerId: mapOwner(cr.ownerId) })),
            apis: (this.state.integrationApis ?? []).map((a) => ({ ...a, ownerId: mapOwner(a.ownerId) })),
            endpoints: (this.state.integrationEndpoints ?? []).map((ep) => ({ ...ep, ownerId: mapOwner(ep.ownerId) })),
            webhooks: (this.state.integrationWebhooks ?? []).map((w) => ({ ...w, ownerId: mapOwner(w.ownerId) })),
            connections: (this.state.integrationConnections ?? []).map((cn) => ({ ...cn, ownerId: mapOwner(cn.ownerId) })),
            routes: (this.state.integrationRoutes ?? []).map((r) => ({ ...r, ownerId: mapOwner(r.ownerId) })),
            validUserIds: syncResult.syncedUserIds,
          });
        } catch (syncErr) {
          const info = sanitizeDbError(syncErr);
          console.warn(
            '[ApiGrade Postgres] Snapshot gravado (v' +
              result.version +
              '), mas aviso na sincronização relacional:',
            info.code ? `${info.code}: ${info.summary}` : info.summary
          );
        }
        return;
      }

      console.warn(
        `[ApiGrade Postgres] Conflito CAS na tentativa ${attempt}/${maxAttempts} (esperada v${this.snapshotVersion ?? 'nova'}, remota v${result.currentVersion}). A recarregar e fundir alterações...`
      );
      const remote = await loadNeonStateSnapshot<Partial<DatabaseState>>();
      if (!remote || !remote.payload) {
        this.snapshotVersion = result.currentVersion;
        continue;
      }
      const normalized = this.normalizeRemoteState(remote.payload);
      this.mergeRemoteIntoLocal(normalized);
      this.snapshotVersion = remote.version;
    }
    throw new Error(
      `Conflito persistente de concorrência ao gravar estado no PostgreSQL após ${maxAttempts} tentativas. Tente novamente.`
    );
  }

  private enqueuePostgresWrite(): Promise<void> {
    if (this.writeInFlight) {
      return this.writeInFlight;
    }
    const runner = (async () => {
      try {
        while (true) {
          const targetRevision = this.dirtyRevision;
          await this.persistToPostgresWithCas();
          this.flushedRevision = targetRevision;
          if (this.dirtyRevision === targetRevision) break;
        }
      } finally {
        this.writeInFlight = null;
      }
    })();
    this.writeInFlight = runner;
    return runner;
  }

  public async flush(): Promise<void> {
    const cfg = loadConfig();
    if (this.pendingNeonSync) {
      clearTimeout(this.pendingNeonSync);
      this.pendingNeonSync = null;
    }
    if (cfg.effectivePersistence === 'postgres' && isDatabaseConfigured() && !this.postgresSchemaMissing) {
      try {
        // Ensure at least one write runs if called directly after in-place mutations
        this.dirtyRevision += 1;
        while (this.flushedRevision < this.dirtyRevision) {
          await this.enqueuePostgresWrite();
        }
      } catch (err) {
        const info = sanitizeDbError(err);
        if (info.code === '42P01') {
          this.postgresSchemaMissing = true;
          this.warnSchemaMissingOnce();
        } else {
          console.error(
            '[ApiGrade Postgres] Falha ao persistir estado no PostgreSQL:',
            info.code ? `${info.code}: ${info.summary}` : info.summary
          );
          if (cfg.effectivePersistence === 'postgres') {
            throw new Error(
              `Falha ao guardar os dados no Neon PostgreSQL (${info.code ?? 'DB_ERROR'}): ${info.summary}`
            );
          }
        }
      }
    }
    if (cfg.effectivePersistence === 'local_json' || this.postgresSchemaMissing || !cfg.isProduction) {
      this.saveLocalOnly();
    }
  }

  private warnSchemaMissingOnce(): void {
    if (this.warnedSchemaMissing) return;
    this.warnedSchemaMissing = true;
    console.warn(
      '[ApiGrade Postgres] As tabelas PostgreSQL ainda não existem (erro 42P01). Aplique drizzle/0000_initial.sql e reinicie o servidor para activar a persistência no Neon. Sync diferido pausado para evitar erros repetidos.'
    );
  }

  public exportStateSnapshot(): { json: string; sha256: string } {
    const json = JSON.stringify(this.state, null, 2);
    const sha256 = crypto.createHash('sha256').update(json, 'utf8').digest('hex');
    return { json, sha256 };
  }

  private loadLocalFile(): DatabaseState {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DatabaseState>;
        const initial = createInitialState();
        return {
          ...initial,
          ...parsed,
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
          contentPages: Array.isArray(parsed.contentPages) ? parsed.contentPages : [],
          pageViews: Array.isArray(parsed.pageViews) ? parsed.pageViews : [],
          retryJobs: Array.isArray(parsed.retryJobs) ? parsed.retryJobs : [],
          mfaEnrollmentTokens: Array.isArray(parsed.mfaEnrollmentTokens) ? parsed.mfaEnrollmentTokens : [],
          emailChangeTokens: Array.isArray(parsed.emailChangeTokens) ? parsed.emailChangeTokens : [],
          userNotifications: Array.isArray(parsed.userNotifications) ? parsed.userNotifications : [],
          inboundWebhookAttempts: Array.isArray(parsed.inboundWebhookAttempts)
            ? parsed.inboundWebhookAttempts
            : [],
          alertRules:
            parsed.alertRules && typeof parsed.alertRules === 'object' ? parsed.alertRules : {},
          settings: { ...initial.settings, ...(parsed.settings ?? {}) },
        };
      }
    } catch (err) {
      console.error('Failed to load ApiGrade state file, starting fresh:', err);
    }
    return createInitialState();
  }

  private bootstrapAdminFromEnvIfConfigured(): void {
    const email = process.env['APIGRADE_ADMIN_BOOTSTRAP_EMAIL']?.trim().toLowerCase();
    const password = process.env['APIGRADE_ADMIN_BOOTSTRAP_PASSWORD']?.trim();
    const totpSecret = process.env['APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET']?.trim().toUpperCase() ?? '';
    if (!email || !password) return;
    // Strictly validate email format and reject accidentally pasted keys/secrets (never log the value)
    if (
      email.length > 160 ||
      /[\r\n]/.test(email) ||
      email.includes('private key') ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      console.warn(
        '[ApiGrade Security] APIGRADE_ADMIN_BOOTSTRAP_EMAIL não contém um endereço de e-mail válido. Bootstrap ignorado por segurança (verifique a Secret e rode qualquer chave eventualmente colada por engano).'
      );
      return;
    }
    const exists = this.state.users.some((u) => u.role === 'super_admin');
    if (exists) return;
    if (process.env['NODE_ENV'] === 'production' && !totpSecret) {
      console.error(
        '[ApiGrade Security] Bootstrap de Super Admin por variáveis de ambiente bloqueado em produção sem APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET (2FA obrigatório).'
      );
      return;
    }

    const enterprise = this.state.plans.find((p) => p.id === 'enterprise') ?? DEFAULT_PLANS[2];
    const now = new Date().toISOString();
    this.state.users.push({
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName: 'Super Administrador',
      email,
      passwordHash: hashPassword(password),
      avatarUrl: null,
      role: 'super_admin',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: Boolean(totpSecret),
      twoFactorSecretEncrypted: totpSecret ? encryptSecret(totpSecret) : null,
      planId: enterprise.id,
      quotas: {
        maxPrimaryApis: enterprise.maxPrimaryApis,
        maxSecondaryPerPrimary: enterprise.maxSecondaryPerPrimary,
        maxWebhooks: enterprise.maxWebhooks,
        maxEventsPerMonth: enterprise.maxEventsPerMonth,
        maxRequestsPerMonth: enterprise.maxRequestsPerMonth,
      },
      preferences: {
        emailAlerts: true,
        webhookFailureAlerts: true,
        timezone: 'Europe/Lisbon',
      },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: null,
    });
    this.save();
  }

  private saveLocalOnly(): void {
    const serialized = JSON.stringify(this.state, null, 2);
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, serialized, 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      try {
        const fallbackDir = path.join(os.tmpdir(), 'apigrade-data');
        const fallbackFile = path.join(fallbackDir, 'state.json');
        if (!fs.existsSync(fallbackDir)) {
          fs.mkdirSync(fallbackDir, { recursive: true });
        }
        fs.writeFileSync(fallbackFile, serialized, 'utf8');
      } catch {
        console.error('Failed to persist ApiGrade state:', err);
      }
    }
  }

  public schedulePersist(): void {
    this.save();
  }

  public save(): void {
    this.dirtyRevision += 1;
    const cfg = loadConfig();
    if (cfg.effectivePersistence === 'local_json' || this.postgresSchemaMissing) {
      this.saveLocalOnly();
    }
    if (
      cfg.effectivePersistence === 'postgres' &&
      isDatabaseConfigured() &&
      !this.postgresSchemaMissing &&
      !this.pendingNeonSync
    ) {
      this.pendingNeonSync = setTimeout(() => {
        this.pendingNeonSync = null;
        void this.enqueuePostgresWrite().catch((err) => {
          const info = sanitizeDbError(err);
          if (info.code === '42P01') {
            this.postgresSchemaMissing = true;
            this.warnSchemaMissingOnce();
            return;
          }
          console.error(
            '[ApiGrade Postgres] Sync diferido falhou — use await store.flush() em operações críticas:',
            info.code ? `${info.code}: ${info.summary}` : info.summary
          );
        });
      }, 150);
      this.pendingNeonSync.unref?.();
    }
  }

  public hasSuperAdmin(): boolean {
    return this.state.users.some((u) => u.role === 'super_admin' && u.status !== 'deleted');
  }

  public addAudit(entry: Omit<AuditLogPublic, 'id' | 'createdAt'>): AuditLogPublic {
    const record: AuditLogPublic = {
      ...entry,
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(record);
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs.length = 500;
    }
    this.save();
    return record;
  }

  public addUserNotification(
    entry: Omit<UserNotificationInternal, 'id' | 'read' | 'createdAt'>
  ): UserNotificationInternal {
    this.state.userNotifications ??= [];
    const record: UserNotificationInternal = {
      ...entry,
      id: `unot_${crypto.randomBytes(6).toString('hex')}`,
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.state.userNotifications.unshift(record);
    if (this.state.userNotifications.length > 500) {
      this.state.userNotifications.length = 500;
    }
    this.save();
    return record;
  }

  public getAlertRule(ownerId: string): AlertRulePublic {
    const existing = this.state.alertRules?.[ownerId];
    return {
      enabled: existing?.enabled ?? true,
      inboundAuthFailureThreshold: Math.max(1, Math.min(50, existing?.inboundAuthFailureThreshold ?? 3)),
      outboundFailureThreshold: Math.max(1, Math.min(50, existing?.outboundFailureThreshold ?? 3)),
      windowMinutes: Math.max(5, Math.min(1440, existing?.windowMinutes ?? 15)),
    };
  }

  public recordInboundWebhookAttempt(
    entry: Omit<InboundWebhookAttemptPublic, 'id' | 'createdAt'>
  ): InboundWebhookAttemptPublic {
    this.state.inboundWebhookAttempts ??= [];
    const nowMs = Date.now();
    const record: InboundWebhookAttemptPublic = {
      ...entry,
      id: `inb_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: new Date(nowMs).toISOString(),
    };
    this.state.inboundWebhookAttempts.unshift(record);
    if (this.state.inboundWebhookAttempts.length > 300) {
      this.state.inboundWebhookAttempts.length = 300;
    }

    // Automatic in-app alert rule for repeated inbound webhook rejections (auth / timestamp / rate-limit)
    if (entry.outcome === 'rejected' && entry.ownerId) {
      const rule = this.getAlertRule(entry.ownerId);
      const user = this.state.users.find((u) => u.id === entry.ownerId);
      if (rule.enabled && user?.preferences.webhookFailureAlerts !== false) {
        const windowStart = nowMs - rule.windowMinutes * 60_000;
        const recentFailures = this.state.inboundWebhookAttempts.filter(
          (a) =>
            a.ownerId === entry.ownerId &&
            a.slug === entry.slug &&
            a.outcome === 'rejected' &&
            Date.parse(a.createdAt) >= windowStart
        ).length;
        const alertTitle = `Falhas repetidas no webhook ${entry.webhookName}`;
        const alreadyAlerted = (this.state.userNotifications ?? []).some(
          (n) =>
            n.userId === entry.ownerId &&
            n.title === alertTitle &&
            Date.parse(n.createdAt) >= windowStart
        );
        if (recentFailures >= rule.inboundAuthFailureThreshold && !alreadyAlerted) {
          this.addUserNotification({
            userId: entry.ownerId,
            kind: 'security',
            title: alertTitle,
            message: `${recentFailures} pedidos rejeitados nos últimos ${rule.windowMinutes} min em /webhooks/${entry.slug}. Último motivo: ${entry.errorReason || `HTTP ${entry.httpStatus}`}. Abra Logs & DLQ → Inspetor de Entrada para diagnosticar.`,
          });
        }
      }
    }

    this.save();
    return record;
  }

  public checkOutboundFailureAlert(
    ownerId: string,
    webhookId: string,
    webhookName: string,
    httpStatus: number,
    errorMessage: string | null
  ): void {
    const rule = this.getAlertRule(ownerId);
    const user = this.state.users.find((u) => u.id === ownerId);
    if (!rule.enabled || user?.preferences.webhookFailureAlerts === false) return;

    const windowStart = Date.now() - rule.windowMinutes * 60_000;
    const recentFailures = this.state.deliveryLogs.filter(
      (d) =>
        d.ownerId === ownerId &&
        d.webhookId === webhookId &&
        (d.status === 'dead_letter' || d.status === 'retrying' || (d.httpStatus > 0 && d.httpStatus >= 400)) &&
        Date.parse(d.updatedAt || d.createdAt) >= windowStart
    ).length;

    const alertTitle = `Falhas de entrega no webhook ${webhookName}`;
    const alreadyAlerted = (this.state.userNotifications ?? []).some(
      (n) =>
        n.userId === ownerId &&
        n.title === alertTitle &&
        Date.parse(n.createdAt) >= windowStart
    );
    if (recentFailures >= rule.outboundFailureThreshold && !alreadyAlerted) {
      this.addUserNotification({
        userId: ownerId,
        kind: 'system',
        title: alertTitle,
        message: `${recentFailures} falhas de entrega nos últimos ${rule.windowMinutes} min (último estado: HTTP ${httpStatus || 'ERR'}${errorMessage ? ` — ${errorMessage}` : ''}). Abra Logs & DLQ para reenviar.`,
      });
    }
  }

  public toPublicUser(u: UserInternal): UserPublic {
    return {
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      avatarUrl: u.avatarUrl,
      phone: u.phone ?? '',
      company: u.company ?? '',
      jobTitle: u.jobTitle ?? '',
      website: u.website ?? '',
      city: u.city ?? '',
      country: u.country ?? '',
      bio: u.bio ?? '',
      role: u.role,
      adminPermissions: u.adminPermissions ? [...u.adminPermissions] : undefined,
      isStaff: Boolean(u.isStaff),
      status: u.status,
      emailVerified: u.emailVerified,
      twoFactorEnabled: u.twoFactorEnabled,
      recoveryCodesRemaining: Array.isArray(u.twoFactorRecoveryCodeHashes)
        ? u.twoFactorRecoveryCodeHashes.length
        : 0,
      planId: u.planId,
      quotas: { ...u.quotas },
      preferences: { ...u.preferences },
      firebaseUid: u.firebaseUid,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      lastActivityAt: u.lastActivityAt,
    };
  }

  public toPublicPrimaryApi(api: PrimaryApiInternal, baseOrigin: string): PrimaryApiPublic {
    const cleanOrigin = baseOrigin.trim().replace(/\/+$/, '');
    const customOrigin = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
    const activeOrigin = customOrigin && /^https?:\/\//i.test(customOrigin) ? customOrigin : cleanOrigin;
    const secondaryCount = this.state.secondaryApis.filter((s) => s.primaryApiId === api.id).length;
    return {
      id: api.id,
      ownerId: api.ownerId,
      name: api.name,
      accentColor: api.accentColor ?? null,
      description: api.description,
      baseUrl: api.baseUrl,
      authType: api.authType,
      authHeaderName: api.authHeaderName,
      hasSecretConfigured: Boolean(api.secretEncrypted),
      secretNeedsReentry: Boolean(api.secretEncrypted) && !canDecryptSecret(api.secretEncrypted),
      maskedSecretHint: api.maskedSecretHint,
      customHeaders: { ...api.customHeaders },
      allowedMethods: [...api.allowedMethods],
      defaultParams: { ...api.defaultParams },
      defaultPayload: api.defaultPayload,
      endpoints: api.endpoints.map((e) => ({ ...e })),
      inboundWebhookUrl: `${activeOrigin}/api/webhooks/ingest/${api.inboundWebhookToken}`,
      inboundWebhookToken: api.inboundWebhookToken,
      gatewayApiBaseUrl: `${activeOrigin}/v1`,
      webhookBaseUrl: `${activeOrigin}/webhooks`,
      hasWebhookSigningSecret: Boolean(api.webhookSigningSecretEncrypted),
      webhookSecretNeedsReentry:
        Boolean(api.webhookSigningSecretEncrypted) && !canDecryptSecret(api.webhookSigningSecretEncrypted),
      pollingEnabled: api.pollingEnabled,
      pollingIntervalSec: api.pollingIntervalSec,
      pollingEventName: api.pollingEventName,
      lastPolledAt: api.lastPolledAt,
      lastPollHash: api.lastPollHash,
      status: api.status,
      isManaged: Boolean(api.isManaged),
      managedSlug: api.managedSlug ?? null,
      secondaryCount,
      totalRequests: api.totalRequests,
      avgLatencyMs: api.totalRequests > 0 ? Math.round(api.totalLatencyMs / api.totalRequests) : 0,
      lastTestAt: api.lastTestAt ?? null,
      lastTestStatus: api.lastTestStatus,
      lastTestHttpStatus: api.lastTestHttpStatus,
      lastTestLatencyMs: api.lastTestLatencyMs,
      lastTestError: api.lastTestError ?? null,
      createdAt: api.createdAt,
      updatedAt: api.updatedAt,
    };
  }

  public toPublicSecondaryApi(sec: SecondaryApiInternal, baseOrigin: string): SecondaryApiPublic {
    const cleanOrigin = baseOrigin.trim().replace(/\/+$/, '');
    const customOrigin = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
    const activeOrigin = customOrigin && /^https?:\/\//i.test(customOrigin) ? customOrigin : cleanOrigin;
    const parent = this.state.primaryApis.find((p) => p.id === sec.primaryApiId);
    const endpointUrl = `${activeOrigin}/v1/${sec.slug}`;
    return {
      id: sec.id,
      ownerId: sec.ownerId,
      primaryApiId: sec.primaryApiId,
      primaryApiName: parent?.name ?? 'API Principal',
      name: sec.name,
      accentColor: sec.accentColor ?? null,
      slug: sec.slug,
      apiBaseUrl: endpointUrl,
      endpointUrl,
      webhookBaseUrl: `${activeOrigin}/webhooks`,
      generatedWebhookUrl: `${activeOrigin}/webhooks/${sec.slug}`,
      webhookUrl: `${activeOrigin}/api/webhooks/ingest/${sec.webhookIngestToken}`,
      webhookIngestToken: sec.webhookIngestToken,
      linkedWebhookId: sec.linkedWebhookId ?? null,
      keyPrefix: sec.keyPrefix,
      status: sec.status,
      subscribedEvents: [...sec.subscribedEvents],
      allowedMethods: [...sec.allowedMethods],
      rateLimitPerMin: sec.rateLimitPerMin,
      totalRequests: sec.totalRequests,
      successCount: sec.successCount,
      failureCount: sec.failureCount,
      avgLatencyMs: sec.totalRequests > 0 ? Math.round(sec.totalLatencyMs / sec.totalRequests) : 0,
      lastUsedAt: sec.lastUsedAt,
      lastTestAt: sec.lastTestAt ?? null,
      lastTestStatus: sec.lastTestStatus,
      lastTestHttpStatus: sec.lastTestHttpStatus,
      lastTestLatencyMs: sec.lastTestLatencyMs,
      lastTestError: sec.lastTestError ?? null,
      createdAt: sec.createdAt,
      updatedAt: sec.updatedAt,
    };
  }

  public toPublicWebhook(wh: WebhookInternal, baseOrigin: string): WebhookPublic {
    const cleanOrigin = baseOrigin.trim().replace(/\/+$/, '');
    const customOrigin = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
    const activeOrigin = customOrigin && /^https?:\/\//i.test(customOrigin) ? customOrigin : cleanOrigin;
    const slug = wh.slug || slugifyWebhookSlug(wh.name);
    const urls = buildBrandedWebhookUrls(slug, baseOrigin);
    const parent = wh.parentWebhookId
      ? this.state.webhooks.find((item) => item.id === wh.parentWebhookId) ?? null
      : null;
    const linkedSecondary = wh.secondaryApiId
      ? this.state.secondaryApis.find((s) => s.id === wh.secondaryApiId) ?? null
      : null;
    const variantsCount = this.state.webhooks.filter((item) => item.parentWebhookId === wh.id).length;
    return {
      id: wh.id,
      ownerId: wh.ownerId,
      name: wh.name,
      accentColor: wh.accentColor ?? null,
      slug,
      direction: wh.direction,
      targetUrl: wh.targetUrl,
      apiBaseUrl: linkedSecondary ? `${activeOrigin}/v1/${linkedSecondary.slug}` : `${activeOrigin}/v1`,
      webhookBaseUrl: `${activeOrigin}/webhooks`,
      brandedWebhookUrl: urls.brandedWebhookUrl,
      generatedIngestUrl: urls.liveIngestUrl,
      ingestToken: wh.ingestToken,
      primaryApiId: wh.primaryApiId,
      secondaryApiId: wh.secondaryApiId,
      parentWebhookId: wh.parentWebhookId ?? null,
      parentWebhookName: parent?.name ?? null,
      variantIndex: wh.variantIndex ?? null,
      variantsCount,
      subscribedEvents: [...wh.subscribedEvents],
      customHeaders: { ...wh.customHeaders },
      authType: wh.authType,
      authHeaderName: wh.authHeaderName || 'X-API-Key',
      method: wh.method ?? 'POST',
      signingSecretHint: wh.signingSecretHint,
      maxRetries: wh.maxRetries,
      retryBackoffMs: wh.retryBackoffMs,
      status: wh.status,
      deliveredCount: wh.deliveredCount,
      failedCount: wh.failedCount,
      lastTriggeredAt: wh.lastTriggeredAt,
      lastTestAt: wh.lastTestAt ?? null,
      lastTestStatus: wh.lastTestStatus,
      lastTestHttpStatus: wh.lastTestHttpStatus,
      lastTestLatencyMs: wh.lastTestLatencyMs,
      lastTestError: wh.lastTestError ?? null,
      createdAt: wh.createdAt,
      updatedAt: wh.updatedAt,
    };
  }

  public updatePrimarySecret(api: PrimaryApiInternal, rawSecret: string): void {
    api.secretEncrypted = rawSecret ? encryptSecret(rawSecret) : '';
    api.maskedSecretHint = maskSecretHint(rawSecret);
  }

  public updatePrimaryWebhookSecret(api: PrimaryApiInternal, rawSecret: string): void {
    api.webhookSigningSecretEncrypted = rawSecret ? encryptSecret(rawSecret) : '';
  }
}

export const store = new ApiGradeStore();
