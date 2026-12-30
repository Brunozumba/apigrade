export type ProviderErrorCategory =
  | 'provider_unavailable'
  | 'timeout'
  | 'auth_failure'
  | 'rate_limit_exceeded'
  | 'invalid_response'
  | 'ssrf_blocked'
  | 'internal_error';

export function classifyOutboundError(args: {
  httpStatus?: number;
  error?: unknown;
}): ProviderErrorCategory {
  const status = args.httpStatus ?? 0;
  if (status === 401 || status === 403) return 'auth_failure';
  if (status === 429) return 'rate_limit_exceeded';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500 && status <= 599) return 'provider_unavailable';
  if (status >= 400 && status < 500) return 'invalid_response';

  const msg = args.error instanceof Error ? args.error.message : String(args.error ?? '');
  const lower = msg.toLowerCase();
  if (lower.includes('ssrf') || lower.includes('internos') || lower.includes('privados') || lower.includes('https é obrigatório')) {
    return 'ssrf_blocked';
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('abort')) {
    return 'timeout';
  }
  if (
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('socket') ||
    lower.includes('econnreset')
  ) {
    return 'provider_unavailable';
  }
  if (lower.includes('json') || lower.includes('unexpected token')) {
    return 'invalid_response';
  }
  return 'internal_error';
}

export interface CircuitStateSnapshot {
  key: string;
  state: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  openedAt: number | null;
  lastErrorCategory: ProviderErrorCategory | null;
}

interface CircuitEntry {
  state: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  openedAt: number | null;
  lastErrorCategory: ProviderErrorCategory | null;
}

export class ProviderCircuitBreaker {
  private readonly entries = new Map<string, CircuitEntry>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options?: { failureThreshold?: number; cooldownMs?: number }) {
    this.failureThreshold = options?.failureThreshold ?? 5;
    this.cooldownMs = options?.cooldownMs ?? 30_000;
  }

  public canExecute(key: string, nowMs = Date.now()): {
    allowed: boolean;
    state: CircuitEntry['state'];
    retryAfterMs: number;
  } {
    const entry = this.entries.get(key);
    if (!entry || entry.state === 'closed') {
      return { allowed: true, state: 'closed', retryAfterMs: 0 };
    }
    if (entry.state === 'open') {
      const elapsed = entry.openedAt ? nowMs - entry.openedAt : this.cooldownMs;
      if (elapsed >= this.cooldownMs) {
        entry.state = 'half_open';
        return { allowed: true, state: 'half_open', retryAfterMs: 0 };
      }
      return { allowed: false, state: 'open', retryAfterMs: this.cooldownMs - elapsed };
    }
    // half_open permits a single probe
    return { allowed: true, state: 'half_open', retryAfterMs: 0 };
  }

  public recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  public recordFailure(key: string, category: ProviderErrorCategory, nowMs = Date.now()): void {
    // Do not trip the circuit on client/auth configuration errors
    if (category === 'auth_failure' || category === 'ssrf_blocked' || category === 'invalid_response') {
      return;
    }
    const entry = this.entries.get(key) ?? {
      state: 'closed',
      consecutiveFailures: 0,
      openedAt: null,
      lastErrorCategory: null,
    };
    entry.consecutiveFailures += 1;
    entry.lastErrorCategory = category;

    if (entry.state === 'half_open' || entry.consecutiveFailures >= this.failureThreshold) {
      entry.state = 'open';
      entry.openedAt = nowMs;
    }
    this.entries.set(key, entry);
  }

  public getStatus(key: string): CircuitStateSnapshot {
    const entry = this.entries.get(key);
    return {
      key,
      state: entry?.state ?? 'closed',
      consecutiveFailures: entry?.consecutiveFailures ?? 0,
      openedAt: entry?.openedAt ?? null,
      lastErrorCategory: entry?.lastErrorCategory ?? null,
    };
  }

  public listOpenCircuits(): CircuitStateSnapshot[] {
    const out: CircuitStateSnapshot[] = [];
    for (const [key, entry] of this.entries.entries()) {
      if (entry.state !== 'closed') {
        out.push({ key, ...entry });
      }
    }
    return out;
  }

  public reset(key?: string): void {
    if (key) this.entries.delete(key);
    else this.entries.clear();
  }
}

export const outboundCircuitBreaker = new ProviderCircuitBreaker({
  failureThreshold: 5,
  cooldownMs: 30_000,
});
