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
        body: { visitorId, analytics: nextAnalytics, marketing: nextMarketing, policyVersion: POLICY_VERSION, locale },
      });
    } catch {
      // Respect choice locally even if offline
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
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl bg-blue-50 text-[#1D4ED8] flex items-center justify-center shrink-0">
            <Cookie className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id="cookie-consent-title" className="text-base font-bold text-slate-900">
              {t('Podemos usar cookies?', 'Can we use cookies?')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {t(
                'Os cookies básicos mantêm a sua conta segura. Pode escolher se quer activar os extras.',
                'Basic cookies keep your account safe. You can choose whether to allow extras.'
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
            aria-label={t('Fechar', 'Close')}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {showPrefs && (
        <div className="space-y-2.5 border-t border-slate-100 pt-3 text-xs">
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3.5">
            <div>
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>{t('Básicos (sempre ligados)', 'Basic (always on)')}</span>
              </div>
              <p className="mt-0.5 text-slate-500">{t('Para fazer login com segurança.', 'To keep sign-in safe.')}</p>
            </div>
            <span className="font-semibold text-emerald-700">{t('Ligado', 'On')}</span>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200 p-3.5">
            <div>
              <div className="font-semibold text-slate-900">{t('Estatísticas', 'Analytics')}</div>
              <p className="mt-0.5 text-slate-500">{t('Ajuda a deixar o site mais rápido.', 'Helps keep the site fast.')}</p>
            </div>
            <input type="checkbox" checked={analytics} onChange={(e) => setAnalytics(e.target.checked)} className="h-4 w-4 accent-[#1D4ED8]" />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200 p-3.5">
            <div>
              <div className="font-semibold text-slate-900">{t('Anúncios', 'Marketing')}</div>
              <p className="mt-0.5 text-slate-500">{t('Só se aceitar.', 'Only if you agree.')}</p>
            </div>
            <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} className="h-4 w-4 accent-[#1D4ED8]" />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setShowPrefs((prev) => !prev)}
          disabled={saving}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          {showPrefs ? t('Esconder', 'Hide') : t('Escolher', 'Choose')}
        </button>
        <button
          type="button"
          onClick={() => void persistChoice(false, false)}
          disabled={saving}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          {t('Só os básicos', 'Basic only')}
        </button>
        {showPrefs ? (
          <button
            type="button"
            onClick={() => void persistChoice(analytics, marketing)}
            disabled={saving}
            className="rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] cursor-pointer"
          >
            {t('Guardar', 'Save')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void persistChoice(true, true)}
            disabled={saving}
            className="rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] cursor-pointer"
          >
            {t('Aceitar', 'Accept')}
          </button>
        )}
      </div>
    </div>
  );
};
