import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

type Message = {
  id: string;
  title: string;
  message: string;
  kind: 'notification' | 'popup' | 'announcement' | 'advertisement' | 'cta';
  actionUrl?: string | null;
};

export function UserCommunications() {
  const { t } = useI18n();
  const [items, setItems] = useState<Message[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    void apiRequest<{ notifications: Message[] }>('/api/notifications')
      .then((result) => {
        if (active) setItems(result.notifications || []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const visible = items.filter((item) => !dismissed.includes(item.id));
  if (!visible.length) return null;
  const popup = visible.find((item) => item.kind === 'popup');
  const banners = visible.filter((item) => item.kind !== 'popup');

  return (
    <>
      {banners.length > 0 && (
        <div className="fixed top-3 inset-x-0 z-40 space-y-2 px-4 pointer-events-none">
          {banners.map((item) => (
            <div
              key={item.id}
              className="pointer-events-auto mx-auto max-w-3xl rounded-2xl border border-blue-200 bg-blue-50 px-5 py-3.5 text-sm text-blue-950 shadow-sm flex items-start justify-between gap-4"
            >
              <div className="space-y-0.5">
                <strong className="font-bold block">{item.title}</strong>
                <p className="text-blue-900">{item.message}</p>
                {item.actionUrl && (
                  <a
                    href={item.actionUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-xs font-semibold text-[#1D4ED8] hover:underline"
                  >
                    {t('Abrir link', 'Open link')}
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDismissed((v) => [...v, item.id])}
                aria-label={t('Fechar aviso', 'Dismiss message')}
                className="p-1 text-blue-700 hover:bg-blue-100 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {popup && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-7 shadow-xl space-y-4">
            <h2 className="font-display text-xl font-bold text-slate-900">{popup.title}</h2>
            <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{popup.message}</p>
            <div className="flex flex-wrap gap-2.5 pt-2">
              {popup.actionUrl && (
                <a
                  href={popup.actionUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-2xl bg-[#1D4ED8] hover:bg-[#1E40AF] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  {t('Saber mais', 'Learn more')}
                </a>
              )}
              <button
                type="button"
                onClick={() => setDismissed((v) => [...v, popup.id])}
                className="rounded-2xl bg-slate-100 hover:bg-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-900 cursor-pointer"
              >
                {t('Entendi', 'Got it')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
