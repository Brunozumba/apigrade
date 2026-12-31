export interface DefaultInboundWebhookCandidate {
  id: string;
  name: string;
  slug?: string;
  ingestToken?: string;
  direction: string;
  status: string;
}

export type DefaultInboundWebhookResolution =
  | { ok: true; webhook: DefaultInboundWebhookCandidate }
  | { ok: false; reason: 'not_found' | 'ambiguous'; count: number };

/**
 * Resolve the bare /webhooks endpoint only when exactly one active inbound
 * webhook exists. HMAC verification and idempotency remain enforced by the
 * normal slug-based ingestion handler.
 */
export function resolveUniqueDefaultInboundWebhook(
  webhooks: DefaultInboundWebhookCandidate[]
): DefaultInboundWebhookResolution {
  const active = webhooks.filter(
    (webhook) => webhook.direction === 'inbound' && webhook.status === 'active' && Boolean(webhook.slug || webhook.ingestToken)
  );
  if (active.length === 0) return { ok: false, reason: 'not_found', count: 0 };
  if (active.length > 1) return { ok: false, reason: 'ambiguous', count: active.length };
  return { ok: true, webhook: active[0] };
}
