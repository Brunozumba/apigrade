import React, { useState } from 'react';
import { Check, Copy, Globe, Webhook } from 'lucide-react';
import type { WorkspaceBaseUrls } from '../shared/types';
import { copyToClipboard } from '../lib/apiClient';

interface GeneratedBaseUrlsBarProps {
  baseUrls: WorkspaceBaseUrls;
  title?: string;
}

export const GeneratedBaseUrlsBar: React.FC<GeneratedBaseUrlsBarProps> = ({
  baseUrls,
  title = 'URLs Base Gerados pelo Sistema',
}) => {
  const [copiedKey, setCopiedKey] = useState<'api' | 'webhook' | null>(null);
  const isPrivatePreview = /^https?:\/\/ais-dev-/i.test(baseUrls.webhookReceiveBaseUrl || baseUrls.origin || '');

  const handleCopy = async (key: 'api' | 'webhook', value: string) => {
    await copyToClipboard(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <section
      aria-label={title}
      className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          {title}
        </h2>
        <span
          className={`text-[11px] font-mono ${
            isPrivatePreview ? 'text-amber-700' : 'text-emerald-700'
          }`}
        >
          {isPrivatePreview
            ? 'Pré-visualização privada (ais-dev)'
            : 'Endpoints HTTPS activos'}
        </span>
      </div>

      {isPrivatePreview && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 leading-relaxed">
          <strong>Atenção para webhooks externos (ex.: MoMenu / paguei.ao):</strong> o endereço{' '}
          <code className="font-mono">ais-dev-...</code> é privado da pré-visualização e devolve{' '}
          <strong>HTTP 302</strong> a servidores externos. Para receber eventos reais, publique a
          aplicação (ou configure <code className="font-mono">PUBLIC_WEBHOOK_ORIGIN</code> /{' '}
          <code className="font-mono">APP_URL</code> com um domínio público HTTPS) e cole sempre o{' '}
          <strong>URL completo</strong> (<code className="font-mono">/webhooks/seu-slug</code>), nunca apenas{' '}
          <code className="font-mono">/webhooks</code>.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Generated API Base URL */}
        <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 min-w-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <Globe className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
              <span>URL Base da API</span>
            </div>
            <code
              className="block font-mono text-xs font-medium text-slate-900 truncate"
              title={baseUrls.apiBaseUrl}
            >
              {baseUrls.apiBaseUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('api', baseUrls.apiBaseUrl)}
            className="px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1 shrink-0 transition-colors"
          >
            {copiedKey === 'api' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar</span>
              </>
            )}
          </button>
        </div>

        {/* Generated Webhook Base URL */}
        <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 min-w-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <Webhook className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
              <span>Prefixo Base de Webhooks (adicione /slug)</span>
            </div>
            <code
              className="block font-mono text-xs font-medium text-slate-900 truncate"
              title={baseUrls.webhookReceiveBaseUrl}
            >
              {baseUrls.webhookReceiveBaseUrl}
            </code>
            <p className="text-[11px] text-slate-500">
              Copie o URL completo <code className="font-mono">/webhooks/seu-slug</code> em Webhooks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('webhook', baseUrls.webhookReceiveBaseUrl)}
            className="px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1 shrink-0 transition-colors"
          >
            {copiedKey === 'webhook' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
