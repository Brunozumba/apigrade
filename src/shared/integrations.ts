export type IntegrationEnvironment = 'production' | 'development' | 'test';
export type IntegrationStatus = 'active' | 'suspended';
export type CredentialOrigin = 'apigrade' | 'external';
export type CredentialDirection = 'inbound' | 'outbound' | 'both';
export type CredentialStatus = 'active' | 'suspended' | 'revoked' | 'expired';

export type IntegrationCredentialType =
  | 'api_key'
  | 'api_secret'
  | 'bearer_token'
  | 'oauth2_client_id'
  | 'oauth2_client_secret'
  | 'webhook_secret'
  | 'hmac_secret'
  | 'basic_auth'
  | 'custom_header'
  | 'custom_token';

export type IntegrationHttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'OPTIONS'
  | 'HEAD';

export type IntegrationApiKind = 'managed' | 'external';
export type IntegrationWebhookDirection = 'inbound' | 'outbound';

export type IntegrationFilterOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'not_contains'
  | 'exists'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in';

export interface IntegrationFilterRule {
  field: string;
  operator: IntegrationFilterOperator;
  value?: unknown;
}

export type IntegrationTransformOp =
  | 'rename'
  | 'map'
  | 'remove'
  | 'set'
  | 'default'
  | 'format';

export type IntegrationFormatType =
  | 'uppercase'
  | 'lowercase'
  | 'trim'
  | 'number'
  | 'string'
  | 'boolean'
  | 'iso_date';

export interface IntegrationTransformRule {
  op: IntegrationTransformOp;
  /** Source JSON path using dot notation (e.g. "customer.email"). */
  from?: string;
  /** Target JSON path using dot notation (e.g. "email"). */
  to?: string;
  /** Static value for `set` or fallback value for `default`. */
  value?: unknown;
  /** Format conversion when `op === 'format'`. */
  format?: IntegrationFormatType;
  /** Optional condition restricting when this rule executes. */
  when?: IntegrationFilterRule;
}

export interface IntegrationTransformConfig {
  mode: 'passthrough' | 'rules' | 'template';
  rules?: IntegrationTransformRule[];
  /** Optional template mapping output key -> dot-path or literal string (`{{path}}`). */
  template?: Record<string, unknown>;
  /** When true, only fields created by `rules`/`template` are kept. */
  dropUnmapped?: boolean;
}

export interface IntegrationCategoryPreset {
  slug: string;
  name: string;
  color: string;
  description: string;
}

export const DEFAULT_INTEGRATION_CATEGORIES: IntegrationCategoryPreset[] = [
  { slug: 'ecommerce', name: 'Comércio electrónico', color: '#2563EB', description: 'Lojas online, marketplaces e checkouts.' },
  { slug: 'payments', name: 'Pagamentos e Finanças', color: '#059669', description: 'Gateways de pagamento, bancos e facturação.' },
  { slug: 'crm', name: 'CRM e Vendas', color: '#7C3AED', description: 'Pipelines comerciais, leads e gestão de clientes.' },
  { slug: 'erp', name: 'ERP e Gestão', color: '#0F766E', description: 'Inventário, contabilidade e operações internas.' },
  { slug: 'web_app', name: 'Aplicação Web', color: '#1D4ED8', description: 'Portais SaaS, dashboards e sites dinâmicos.' },
  { slug: 'mobile_app', name: 'Aplicação Mobile', color: '#4F46E5', description: 'Apps iOS, Android e multiplataforma.' },
  { slug: 'ai', name: 'Inteligência Artificial', color: '#9333EA', description: 'Agentes, modelos e pipelines de dados.' },
  { slug: 'marketing', name: 'Marketing', color: '#DB2777', description: 'Campanhas, segmentação e atribuição.' },
  { slug: 'communication', name: 'Comunicação', color: '#0284C7', description: 'E-mail, SMS, WhatsApp e notificações.' },
  { slug: 'automation', name: 'Automação', color: '#D97706', description: 'Workflows, sincronização e orquestração.' },
  { slug: 'internal', name: 'Sistemas internos', color: '#334155', description: 'Microsserviços, workers e bases internas.' },
  { slug: 'other', name: 'Outros', color: '#64748B', description: 'Outras integrações personalizadas.' },
];

export const INTEGRATION_SUGGESTED_EVENTS: Array<{
  eventName: string;
  category: string;
  description: string;
  samplePayload: Record<string, unknown>;
}> = [
  { eventName: 'payment.created', category: 'Pagamentos', description: 'Nova intenção de pagamento criada.', samplePayload: { payment_id: 'pay_1001', amount: 15000, currency: 'AOA', status: 'pending' } },
  { eventName: 'payment.completed', category: 'Pagamentos', description: 'Pagamento confirmado com sucesso.', samplePayload: { payment_id: 'pay_1001', amount: 15000, currency: 'AOA', status: 'paid', customer_email: 'cliente@exemplo.ao' } },
  { eventName: 'payment.failed', category: 'Pagamentos', description: 'Tentativa de pagamento recusada ou expirada.', samplePayload: { payment_id: 'pay_1002', amount: 15000, currency: 'AOA', status: 'failed', reason: 'insufficient_funds' } },
  { eventName: 'user.created', category: 'Utilizadores', description: 'Novo utilizador registado.', samplePayload: { user_id: 'usr_501', email: 'novo@exemplo.ao', name: 'Ana Silva' } },
  { eventName: 'user.updated', category: 'Utilizadores', description: 'Dados de utilizador actualizados.', samplePayload: { user_id: 'usr_501', email: 'novo@exemplo.ao', updated_fields: ['phone'] } },
  { eventName: 'order.created', category: 'Pedidos', description: 'Novo pedido criado na loja.', samplePayload: { order_id: 'ord_901', total: 45000, currency: 'AOA', items_count: 2 } },
  { eventName: 'order.completed', category: 'Pedidos', description: 'Pedido pago e concluído.', samplePayload: { order_id: 'ord_901', total: 45000, currency: 'AOA', status: 'completed' } },
  { eventName: 'invoice.created', category: 'Facturação', description: 'Nova factura emitida.', samplePayload: { invoice_id: 'inv_301', total: 45000, currency: 'AOA', due_date: '2027-01-15' } },
  { eventName: 'subscription.cancelled', category: 'Subscrições', description: 'Subscrição cancelada pelo cliente ou sistema.', samplePayload: { subscription_id: 'sub_701', reason: 'user_request' } },
  { eventName: 'customer.registered', category: 'Clientes', description: 'Cliente adicionado ao CRM ou plataforma.', samplePayload: { customer_id: 'cus_201', email: 'cliente@empresa.ao', company: 'Empresa Lda' } },
];

export const INTEGRATION_COLOR_PRESETS = [
  '#1D4ED8',
  '#2563EB',
  '#0284C7',
  '#0F766E',
  '#059669',
  '#4F46E5',
  '#7C3AED',
  '#9333EA',
  '#DB2777',
  '#D97706',
  '#DC2626',
  '#334155',
] as const;

export interface IntegrationCategoryPublic {
  id: string;
  ownerId: string | null;
  slug: string;
  name: string;
  color: string;
  description: string;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationEnvironmentPublic {
  id: string;
  integrationId: string;
  ownerId: string;
  code: IntegrationEnvironment;
  label: string;
  baseUrlOverride: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationSecurityConfig {
  enforceHttps: boolean;
  verifyHmacTimestamp: boolean;
  timestampToleranceSec: number;
  allowExternalCredentials: boolean;
  allowGeneratedCredentials: boolean;
  idempotencyWindowHours: number;
  maxHops: number;
  rateLimitPerMin: number;
  ipAllowlist: string[];
}

export interface IntegrationPublic {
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
  /** Masked preview of the auto-generated Integration API key. */
  apiKeyPrefix: string;
  /** Token used in the inbound webhook URL `/api/integrations/ingest/:token`. */
  inboundWebhookToken: string;
  inboundWebhookUrl: string;
  apiEndpointUrl: string;
  securityConfig: IntegrationSecurityConfig;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Computed summary counts included in list/detail responses. */
  counts?: {
    credentials: number;
    apis: number;
    endpoints: number;
    webhooks: number;
    events: number;
    connectionsOut: number;
    connectionsIn: number;
    deliveriesTotal: number;
    deliveriesDelivered: number;
    deliveriesFailed: number;
    deliveriesPending: number;
    dlqCount: number;
  };
}

export interface IntegrationCredentialHistoryEntry {
  at: string;
  action: 'created' | 'updated' | 'rotated' | 'suspended' | 'activated' | 'revoked';
  actorEmail: string;
  note: string;
}

export interface IntegrationCredentialPublic {
  id: string;
  integrationId: string;
  ownerId: string;
  name: string;
  type: IntegrationCredentialType;
  origin: CredentialOrigin;
  direction: CredentialDirection;
  environment: IntegrationEnvironment;
  /** Always masked in API responses (never returns plaintext secret after creation/rotation). */
  valueHint: string;
  headerName: string;
  scopes: string[];
  status: CredentialStatus;
  expiresAt: string | null;
  lastUsedAt: string | null;
  /** When rotated with a grace period, indicates until when the previous secret remains accepted. */
  graceUntil: string | null;
  hasPreviousSecret: boolean;
  history: IntegrationCredentialHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationApiPublic {
  id: string;
  integrationId: string;
  ownerId: string;
  name: string;
  kind: IntegrationApiKind;
  baseUrl: string;
  version: string;
  environment: IntegrationEnvironment;
  defaultMethod: IntegrationHttpMethod;
  defaultHeaders: Record<string, string>;
  defaultQueryParams: Record<string, string>;
  authCredentialId: string | null;
  timeoutMs: number;
  rateLimitPerMin: number;
  retries: number;
  status: IntegrationStatus;
  description: string;
  lastTestStatus: number | null;
  lastTestLatencyMs: number | null;
  lastTestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationEndpointPublic {
  id: string;
  integrationId: string;
  apiId: string | null;
  ownerId: string;
  name: string;
  path: string;
  method: IntegrationHttpMethod;
  environment: IntegrationEnvironment;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  authCredentialId: string | null;
  timeoutMs: number;
  rateLimitPerMin: number;
  description: string;
  sampleBody: Record<string, unknown> | null;
  status: IntegrationStatus;
  lastTestStatus: number | null;
  lastTestLatencyMs: number | null;
  lastTestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationWebhookPublic {
  id: string;
  integrationId: string;
  ownerId: string;
  name: string;
  direction: IntegrationWebhookDirection;
  environment: IntegrationEnvironment;
  url: string;
  /** Only populated for inbound webhooks. */
  ingestToken: string;
  ingestUrl: string;
  method: IntegrationHttpMethod;
  events: string[];
  headers: Record<string, string>;
  authCredentialId: string | null;
  signingCredentialId: string | null;
  requireHmac: boolean;
  verifyTimestamp: boolean;
  timestampToleranceSec: number;
  timeoutMs: number;
  maxRetries: number;
  retryBackoffMs: number;
  rateLimitPerMin: number;
  status: IntegrationStatus;
  deliveredCount: number;
  failedCount: number;
  lastTriggeredAt: string | null;
  lastTestStatus: number | null;
  lastTestLatencyMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationEventPublic {
  id: string;
  integrationId: string;
  ownerId: string;
  eventName: string;
  category: string;
  description: string;
  source: 'system' | 'custom' | 'received' | 'api' | 'webhook';
  environment: IntegrationEnvironment;
  samplePayload: Record<string, unknown>;
  /** When this record represents an actual received/emitted event instance. */
  isCatalogEntry: boolean;
  idempotencyKey: string | null;
  traceId: string | null;
  traceIntegrationIds: string[];
  hopCount: number;
  payload: Record<string, unknown> | null;
  receivedStatus: 'accepted' | 'deduplicated' | 'rejected' | 'routed' | 'loop_blocked' | null;
  receivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationRouteTargetPublic {
  id: string;
  connectionId: string;
  ownerId: string;
  targetIntegrationId: string | null;
  targetWebhookId: string | null;
  targetUrl: string;
  method: IntegrationHttpMethod;
  headers: Record<string, string>;
  authCredentialId: string | null;
  signingCredentialId: string | null;
  filters: IntegrationFilterRule[];
  transform: IntegrationTransformConfig;
  timeoutMs: number;
  maxRetries: number;
  retryBackoffMs: number;
  status: IntegrationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationConnectionPublic {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  sourceIntegrationId: string;
  environment: IntegrationEnvironment;
  triggerEvents: string[];
  filters: IntegrationFilterRule[];
  transform: IntegrationTransformConfig;
  headers: Record<string, string>;
  timeoutMs: number;
  maxRetries: number;
  retryBackoffMs: number;
  status: IntegrationStatus;
  targets: IntegrationRouteTargetPublic[];
  createdAt: string;
  updatedAt: string;
}

export type IntegrationDeliveryStatus =
  | 'pending'
  | 'retrying'
  | 'delivered'
  | 'failed'
  | 'dlq'
  | 'loop_blocked'
  | 'filtered_out';

export interface IntegrationDeliveryAttempt {
  attempt: number;
  at: string;
  httpStatus: number | null;
  latencyMs: number;
  responsePreview: string;
  error: string | null;
}

export interface IntegrationDeliveryPublic {
  id: string;
  ownerId: string;
  eventRecordId: string;
  eventName: string;
  connectionId: string;
  routeId: string;
  sourceIntegrationId: string;
  targetIntegrationId: string | null;
  targetUrl: string;
  environment: IntegrationEnvironment;
  idempotencyKey: string;
  traceId: string;
  traceIntegrationIds: string[];
  hopCount: number;
  status: IntegrationDeliveryStatus;
  attemptCount: number;
  maxRetries: number;
  nextRetryAt: string | null;
  httpStatus: number | null;
  latencyMs: number | null;
  requestHeadersMasked: Record<string, string>;
  originalPayload: Record<string, unknown>;
  transformedPayload: Record<string, unknown>;
  responsePreview: string;
  errorMessage: string | null;
  attempts: IntegrationDeliveryAttempt[];
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationLogPublic {
  id: string;
  ownerId: string;
  integrationId: string;
  level: 'info' | 'warn' | 'error';
  category: 'api' | 'webhook' | 'credential' | 'event' | 'route' | 'delivery' | 'security' | 'system';
  message: string;
  httpStatus: number | null;
  latencyMs: number | null;
  traceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface IntegrationAuditLogPublic {
  id: string;
  ownerId: string;
  integrationId: string | null;
  actorId: string | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  ipAddress: string;
  createdAt: string;
}

export interface IntegrationMonitoringSummary {
  totalIntegrations: number;
  activeIntegrations: number;
  suspendedIntegrations: number;
  totalApis: number;
  totalEndpoints: number;
  totalWebhooks: number;
  totalConnections: number;
  eventsReceived: number;
  eventsDeduplicated: number;
  eventsRouted: number;
  loopsBlocked: number;
  deliveriesTotal: number;
  deliveriesDelivered: number;
  deliveriesPending: number;
  deliveriesFailed: number;
  deliveriesDlq: number;
  avgLatencyMs: number;
  successRate: number;
}

export interface IntegrationTestResult {
  ok: boolean;
  url: string;
  method: string;
  httpStatus: number | null;
  latencyMs: number;
  requestHeadersMasked: Record<string, string>;
  responseHeadersMasked: Record<string, string>;
  responsePreview: string;
  error: string | null;
  testedAt: string;
}

export interface IntegrationProvisionSecrets {
  apiKey: string;
  apiSecret: string;
  webhookSigningSecret: string;
  inboundWebhookToken: string;
  inboundWebhookUrl: string;
  apiEndpointUrl: string;
}
