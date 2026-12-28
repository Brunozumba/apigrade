import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/apiClient';

type Page = { path: string; title: string; body: string; metaDescription: string; updatedAt: string };

export function CmsPageView({ path }: { path: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const slug = path.replace(/^\\/+/, '').split('/').map(encodeURIComponent).join('/');
    void apiRequest<{page:Page}>('/api/public/pages/' + slug)
      .then(result => { if (active) setPage(result.page); })
      .catch(() => { if (active) setPage(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path]);
  if (loading) return <div className="min-h-screen grid place-items-center text-sm text-slate-500">A carregar página...</div>;
  if (!page) return <div className="min-h-screen grid place-items-center text-sm text-slate-500">Página não encontrada.</div>;
  return <main className="min-h-screen bg-white"><article className="mx-auto max-w-4xl px-6 py-16"><h1 className="text-3xl font-bold text-slate-900">{page.title}</h1><div className="mt-8 whitespace-pre-wrap text-base leading-8 text-slate-700">{page.body}</div></article></main>;
}
