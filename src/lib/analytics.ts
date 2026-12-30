export interface ConsentPreferences {
  necessary: true;
  analytics: boolean;
  marketing: boolean;
  policyVersion: string;
  updatedAt: string;
  visitorId: string;
}

const STORAGE_KEY = 'apigrade_cookie_consent_v1';
const POLICY_VERSION = '2026-12';

let analyticsLoaded = false;
let marketingLoaded = false;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
    __apigradeConsent?: ConsentPreferences;
  }
}

export function getStoredConsent(): ConsentPreferences | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConsentPreferences>;
    if (parsed.policyVersion !== POLICY_VERSION) return null;
    return {
      necessary: true,
      analytics: Boolean(parsed.analytics),
      marketing: Boolean(parsed.marketing),
      policyVersion: POLICY_VERSION,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      visitorId:
        typeof parsed.visitorId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(parsed.visitorId)
          ? parsed.visitorId
          : generateVisitorId(),
    };
  } catch {
    return null;
  }
}

export function generateVisitorId(): string {
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  return 'vis_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function saveStoredConsent(prefs: ConsentPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // storage unavailable
  }
  window.__apigradeConsent = prefs;
  applyConsentToAnalytics(prefs);
}

function loadExternalScript(src: string, id: string): void {
  if (document.getElementById(id)) return;
  const script = document.createElement('script');
  script.id = id;
  script.async = true;
  script.src = src;
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
}

export function applyConsentToAnalytics(prefs: ConsentPreferences): void {
  if (typeof window === 'undefined') return;

  const gaId = (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined)?.trim() ?? '';
  const gtmId = (import.meta.env.VITE_GTM_ID as string | undefined)?.trim() ?? '';
  const metaPixelId = (import.meta.env.VITE_META_PIXEL_ID as string | undefined)?.trim() ?? '';

  if (prefs.analytics && !analyticsLoaded) {
    if (/^G-[A-Z0-9]{6,15}$/i.test(gaId)) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag(...args: unknown[]) {
        window.dataLayer?.push(args);
      };
      window.gtag('js', new Date());
      window.gtag('config', gaId, { anonymize_ip: true });
      loadExternalScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`, 'apigrade-ga4');
      analyticsLoaded = true;
    }
    if (/^GTM-[A-Z0-9]{5,12}$/i.test(gtmId)) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
      loadExternalScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`, 'apigrade-gtm');
      analyticsLoaded = true;
    }
  }

  if (prefs.marketing && !marketingLoaded && /^\d{8,20}$/.test(metaPixelId)) {
    const fbqStub = function (...args: unknown[]) {
      (fbqStub as unknown as { queue: unknown[] }).queue.push(args);
    } as ((...args: unknown[]) => void) & { queue: unknown[]; loaded: boolean; version: string };
    fbqStub.queue = [];
    fbqStub.loaded = true;
    fbqStub.version = '2.0';
    window.fbq = fbqStub;
    window.fbq('init', metaPixelId);
    window.fbq('track', 'PageView');
    loadExternalScript('https://connect.facebook.net/en_US/fbevents.js', 'apigrade-meta-pixel');
    marketingLoaded = true;
  }
}

export function trackConversionEvent(eventName: string, params?: Record<string, string | number | boolean>): void {
  const consent = window.__apigradeConsent ?? getStoredConsent();
  if (!consent) return;
  // Never transmit passwords, emails, tokens, or secrets to advertising platforms
  const safeParams: Record<string, string | number | boolean> = {};
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (!/(email|password|secret|token|key|phone|card|iban)/i.test(k)) {
        safeParams[k] = v;
      }
    }
  }
  if (consent.analytics && typeof window.gtag === 'function') {
    window.gtag('event', eventName, safeParams);
  }
  if (consent.marketing && typeof window.fbq === 'function') {
    window.fbq('trackCustom', eventName, safeParams);
  }
}

export { POLICY_VERSION };
