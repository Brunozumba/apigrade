import type { RoleName } from '../shared/types.ts';

export type Permission =
  | 'admin:read_overview'
  | 'admin:read_users'
  | 'admin:manage_users'
  | 'admin:manage_roles'
  | 'admin:read_platform'
  | 'admin:suspend_integrations'
  | 'admin:manage_billing'
  | 'admin:manage_settings'
  | 'admin:read_audit'
  | 'admin:manage_staff'
  | 'admin:manage_content'
  | 'admin:manage_notifications'
  | 'admin:read_traffic'
  | 'admin:manage_platform_data'
  | 'admin:manage_commercial'
  | 'admin:manage_support'
  | 'user:manage_own_apis'
  | 'user:read_own_data';

const ROLE_PERMISSIONS: Record<RoleName, Set<Permission>> = {
  super_admin: new Set<Permission>([
    'admin:read_overview',
    'admin:read_users',
    'admin:manage_users',
    'admin:manage_roles',
    'admin:read_platform',
    'admin:suspend_integrations',
    'admin:manage_billing',
    'admin:manage_settings',
    'admin:read_audit',
    'admin:manage_staff',
    'admin:manage_content',
    'admin:manage_notifications',
    'admin:read_traffic',
    'admin:manage_platform_data',
    'admin:manage_commercial',
    'admin:manage_support',
    'user:manage_own_apis',
    'user:read_own_data',
  ]),
  admin: new Set<Permission>([
    'admin:read_overview','admin:read_users','admin:manage_users','admin:manage_roles','admin:read_platform',
    'admin:suspend_integrations','admin:manage_billing','admin:manage_settings','admin:read_audit','admin:manage_staff',
    'admin:manage_content','admin:manage_notifications','admin:read_traffic','admin:manage_platform_data',
    'admin:manage_commercial','admin:manage_support','user:manage_own_apis','user:read_own_data',
  ]),
  manager: new Set<Permission>([
    'admin:read_overview',
    'admin:read_users',
    'admin:manage_users',
    'admin:read_platform',
    'admin:suspend_integrations',
    'admin:manage_billing',
    'admin:read_audit',
    'admin:manage_content',
    'admin:manage_notifications',
    'admin:read_traffic',
    'admin:manage_commercial',
    'admin:manage_support',
    'user:manage_own_apis',
    'user:read_own_data',
  ]),
  operator: new Set<Permission>([
    'admin:read_overview',
    'admin:read_users',
    'admin:read_platform',
    'admin:suspend_integrations',
    'admin:manage_support',
    'user:manage_own_apis',
    'user:read_own_data',
  ]),
  support: new Set<Permission>([
    'admin:read_overview',
    'admin:read_users',
    'admin:read_platform',
    'admin:read_audit',
    'admin:manage_support',
    'user:read_own_data',
  ]),
  developer: new Set<Permission>([
    'admin:read_overview',
    'admin:read_platform',
    'user:manage_own_apis',
    'user:read_own_data',
  ]),
  user: new Set<Permission>(['user:manage_own_apis', 'user:read_own_data']),
  read_only: new Set<Permission>(['user:read_own_data']),
};

export function hasPermission(role: RoleName, permission: Permission, customPermissions?: string[]): boolean {
  if (role === 'super_admin') return true;
  if (Array.isArray(customPermissions)) return customPermissions.includes(permission);
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function isAdminRole(role: RoleName): boolean {
  return (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'manager' ||
    role === 'operator' ||
    role === 'support' ||
    role === 'developer'
  );
}

export function calculateBackoffMs(attempt: number, baseMs = 1000, maxMs = 60_000): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = baseMs * Math.pow(2, safeAttempt - 1);
  return Math.min(raw, maxMs);
}

export function slugifyEndpointName(baseName: string, index: number): string {
  const cleaned = baseName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const num = String(index).padStart(2, '0');
  return `${cleaned || 'endpoint'}-${num}`;
}

export function matchesEventSubscription(subscribedEvents: string[], eventName: string): boolean {
  if (!eventName) return false;
  if (!subscribedEvents || subscribedEvents.length === 0) return false;
  for (const pattern of subscribedEvents) {
    if (pattern === '*' || pattern === eventName) return true;
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1);
      if (eventName.startsWith(prefix)) return true;
    }
  }
  return false;
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, limit: number, windowMs = 60_000, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const cutoff = nowMs - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= limit) {
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);
    return { allowed: true, remaining: Math.max(0, limit - timestamps.length), retryAfterSec: 0 };
  }
}

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (password.length < 8) {
    return { valid: false, reason: 'A palavra-passe deve ter pelo menos 8 caracteres.' };
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      reason: 'A palavra-passe deve incluir letras maiúsculas, minúsculas e pelo menos um número.',
    };
  }
  return { valid: true };
}

export function normalizePrimaryAuthConfig(
  requestedAuthType: 'none' | 'api_key' | 'bearer' | 'basic' | 'custom_header',
  rawSecret: string
): { authType: 'none' | 'api_key' | 'bearer' | 'basic' | 'custom_header'; secret: string } {
  const secret = rawSecret.trim();
  if (!secret) {
    return { authType: 'none', secret: '' };
  }
  return { authType: requestedAuthType === 'none' ? 'api_key' : requestedAuthType, secret };
}

export function slugifyWebhookSlug(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'webhook';
}

export function buildUniqueWebhookSlug(
  baseName: string,
  existingSlugs: Set<string>,
  variantIndex?: number
): string {
  const base = slugifyWebhookSlug(baseName);
  if (typeof variantIndex === 'number' && variantIndex >= 1) {
    const padded = String(variantIndex).padStart(2, '0');
    let candidate = `${base}-${padded}`;
    let bump = variantIndex;
    while (existingSlugs.has(candidate)) {
      bump += 1;
      candidate = `${base}-${String(bump).padStart(2, '0')}`;
    }
    existingSlugs.add(candidate);
    return candidate;
  }

  let candidate = base;
  let suffix = 2;
  while (existingSlugs.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  existingSlugs.add(candidate);
  return candidate;
}

export function buildBrandedWebhookUrls(
  slug: string,
  liveOrigin: string,
  customDomain?: string
): {
  brandedWebhookUrl: string;
  liveIngestUrl: string;
} {
  const cleanSlug = slugifyWebhookSlug(slug);
  const cleanOrigin = liveOrigin.trim().replace(/\/+$/, '');
  const envCustom = (customDomain ?? process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
  const activeBase = envCustom && /^https?:\/\//i.test(envCustom) ? envCustom : cleanOrigin;
  return {
    brandedWebhookUrl: `${activeBase}/webhooks/${cleanSlug}`,
    liveIngestUrl: `${cleanOrigin}/webhooks/${cleanSlug}`,
  };
}

export function buildWorkspaceBaseUrls(origin: string): {
  apiBaseUrl: string;
  webhookReceiveBaseUrl: string;
} {
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  return {
    apiBaseUrl: `${cleanOrigin}/v1`,
    webhookReceiveBaseUrl: `${cleanOrigin}/webhooks`,
  };
}

