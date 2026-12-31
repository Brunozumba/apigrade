import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// BETTER AUTH CORE TABLES (PostgreSQL / Neon or any standard PostgreSQL 14+)
// Compatible with Better Auth Drizzle Adapter (`provider: 'pg'`)
// ============================================================================

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    role: text('role').notNull().default('user'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('user_email_unique_idx').on(table.email)]
);

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('session_token_unique_idx').on(table.token),
    index('session_user_id_idx').on(table.userId),
    index('session_expires_at_idx').on(table.expiresAt),
  ]
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('account_user_id_idx').on(table.userId),
    uniqueIndex('account_provider_unique_idx').on(table.providerId, table.accountId),
  ]
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)]
);

// ============================================================================
// APIGRADE NORMALIZED RELATIONAL TABLES (Provider-independent PostgreSQL)
// ============================================================================

export const stateSnapshots = pgTable('apigrade_state_snapshots', {
  id: text('id').primaryKey(), // e.g. 'primary'
  payload: jsonb('payload').notNull(),
  sha256: text('sha256').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});


/**
 * ApiGrade integrations: independent identities for connected applications.
 * Secrets are never stored in plaintext; only hashes or encrypted values are persisted.
 */
export const integrations = pgTable(
  'integrations',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    identifier: text('identifier').notNull(),
    category: text('category').notNull().default('other'),
    customCategory: text('custom_category'),
    accentColor: text('accent_color').notNull().default('#2563eb'),
    logoUrl: text('logo_url'),
    description: text('description').notNull().default(''),
    environment: text('environment').notNull().default('development'),
    baseUrl: text('base_url'),
    domain: text('domain'),
    tags: jsonb('tags').notNull().default([]),
    apiKeyHash: text('api_key_hash').notNull(),
    apiKeyPrefix: text('api_key_prefix').notNull(),
    signingSecretEncrypted: text('signing_secret_encrypted').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('integrations_identifier_idx').on(table.identifier),
    index('integrations_owner_idx').on(table.ownerId),
    index('integrations_owner_status_idx').on(table.ownerId, table.status),
  ]
);

export const integrationCredentials = pgTable(
  'integration_credentials',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    integrationId: text('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    origin: text('origin').notNull().default('external'),
    direction: text('direction').notNull().default('both'),
    environment: text('environment').notNull().default('development'),
    valueEncrypted: text('value_encrypted').notNull(),
    valueHint: text('value_hint').notNull().default(''),
    permissions: jsonb('permissions').notNull().default([]),
    status: text('status').notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('integration_credentials_owner_idx').on(table.ownerId),
    index('integration_credentials_integration_idx').on(table.integrationId),
  ]
);

export const integrationRoutes = pgTable(
  'integration_routes',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    sourceIntegrationId: text('source_integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    destinationIntegrationId: text('destination_integration_id').references(() => integrations.id, { onDelete: 'cascade' }),
    targetUrl: text('target_url'),
    method: text('method').notNull().default('POST'),
    eventTypes: jsonb('event_types').notNull().default(['*']),
    authType: text('auth_type').notNull().default('none'),
    authConfigEncrypted: text('auth_config_encrypted'),
    headersEncrypted: text('headers_encrypted'),
    filters: jsonb('filters').notNull().default({}),
    transform: jsonb('transform').notNull().default({}),
    timeoutMs: integer('timeout_ms').notNull().default(10000),
    maxRetries: integer('max_retries').notNull().default(5),
    environment: text('environment').notNull().default('development'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('integration_routes_owner_idx').on(table.ownerId),
    index('integration_routes_source_idx').on(table.sourceIntegrationId),
    index('integration_routes_destination_idx').on(table.destinationIntegrationId),
  ]
);

export const integrationEvents = pgTable(
  'integration_events',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    integrationId: text('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    externalEventId: text('external_event_id').notNull(),
    eventType: text('event_type').notNull(),
    environment: text('environment').notNull().default('development'),
    payload: jsonb('payload').notNull(),
    safeHeaders: jsonb('safe_headers').notNull().default({}),
    status: text('status').notNull().default('accepted'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('integration_events_idempotency_idx').on(table.integrationId, table.externalEventId),
    index('integration_events_owner_idx').on(table.ownerId),
    index('integration_events_received_idx').on(table.receivedAt),
  ]
);

export const integrationDeliveries = pgTable(
  'integration_deliveries',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    eventId: text('event_id').notNull().references(() => integrationEvents.id, { onDelete: 'cascade' }),
    routeId: text('route_id').notNull().references(() => integrationRoutes.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    httpStatus: integer('http_status').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    responsePreview: text('response_preview').notNull().default(''),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('integration_deliveries_owner_idx').on(table.ownerId),
    index('integration_deliveries_status_retry_idx').on(table.status, table.nextRetryAt),
    uniqueIndex('integration_deliveries_event_route_idx').on(table.eventId, table.routeId),
  ]
);


export const integrationResourceLinks = pgTable(
  'integration_resource_links',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    integrationId: text('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    resourceName: text('resource_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('integration_resource_links_owner_resource_idx').on(table.ownerId, table.resourceType, table.resourceId),
    index('integration_resource_links_integration_idx').on(table.integrationId),
  ]
);

export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  audience: text('audience').notNull().default(''),
  priceMonthlyEur: numeric('price_monthly_eur', { precision: 10, scale: 2 }).notNull().default('0'),
  maxPrimaryApis: integer('max_primary_apis').notNull().default(3),
  maxSecondaryPerPrimary: integer('max_secondary_per_primary').notNull().default(10),
  maxWebhooks: integer('max_webhooks').notNull().default(10),
  maxEventsPerMonth: integer('max_events_per_month').notNull().default(25000),
  maxRequestsPerMonth: integer('max_requests_per_month').notNull().default(50000),
  trialDays: integer('trial_days').notNull().default(0),
  active: boolean('active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apigradeUsers = pgTable(
  'apigrade_users',
  {
    id: text('id').primaryKey(),
    betterAuthUserId: text('better_auth_user_id').references(() => user.id, { onDelete: 'set null' }),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    avatarUrl: text('avatar_url'),
    role: text('role').notNull().default('user'),
    isStaff: boolean('is_staff').notNull().default(false),
    adminPermissions: jsonb('admin_permissions').notNull().default([]),
    status: text('status').notNull().default('active'),
    emailVerified: boolean('email_verified').notNull().default(false),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    twoFactorSecretEncrypted: text('two_factor_secret_encrypted'),
    planId: text('plan_id').notNull().default('starter'),
    quotas: jsonb('quotas').notNull().default({}),
    preferences: jsonb('preferences').notNull().default({}),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('apigrade_users_email_unique_idx').on(table.email),
    index('apigrade_users_role_idx').on(table.role),
    index('apigrade_users_status_idx').on(table.status),
  ]
);

export const apigradeSessions = pgTable(
  'apigrade_sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => apigradeUsers.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull().default('user'),
    userAgent: text('user_agent').notNull().default(''),
    ipAddress: text('ip_address').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('apigrade_sessions_token_hash_idx').on(table.tokenHash),
    index('apigrade_sessions_user_idx').on(table.userId),
    index('apigrade_sessions_expires_idx').on(table.expiresAt),
  ]
);

export const promoCodes = pgTable(
  'promo_codes',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    discountPercent: integer('discount_percent').notNull(),
    maxUses: integer('max_uses').notNull().default(100),
    usesCount: integer('uses_count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('promo_codes_code_idx').on(table.code)]
);

export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    planId: text('plan_id').notNull(),
    planName: text('plan_name').notNull(),
    amountEur: numeric('amount_eur', { precision: 10, scale: 2 }).notNull().default('0'),
    promoCode: text('promo_code'),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('billing_invoices_user_idx').on(table.userId)]
);

export const primaryApis = pgTable(
  'primary_apis',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    baseUrl: text('base_url').notNull(),
    authType: text('auth_type').notNull().default('api_key'),
    authHeaderName: text('auth_header_name').notNull().default('X-API-Key'),
    secretEncrypted: text('secret_encrypted').notNull().default(''),
    webhookSigningSecretEncrypted: text('webhook_signing_secret_encrypted').notNull().default(''),
    inboundWebhookToken: text('inbound_webhook_token').notNull().default(''),
    isManaged: boolean('is_managed').notNull().default(false),
    managedSlug: text('managed_slug'),
    status: text('status').notNull().default('active'),
    totalRequests: integer('total_requests').notNull().default(0),
    totalLatencyMs: integer('total_latency_ms').notNull().default(0),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('primary_apis_owner_idx').on(table.ownerId),
    uniqueIndex('primary_apis_managed_slug_idx').on(table.managedSlug),
  ]
);

export const secondaryApis = pgTable(
  'secondary_apis',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    primaryApiId: text('primary_api_id')
      .notNull()
      .references(() => primaryApis.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    apiKeyHash: text('api_key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull().default(''),
    status: text('status').notNull().default('active'),
    rateLimitPerMin: integer('rate_limit_per_min').notNull().default(120),
    subscribedEvents: jsonb('subscribed_events').notNull().default([]),
    allowedMethods: jsonb('allowed_methods').notNull().default(['GET', 'POST']),
    totalRequests: integer('total_requests').notNull().default(0),
    successCount: integer('success_count').notNull().default(0),
    failureCount: integer('failure_count').notNull().default(0),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('secondary_apis_slug_idx').on(table.slug),
    index('secondary_apis_owner_idx').on(table.ownerId),
    index('secondary_apis_primary_idx').on(table.primaryApiId),
  ]
);

export const apiKeyRecords = pgTable(
  'api_key_records',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    secondaryApiId: text('secondary_api_id').references(() => secondaryApis.id, { onDelete: 'cascade' }),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    status: text('status').notNull().default('active'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('api_key_records_hash_idx').on(table.keyHash),
    index('api_key_records_owner_idx').on(table.ownerId),
  ]
);

export const webhooks = pgTable(
  'webhooks',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    direction: text('direction').notNull().default('inbound'),
    targetUrl: text('target_url').notNull().default(''),
    ingestToken: text('ingest_token').notNull().default(''),
    primaryApiId: text('primary_api_id'),
    secondaryApiId: text('secondary_api_id'),
    subscribedEvents: jsonb('subscribed_events').notNull().default(['*']),
    authType: text('auth_type').notNull().default('hmac'),
    signingSecretEncrypted: text('signing_secret_encrypted').notNull().default(''),
    maxRetries: integer('max_retries').notNull().default(3),
    retryBackoffMs: integer('retry_backoff_ms').notNull().default(1500),
    status: text('status').notNull().default('active'),
    deliveredCount: integer('delivered_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    lastTriggeredAt: timestamp('last_triggered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('webhooks_slug_idx').on(table.slug),
    index('webhooks_owner_idx').on(table.ownerId),
  ]
);

export const eventDefinitions = pgTable(
  'event_definitions',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id'),
    eventName: text('event_name').notNull(),
    category: text('category').notNull().default('Geral'),
    description: text('description').notNull().default(''),
    isSystem: boolean('is_system').notNull().default(false),
    samplePayload: jsonb('sample_payload').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('event_definitions_owner_idx').on(table.ownerId)]
);

export const deliveryLogs = pgTable(
  'delivery_logs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    webhookId: text('webhook_id'),
    eventName: text('event_name').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    sourceType: text('source_type').notNull().default('webhook_ingest'),
    targetUrl: text('target_url').notNull().default(''),
    status: text('status').notNull(),
    httpStatus: integer('http_status').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    attempts: integer('attempts').notNull().default(1),
    maxAttempts: integer('max_attempts').notNull().default(3),
    errorMessage: text('error_message'),
    errorCategory: text('error_category'),
    requestPayload: jsonb('request_payload').notNull().default({}),
    responseBody: text('response_body').notNull().default(''),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('delivery_logs_owner_idx').on(table.ownerId),
    index('delivery_logs_status_idx').on(table.status),
    index('delivery_logs_created_idx').on(table.createdAt),
    uniqueIndex('delivery_logs_owner_idemp_idx').on(table.ownerId, table.idempotencyKey, table.webhookId),
  ]
);

export const requestLogs = pgTable(
  'request_logs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    primaryApiId: text('primary_api_id').notNull(),
    secondaryApiId: text('secondary_api_id').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    httpStatus: integer('http_status').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('request_logs_owner_idx').on(table.ownerId),
    index('request_logs_created_idx').on(table.createdAt),
  ]
);

export const retryJobs = pgTable(
  'retry_jobs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    webhookId: text('webhook_id').notNull(),
    attempt: integer('attempt').notNull().default(1),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('pending'),
    lockedBy: text('locked_by'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('retry_jobs_due_idx').on(table.status, table.nextRetryAt),
    index('retry_jobs_delivery_idx').on(table.deliveryId),
  ]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    ownerId: text('owner_id').notNull(),
    key: text('key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ownerId, table.key] }),
    index('idempotency_keys_expires_idx').on(table.expiresAt),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    kind: text('kind').notNull().default('notification'),
    audience: text('audience').notNull().default('all'),
    actionUrl: text('action_url'),
    active: boolean('active').notNull().default(true),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notifications_active_idx').on(table.active)]
);

export const contentPages = pgTable(
  'content_pages',
  {
    id: text('id').primaryKey(),
    path: text('path').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    metaDescription: text('meta_description').notNull().default(''),
    published: boolean('published').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('content_pages_path_idx').on(table.path)]
);

export const pageViews = pgTable(
  'page_views',
  {
    id: text('id').primaryKey(),
    path: text('path').notNull(),
    visitorHash: text('visitor_hash').notNull(),
    referrer: text('referrer').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('page_views_created_idx').on(table.createdAt)]
);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    subject: text('subject').notNull(),
    status: text('status').notNull().default('open'),
    priority: text('priority').notNull().default('normal'),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('support_tickets_owner_idx').on(table.ownerId)]
);

export const platformSettings = pgTable('platform_settings', {
  id: text('id').primaryKey(), // 'default'
  settings: jsonb('settings').notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const consentRecords = pgTable(
  'consent_records',
  {
    id: text('id').primaryKey(),
    visitorId: text('visitor_id').notNull(),
    necessary: boolean('necessary').notNull().default(true),
    analytics: boolean('analytics').notNull().default(false),
    marketing: boolean('marketing').notNull().default(false),
    policyVersion: text('policy_version').notNull().default('2026-12'),
    locale: text('locale').notNull().default('pt'),
    ipHash: text('ip_hash').notNull(),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('consent_records_visitor_idx').on(table.visitorId),
    index('consent_records_created_idx').on(table.createdAt),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id'),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    scope: text('scope').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    ipAddress: text('ip_address').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_scope_idx').on(table.scope),
    index('audit_logs_created_idx').on(table.createdAt),
  ]
);

export const betterAuthSchema = {
  user,
  session,
  account,
  verification,
};

export { integrationPairingCodes } from './connectSchema.ts';
