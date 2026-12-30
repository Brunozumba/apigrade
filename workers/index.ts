/**
 * ApiGrade — Cloudflare Workers Edge Runtime Adapter
 *
 * IMPORTANT: Cloudflare Workers is NOT a traditional Node.js Express runtime.
 * This adapter uses standard Web APIs (Request/Response/fetch/URL) and does NOT
 * import Express, node:fs, or server.ts.
 *
 * Architecture:
 * - Serves lightweight edge health probes directly (/api/health/live)
 * - Runs scheduled Cloudflare Cron triggers against POST <APIGRADE_ORIGIN>/api/internal/cron-tick
 * - Proxies API, webhook, and gateway requests cleanly to APIGRADE_ORIGIN (Cloud Run, VPS, Docker,
 *   Cloudflare Containers, or any Node.js host) while preserving headers, raw body, and request IDs.
 * - Apply security headers consistently at the edge.
 */

export interface Env {
  APP_ENV?: string;
  APIGRADE_ORIGIN?: string;
  CRON_SECRET?: string;
  ALLOWED_ORIGINS?: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
};

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return withSecurityHeaders(
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const requestId = request.headers.get('x-request-id') || `cf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    // Edge-native liveness endpoint (zero cold start proxy overhead)
    if (incomingUrl.pathname === '/api/health/live' && request.method === 'GET') {
      return jsonResponse({
        status: 'ok',
        service: 'ApiGrade',
        runtimeTarget: 'cloudflare_workers_edge',
        requestId,
        timestamp: new Date().toISOString(),
      });
    }

    const origin = (env.APIGRADE_ORIGIN ?? '').trim().replace(/\/+$/, '');
    if (!origin || (!origin.startsWith('https://') && !origin.startsWith('http://'))) {
      return jsonResponse(
        {
          error:
            'APIGRADE_ORIGIN não configurado no Cloudflare Worker. Configure o URL público do backend Node.js (Cloud Run, VPS, Docker ou Cloudflare Containers).',
          code: 'ORIGIN_NOT_CONFIGURED',
          requestId,
        },
        503
      );
    }

    const targetUrl = new URL(`${origin}${incomingUrl.pathname}${incomingUrl.search}`);
    const proxyHeaders = new Headers(request.headers);
    proxyHeaders.set('X-Request-Id', requestId);
    proxyHeaders.set('X-Forwarded-Host', incomingUrl.host);
    proxyHeaders.set('X-Forwarded-Proto', incomingUrl.protocol.replace(':', ''));

    const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
    const upstreamRes = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: proxyHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const resHeaders = new Headers(upstreamRes.headers);
    resHeaders.set('X-Request-Id', requestId);
    resHeaders.set('X-ApiGrade-Edge', 'cloudflare-workers');

    return withSecurityHeaders(
      new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders,
      })
    );
  },

  async scheduled(_event: { scheduledTime: number; cron: string }, env: Env): Promise<void> {
    const origin = (env.APIGRADE_ORIGIN ?? '').trim().replace(/\/+$/, '');
    const secret = (env.CRON_SECRET ?? '').trim();
    if (!origin || secret.length < 16) {
      console.warn('[ApiGrade Edge Cron] Skipped: APIGRADE_ORIGIN or CRON_SECRET missing/weak.');
      return;
    }
    const res = await fetch(`${origin}/api/internal/cron-tick`, {
      method: 'POST',
      headers: {
        'X-Cron-Secret': secret,
        'User-Agent': 'ApiGrade-Cloudflare-Cron/1.0',
      },
    });
    if (!res.ok) {
      console.error(`[ApiGrade Edge Cron] Upstream cron-tick returned HTTP ${res.status}`);
    }
  },
};
