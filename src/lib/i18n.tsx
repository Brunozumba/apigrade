import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Globe } from 'lucide-react';

export type AppLocale = 'pt' | 'en';
export type LocaleSource = 'manual' | 'geo_header' | 'accept_language' | 'browser' | 'default';

const STORAGE_KEY = 'apigrade_lang';

interface I18nContextValue {
  locale: AppLocale;
  country: string | null;
  source: LocaleSource;
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (pt: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function readInitialBrowserLocale(): { locale: AppLocale; source: LocaleSource } {
  if (typeof window === 'undefined') return { locale: 'pt', source: 'default' };
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'pt' || saved === 'en') {
      return { locale: saved, source: 'manual' };
    }
  } catch {
    // ignore storage errors
  }

  const langs = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : navigator.language
    ? [navigator.language]
    : [];

  for (const tag of langs) {
    const lower = tag.toLowerCase();
    if (lower.startsWith('pt')) return { locale: 'pt', source: 'browser' };
    if (lower.startsWith('en')) return { locale: 'en', source: 'browser' };
  }
  return { locale: 'pt', source: 'default' };
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => readInitialBrowserLocale(), []);
  const [locale, setLocaleState] = useState<AppLocale>(initial.locale);
  const [country, setCountry] = useState<string | null>(null);
  const [source, setSource] = useState<LocaleSource>(initial.source);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    // Respect explicit user choice saved in localStorage
    if (source === 'manual') return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/public/locale', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          locale?: AppLocale;
          country?: string | null;
          source?: LocaleSource;
        };
        if (cancelled) return;
        if (data.country) setCountry(data.country);
        // Only override browser guess when the server has a real CDN/proxy geo country
        if (data.source === 'geo_header' && (data.locale === 'pt' || data.locale === 'en')) {
          setLocaleState(data.locale);
          setSource('geo_header');
        } else if (
          data.source === 'accept_language' &&
          initial.source === 'default' &&
          (data.locale === 'pt' || data.locale === 'en')
        ) {
          setLocaleState(data.locale);
          setSource('accept_language');
        }
      } catch {
        // Keep browser/default locale safely
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source, initial.source]);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    setSource('manual');
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'pt' ? 'en' : 'pt');
  }, [locale, setLocale]);

  const t = useCallback(
    (pt: string, en: string) => (locale === 'en' ? en : pt),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, country, source, setLocale, toggleLocale, t }),
    [locale, country, source, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: 'pt',
      country: null,
      source: 'default',
      setLocale: () => undefined,
      toggleLocale: () => undefined,
      t: (pt) => pt,
    };
  }
  return ctx;
}

export const LanguageSwitcher: React.FC<{
  variant?: 'light' | 'dark';
  compact?: boolean;
  className?: string;
}> = ({ variant = 'light', compact = false, className = '' }) => {
  const { locale, country, setLocale, t } = useI18n();
  const isDark = variant === 'dark';

  const containerCls = isDark
    ? 'inline-flex items-center rounded-lg border border-slate-700 bg-slate-900/80 p-0.5 text-xs'
    : 'inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs';

  const btnCls = (active: boolean) =>
    active
      ? isDark
        ? 'px-2 py-1 rounded-md font-semibold bg-slate-700 text-white transition-colors cursor-pointer'
        : 'px-2 py-1 rounded-md font-semibold bg-white text-slate-900 shadow-sm transition-colors cursor-pointer'
      : isDark
      ? 'px-2 py-1 rounded-md font-medium text-slate-400 hover:text-white transition-colors cursor-pointer'
      : 'px-2 py-1 rounded-md font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer';

  const ariaLabel = t('Mudar idioma', 'Switch language');
  const titleText = country
    ? `${ariaLabel} (${country})`
    : ariaLabel;

  return (
    <div role="group" aria-label={ariaLabel} title={titleText} className={`${containerCls} ${className}`}>
      {!compact && (
        <Globe
          className={`w-3.5 h-3.5 ml-1.5 mr-1 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
          aria-hidden="true"
        />
      )}
      <button
        type="button"
        onClick={() => setLocale('pt')}
        aria-pressed={locale === 'pt'}
        className={btnCls(locale === 'pt')}
      >
        PT
      </button>
      <button
        type="button"
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        className={btnCls(locale === 'en')}
      >
        EN
      </button>
    </div>
  );
};
