import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/apiClient';

type Message = { id: string; title: string; message: string; kind: 'notification'|'popup'|'announcement'|'advertisement'|'cta'; actionUrl?: string | null; };

export function UserCommunications() {
  const [items, setItems] = useState<Message[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    void apiRequest<{notifications:Message[]}>('/api/notifications')
      .then(result => { if (active) setItems(result.notifications || []); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  const visible = items.filter(item => !dismissed.includes(item.id));
  if (!visible.length) return null;
  const popup = visible.find(item => item.kind === 'popup');
  const banners = visible.filter(item => item.kind !== 'popup');
  return (
    <>
      {banners.length > 0 && <div className="fixed top-0 inset-x-0 z-40 space-y-1 px-3 pt-2 pointer-events-none">
        {banners.map(item => <div key={item.id} className="pointer-events-auto mx-auto max-w-5xl rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950 shadow-sm flex items-start justify-between gap-4">
          <div><strong>{item.title}</strong><p>{item.message}</p>{item.actionUrl && <a href={item.actionUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block font-semibold underline">Saber mais</a>}</div>
          <button type="button" onClick={() => setDismissed(v => [...v,item.id])} aria-label="Fechar aviso">×</button>
        </div>)}
      </div>}
      {popup && <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">{popup.title}</h2>
          <p className="text-sm text-slate-600 whitespace-pre-wrap">{popup.message}</p>{popup.actionUrl && <a href={popup.actionUrl} target="_blank" rel="noreferrer" className="inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm text-white">Saber mais</a>}
          <button type="button" onClick={() => setDismissed(v => [...v,popup.id])} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Compreendi</button>
        </div>
      </div>}
    </>
  );
}
