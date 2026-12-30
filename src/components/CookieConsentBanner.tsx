import React, { useEffect, useState } from 'react';
import { Cookie, ShieldCheck, X } from 'lucide-react';
import {
  applyConsentToAnalytics,
  generateVisitorId,
  getStoredConsent,
  POLICY_VERSION,
  saveStoredConsent,
  type ConsentPreferences,
} from '../lib/analytics';
import { apiRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

export const CookieConsentBanner: React.FC = () => {
  const { locale, t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const existing = getStoredConsent();
    if (existing) {
      window.__apigradeConsent = existing;
      applyConsentToAnalytics(existing);
      setAnalytics(existing.analytics);
      setMarketing(existing.marketing);
    } else {
      setVisible(true);
    }

    const openListener = () => {
      const current = getStoredConsent();
      if (current) {
        setAnalytics(current.analytics);
        setMarketing(current.marketing);
      }
      setShowPrefs(true);
      setVisible(true);
    };
    window.addEventListener('apigrade:open-cookie-prefs', openListener);
    return () => window.removeEventListener('apigrade:open-cookie-prefs', openListener);
  }, []);

  const persistChoice = async (nextAnalytics: boolean, nextMarketing: boolean) => {
    setSaving(true);
    const existing = getStoredConsent();
    const visitorId = existing?.visitorId || generateVisitorId();
    const prefs: ConsentPreferences = {
      necessary: true,
      analytics: nextAnalytics,
      marketing: nextMarketing,
      policyVersion: POLICY_VERSION,
      updatedAt: new Date().toISOString(),
      visitorId,
    };
    saveStoredConsent(prefs);
    setAnalytics(nextAnalytics);
    setMarketing(nextMarketing);
    setShowPrefs(false);
    setVisible(false);

    try {
      await apiRequest('/api/public/consent', {
        method: 'POST',
        body: {
          visitorId,
          analytics: nextAnalytics,
          marketing: nextMarketing,
          policyVersion: POLICY_VERSION,
          locale,
        },
      });
    } catch {
      // Consent choice remains respected locally even if offline
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-modal={showPrefs}
      aria-labelledby="cookie-consent-title"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
          <div>
            <h2 id="cookie-consent-title" className="text-sm font-semibold text-slate-900">
              {t('Privacidade e Preferências de Cookies', 'Privacy & Cookie Preferences')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {t(
                'Usamos cookies essenciais para autenticação e segurança. Cookies de analítica e marketing só são activados com o seu consentimento explícito.',
                'We use essential cookies for authentication and security. Analytics and marketing cookies are only enabled with your explicit consent.'
              )}
            </p>
          </div>
        </div>
        {showPrefs && (
          <button
            type="button"
            onClick={() => {
              setShowPrefs(false);
              if (getStoredConsent()) setVisible(false);
            }}
            aria-label={t('Fechar preferências de cookies', 'Close cookie preferences')}
            className="rounded-md p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {showPrefs && (
        <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-3 text-xs">
          <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
            <div>
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>{t('Essenciais (sempre activos)', 'Essential (always active)')}</span>
              </div>
              <p className="mt-0.5 text-slate-600">
                {t(
                  'Sessão segura HttpOnly, protecção CSRF e preferências de idioma e segurança.',
                  'Secure HttpOnly session, CSRF protection, language, and security preferences.'
                )}
              </p>
            </div>
            <span className="font-mono text-[11px] font-medium text-emerald-700">
              {t('Activo', 'Active')}
            </span>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
            <div>
              <div className="font-semibold text-slate-900">
                {t('Analítica de Desempenho', 'Performance Analytics')}
              </div>
              <p className="mt-0.5 text-slate-600">
                {t(
                  'Ajuda a medir latência e melhorar a experiência sem expor dados sensíveis.',
                  'Helps measure latency and improve experience without exposing sensitive data.'
                )}
              </p>
            </div>
            <input
              type="checkbox"
              checked={analytics}
              onChange={(e) => setAnalytics(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
            <div>
              <div className="font-semibold text-slate-900">
                {t('Marketing e Conversão', 'Marketing & Conversion')}
              </div>
              <p className="mt-0.5 text-slate-600">
                {t(
                  'Permite medir campanhas de aquisição apenas após consentimento.',
                  'Allows measuring acquisition campaigns only after explicit consent.'
                )}
              </p>
            </div>
            <input
              type="checkbox"
              checked={marketing}
              onChange={(e) => setMarketing(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
          </label>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setShowPrefs((prev) => !prev)}
          disabled={saving}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {showPrefs ? t('Ocultar opções', 'Hide options') : t('Personalizar', 'Customize')}
        </button>
        <button
          type="button"
          onClick={() => void persistChoice(false, false)}
          disabled={saving}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {t('Apenas essenciais', 'Essential only')}
        </button>
        {showPrefs ? (
          <button
            type="button"
            onClick={() => void persistChoice(analytics, marketing)}
            disabled={saving}
            className="rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
          >
            {t('Guardar preferências', 'Save preferences')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void persistChoice(true, true)}
            disabled={saving}
            className="rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
          >
            {t('Aceitar todos', 'Accept all')}
          </button>
        )}
      </div>
    </div>
  );
};
