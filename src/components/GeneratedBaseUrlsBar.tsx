import React, { useState } from 'react';
import { Check, Copy, Globe, Webhook } from 'lucide-react';
import type { WorkspaceBaseUrls } from '../shared/types';
import { copyToClipboard } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

interface GeneratedBaseUrlsBarProps {
  baseUrls: WorkspaceBaseUrls;
  title?: string;
}

export const GeneratedBaseUrlsBar: React.FC<GeneratedBaseUrlsBarProps> = ({
  baseUrls,
  title,
}) => {
  const { t } = useI18n();
  const [copiedKey, setCopiedKey] = useState<'api' | 'webhook' | null>(null);
  const isPrivatePreview = /^https?:\/\/ais-dev-/i.test(baseUrls.webhookReceiveBaseUrl || baseUrls.origin || '');
  const heading = title ?? t('Os seus links principais', 'Your main links');

  const handleCopy = async (key: 'api' | 'webhook', value: string) => {
    await copyToClipboard(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <section
      aria-label={heading}
      className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900">{heading}</h2>
        <span className={`text-xs font-semibold ${isPrivatePreview ? 'text-amber-700' : 'text-emerald-700'}`}>
          {isPrivatePreview ? t('Modo teste (privado)', 'Private preview') : t('Pronto a usar', 'Ready to use')}
        </span>
      </div>

      {isPrivatePreview && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 leading-relaxed">
          <strong>{t('Dica importante:', 'Heads up:')}</strong>{' '}
          {t(
            'Este link de teste (ais-dev) só funciona dentro da pré-visualização. Para receber avisos reais de fora, publique o site primeiro e copie sempre o link completo da app.',
            'This preview link (ais-dev) only works here. To receive real external alerts, publish the site first and copy the full app link.'
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div className="flex items-center justify-between gap-3 bg-slate-50 rounded-2xl px-4 py-3 min-w-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Globe className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>{t('Link das suas APIs', 'Your API link')}</span>
            </div>
            <code
              className="block font-mono text-xs text-slate-900 truncate"
              title={baseUrls.apiBaseUrl}
            >
              {baseUrls.apiBaseUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('api', baseUrls.apiBaseUrl)}
            className="px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-white border border-slate-200 hover:bg-blue-50 rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
          >
            {copiedKey === 'api' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t('Copiado!', 'Copied!')}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>{t('Copiar', 'Copy')}</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 bg-slate-50 rounded-2xl px-4 py-3 min-w-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Webhook className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>{t('Início do link de avisos', 'Alert link prefix')}</span>
            </div>
            <code
              className="block font-mono text-xs text-slate-900 truncate"
              title={baseUrls.webhookReceiveBaseUrl}
            >
              {baseUrls.webhookReceiveBaseUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('webhook', baseUrls.webhookReceiveBaseUrl)}
            className="px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-white border border-slate-200 hover:bg-blue-50 rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
          >
            {copiedKey === 'webhook' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t('Copiado!', 'Copied!')}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>{t('Copiar', 'Copy')}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
