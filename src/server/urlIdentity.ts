/**
 * Stable technical identifier derived only from an external URL.
 * Personal names and user-entered labels are deliberately excluded.
 */
export function buildUrlDerivedIdentifier(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-');
    const segments = url.pathname
      .split('/')
      .map((part) => part.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
      .filter((part) => part && !/^v\d+$/.test(part) && !/^\d+$/.test(part))
      .slice(0, 4);
    return [host, ...segments].filter(Boolean).join('-').replace(/-+/g, '-').slice(0, 72) || 'external-api';
  } catch {
    return 'external-api';
  }
}
