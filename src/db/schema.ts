import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// BETTER AUTH CORE TABLES (PostgreSQL / Neon)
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
// APIGRADE DOMAIN TABLES (Neon PostgreSQL)
// Indexed for multi-tenant isolation, auditability, and Vercel serverless scale
// ============================================================================

export const stateSnapshots = pgTable('apigrade_state_snapshots', {
  id: text('id').primaryKey(), // e.g. 'primary'
  payload: jsonb('payload').notNull(),
  sha256: text('sha256').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const primaryApis = pgTable(
  'primary_apis',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull(),
    authType: text('auth_type').notNull().default('api_key'),
    secretEncrypted: text('secret_encrypted').notNull().default(''),
    isManaged: boolean('is_managed').notNull().default(false),
    managedSlug: text('managed_slug'),
    status: text('status').notNull().default('active'),
    totalRequests: integer('total_requests').notNull().default(0),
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
    status: text('status').notNull().default('active'),
    rateLimitPerMin: integer('rate_limit_per_min').notNull().default(120),
    totalRequests: integer('total_requests').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('secondary_apis_slug_idx').on(table.slug),
    index('secondary_apis_owner_idx').on(table.ownerId),
    index('secondary_apis_primary_idx').on(table.primaryApiId),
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
    authType: text('auth_type').notNull().default('hmac'),
    signingSecretEncrypted: text('signing_secret_encrypted').notNull().default(''),
    status: text('status').notNull().default('active'),
    deliveredCount: integer('delivered_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('webhooks_slug_idx').on(table.slug),
    index('webhooks_owner_idx').on(table.ownerId),
  ]
);

export const deliveryLogs = pgTable(
  'delivery_logs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    webhookId: text('webhook_id'),
    eventName: text('event_name').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull(),
    httpStatus: integer('http_status').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('delivery_logs_owner_idx').on(table.ownerId),
    index('delivery_logs_created_idx').on(table.createdAt),
    uniqueIndex('delivery_logs_owner_idemp_idx').on(table.ownerId, table.idempotencyKey, table.webhookId),
  ]
);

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
