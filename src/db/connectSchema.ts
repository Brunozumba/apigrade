import { integrations } from './schema.ts';
import { index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * Short-lived, single-use pairing codes. Only SHA-256 hashes are persisted.
 * The raw code is returned once to the authenticated integration owner.
 */
export const integrationPairingCodes = pgTable(
  'integration_pairing_codes',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    integrationId: text('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('integration_pairing_codes_hash_idx').on(table.codeHash),
    index('integration_pairing_codes_integration_status_idx').on(table.integrationId, table.status),
    index('integration_pairing_codes_expiry_idx').on(table.expiresAt),
  ]
);
