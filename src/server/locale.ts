export type AppLocale = 'pt' | 'en';

export interface LocaleDetectionResult {
  locale: AppLocale;
  country: string | null;
  source: 'geo_header' | 'accept_language' | 'default';
}

const PORTUGUESE_SPEAKING_COUNTRIES = new Set([
  'PT', // Portugal
  'AO', // Angola
  'BR', // Brazil
  'MZ', // Mozambique
  'CV', // Cabo Verde
  'GW', // Guinea-Bissau
  'ST', // São Tomé and Príncipe
  'TL', // Timor-Leste
]);

const GEO_HEADER_KEYS = [
  'cf-ipcountry',
  'x-appengine-country',
  'x-vercel-ip-country',
  'cloudfront-viewer-country',
  'x-country-code',
  'x-geo-country',
] as const;

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | null {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  }
  return null;
}

/**
 * Determines preferred UI locale from standard proxy/CDN geo headers first,
 * then falls back to Accept-Language, and finally defaults to 'pt'.
 */
export function detectLocaleFromHeaders(
  headers: Record<string, string | string[] | undefined>
): LocaleDetectionResult {
  for (const headerName of GEO_HEADER_KEYS) {
    const rawCountry = readHeader(headers, headerName);
    if (!rawCountry) continue;
    const country = rawCountry.toUpperCase();
    // Ignore placeholder/unknown codes used by Cloudflare/AppEngine/proxies
    if (!/^[A-Z]{2}$/.test(country) || country === 'XX' || country === 'ZZ' || country === 'T1') {
      continue;
    }
    return {
      locale: PORTUGUESE_SPEAKING_COUNTRIES.has(country) ? 'pt' : 'en',
      country,
      source: 'geo_header',
    };
  }

  const acceptLanguage = readHeader(headers, 'accept-language');
  if (acceptLanguage) {
    const parsed = acceptLanguage
      .split(',')
      .map((part) => {
        const [tagPart, ...params] = part.trim().split(';');
        const tag = (tagPart ?? '').trim().toLowerCase();
        const qParam = params.find((p) => p.trim().toLowerCase().startsWith('q='));
        const q = qParam ? Number.parseFloat(qParam.trim().slice(2)) : 1;
        return { tag, q: Number.isFinite(q) ? q : 0 };
      })
      .filter((item) => item.tag && item.q > 0)
      .sort((a, b) => b.q - a.q);

    for (const item of parsed) {
      if (item.tag.startsWith('pt')) {
        return { locale: 'pt', country: null, source: 'accept_language' };
      }
      if (item.tag.startsWith('en')) {
        return { locale: 'en', country: null, source: 'accept_language' };
      }
    }
  }

  return {
    locale: 'pt',
    country: null,
    source: 'default',
  };
}
