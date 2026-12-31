export type RoleName = 'super_admin' | 'admin' | 'manager' | 'operator' | 'support' | 'developer' | 'user' | 'read_only';

export type AccountStatus = 'active' | 'pending' | 'suspended' | 'blocked' | 'deleted';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'PROPFIND' | 'PROPPATCH' | 'MKCOL' | 'COPY' | 'MOVE' | 'LOCK' | 'UNLOCK' | 'SEARCH' | 'REPORT' | 'PURGE';

export type PrimaryAuthType = 'none' | 'api_key' | 'bearer' | 'basic' | 'custom_header';

export interface WorkspaceBaseUrls {
  origin: string;
  apiBaseUrl: string;
  webhookReceiveBaseUrl: string;
}

export interface PlanRecord {
  id: string;
  name: string;
  audience: string;
  priceMonthlyEur: number;
  maxPrimaryApis: number;
  maxSecondaryPerPrimary: number;
  maxWebhooks: number;
  maxEventsPerMonth: number;
  maxRequestsPerMonth: number;
  trialDays: number;
  active: boolean;
}

export interface PromoCodeRecord {
  id: string;
  code: string;
  discountPercent: number;
  maxUses: number;
  usesCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface UserQuotas {
  maxPrimaryApis: number;
  maxSecondaryPerPrimary: number;
  maxWebhooks: number;
  maxEventsPerMonth: number;
  maxRequestsPerMonth: number;
}

export interface UserPublic {
  id: string;
  fullName: string;
  email: string;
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
  recoveryCodesRemaining?: number;
  planId: string;
  quotas: UserQuotas;
  preferences: {
    emailAlerts: boolean;
    webhookFailureAlerts: boolean;
    timezone: string;
  };
  firebaseUid: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
}

export interface UserNotificationPublic {
  id: string;
  userId: string;
  title: string;
  message: string;
  kind: 'security' | 'account' | 'system' | 'billing';
  read: boolean;
  createdAt: string;
}

export interface LoginHistoryPublic {
  id: string;
  ipAddress: string;
  scope: 'user' | 'admin';
  success: boolean;
  reason: string;
  createdAt: string;
}

export interface SessionPublic {
  id: string;
  scope: 'user' | 'admin';
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface PrimaryApiEndpoint {
  id: string;
  path: string;
  method: HttpMethod;
  description: string;
}

export interface PrimaryApiPublic {
  id: string;
  ownerId: string;
  name: string;
  accentColor?: string | null;
  description: string;
  baseUrl: string;
  authType: PrimaryAuthType;
  authHeaderName: string;
  hasSecretConfigured: boolean;
  secretNeedsReentry?: boolean;
  maskedSecretHint: string;
  customHeaders: Record<string, string>;
  allowedMethods: HttpMethod[];
  defaultParams: Record<string, string>;
  defaultPayload: string;
  endpoints: PrimaryApiEndpoint[];
  inboundWebhookUrl: string;
  inboundWebhookToken: string;
  gatewayApiBaseUrl: string;
  webhookBaseUrl: string;
  hasWebhookSigningSecret: boolean;
  webhookSecretNeedsReentry?: boolean;
  pollingEnabled: boolean;
  pollingIntervalSec: number;
  pollingFailureCount?: number;
  pollingBackoffUntil?: string | null;
  lastPollingError?: string | null;
  pollingEventName: string;
  lastPolledAt: string | null;
  lastPollHash: string | null;
  status: 'active' | 'suspended';
  isManaged?: boolean;
  managedSlug?: string | null;
  secondaryCount: number;
  totalRequests: number;
  avgLatencyMs: number;
  lastTestAt?: string | null;
  lastTestStatus?: 'passed' | 'failed' | 'warning';
  lastTestHttpStatus?: number;
  lastTestLatencyMs?: number;
  lastTestError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SecondaryApiPublic {
  id: string;
  ownerId: string;
  primaryApiId: string;
  primaryApiName: string;
  name: string;
  accentColor?: string | null;
  slug: string;
  apiBaseUrl: string;
  endpointUrl: string;
  webhookBaseUrl: string;
  generatedWebhookUrl: string;
  webhookUrl: string;
  webhookIngestToken: string;
  linkedWebhookId?: string | null;
  keyPrefix: string;
  status: 'active' | 'inactive';
  subscribedEvents: string[];
  allowedMethods: HttpMethod[];
  rateLimitPerMin: number;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  avgLatencyMs: number;
  lastUsedAt: string | null;
  lastTestAt?: string | null;
  lastTestStatus?: 'passed' | 'failed';
  lastTestHttpStatus?: number;
  lastTestLatencyMs?: number;
  lastTestError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookPublic {
  id: string;
  ownerId: string;
  name: string;
  accentColor?: string | null;
  slug: string;
  direction: 'outbound' | 'inbound';
  targetUrl: string;
  apiBaseUrl: string;
  webhookBaseUrl: string;
  brandedWebhookUrl: string;
  generatedIngestUrl: string;
  ingestToken: string;
  primaryApiId: string | null;
  secondaryApiId: string | null;
  parentWebhookId: string | null;
  parentWebhookName: string | null;
  variantIndex: number | null;
  variantsCount: number;
  subscribedEvents: string[];
  customHeaders: Record<string, string>;
  authType: 'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header';
  authHeaderName?: string;
  method?: HttpMethod;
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

export interface EventDefinitionPublic {
  id: string;
  ownerId: string | null;
  eventName: string;
  category: string;
  description: string;
  isSystem: boolean;
  samplePayload: Record<string, unknown>;
  createdAt: string;
}

export interface DeliveryLogPublic {
  id: string;
  ownerId: string;
  eventName: string;
  idempotencyKey: string;
  sourceType: 'api_proxy' | 'webhook_ingest' | 'polling' | 'manual_dispatch' | 'webhook_test';
  sourceId: string;
  webhookId: string | null;
  webhookName: string;
  secondaryApiId: string | null;
  targetUrl: string;
  status: 'delivered' | 'retrying' | 'dead_letter';
  httpStatus: number;
  latencyMs: number;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  requestPayload: Record<string, unknown>;
  responseBody: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RequestLogPublic {
  id: string;
  ownerId: string;
  primaryApiId: string;
  secondaryApiId: string | null;
  method: HttpMethod;
  path: string;
  httpStatus: number;
  latencyMs: number;
  requestHeaders: Record<string, string>;
  responsePreview: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface InboundWebhookAttemptPublic {
  id: string;
  ownerId: string;
  webhookId: string | null;
  webhookName: string;
  endpointPath: string;
  slug: string;
  method: string;
  outcome: 'accepted' | 'deduplicated' | 'rejected';
  httpStatus: number;
  latencyMs: number;
  eventName: string | null;
  idempotencyKey: string | null;
  isRedelivery: boolean;
  authType: string;
  signatureHeaderName: string | null;
  timestampHeaderName: string | null;
  timestampKind: 'none' | 'sec' | 'ms' | 'iso' | 'unknown';
  errorReason: string | null;
  safeHeaders: Record<string, string>;
  payloadPreview: Record<string, unknown> | null;
  ipAddress: string;
  createdAt: string;
}

export interface AlertRulePublic {
  enabled: boolean;
  inboundAuthFailureThreshold: number;
  outboundFailureThreshold: number;
  windowMinutes: number;
}

export interface AuditLogPublic {
  id: string;
  actorId: string | null;
  actorEmail: string;
  actorRole: string;
  scope: 'user' | 'admin' | 'security';
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string;
  createdAt: string;
}

export interface SupportTicketPublic {
  id: string;
  ownerId: string;
  ownerEmail: string;
  subject: string;
  category: 'tecnico' | 'facturacao' | 'seguranca' | 'geral';
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminReply: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformSettings {
  platformName: string;
  supportEmail: string;
  smtpConfigured: boolean;
  smtpFrom: string;
  maintenanceMode: boolean;
  maxLoginAttempts: number;
  lockoutMinutes: number;
  defaultRateLimitPerMin: number;
  defaultWebhookRetries: number;
  webhookTimeoutMs: number;
  enforceHttpsOutbound: boolean;
  notificationsEnabled: boolean;
  retentionRequestLogsDays?: number;
  retentionDeliveryLogsDays?: number;
  retentionInboundAttemptsDays?: number;
  retentionNotificationsDays?: number;
  retentionMetricsDays?: number;
  retentionAuditLogsDays?: number;
}

export interface DashboardMetrics {
  totalPrimaryApis: number;
  totalSecondaryApis: number;
  totalWebhooks: number;
  totalEventsProcessed: number;
  totalRequests: number;
  successfulDeliveries: number;
  failedDeliveries: number;
  deadLetterCount: number;
  successRate: number;
  avgLatencyMs: number;
  services: {
    apiGateway: 'operational' | 'degraded';
    eventEngine: 'operational' | 'degraded';
    webhookDispatcher: 'operational' | 'degraded';
    pollingWorker: 'operational' | 'degraded';
  };
  activitySeries: {
    label: string;
    requests: number;
    delivered: number;
    failed: number;
  }[];
  eventBreakdown: {
    eventName: string;
    count: number;
  }[];
}

export interface ConformityCheckItem {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ConformityTestReport {
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  testedUrl: string;
  checks: ConformityCheckItem[];
  error?: string;
}

export interface EndpointInspectionResult {
  reachable: boolean;
  probeMethod: string;
  probeMethodsTried: string[];
  httpStatus: number;
  latencyMs: number;
  normalizedUrl: string;
  baseOrigin: string;
  path: string;
  isHttps: boolean;
  redirectUrl: string | null;
  methods: HttpMethod[];
  methodsDetected: boolean;
  auth: PrimaryAuthType | 'hmac' | 'unknown';
  authHeaderName: string;
  authRequired: boolean;
  authChallenge: string | null;
  signatureScheme: 'hmac-sha256' | 'bearer' | 'api_key' | 'none';
  signatureHeaderName: string | null;
  contentType: string | null;
  responseFormat: 'json' | 'xml' | 'text' | 'html' | 'unknown';
  detectedFields: string[];
  discoveredEndpoints?: Array<{ path: string; method: HttpMethod; description: string }>;
  openApiFound?: boolean;
  openApiUrl?: string | null;
  apiBaseUrl?: string | null;
  pollingUrl?: string | null;
  rateLimit: {
    limit: string | null;
    remaining: string | null;
  } | null;
  securityHeaders: {
    hsts: boolean;
    corsAllowHeaders: string | null;
    server: string | null;
  };
  suggestedName: string;
  suggestedEvents: string[];
  conformityChecks: ConformityCheckItem[];
  server: string | null;
  allowHeader: string | null;
  warning: string | null;
  note: string;
}

export interface OnboardingProvisionBundle {
  baseUrls: {
    origin: string;
    apiBaseUrl: string;
    webhookReceiveBaseUrl: string;
  };
  primaryApi: PrimaryApiPublic;
  secondaryApi: SecondaryApiPublic;
  plainApiKey: string;
  webhook: WebhookPublic;
  plainSigningSecret: string;
  conformity: {
    api: ConformityTestReport;
    webhook: ConformityTestReport;
  };
}

