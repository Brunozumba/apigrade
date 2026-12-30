import { useEffect, useState } from 'react';
import type { OnboardingProvisionBundle, UserPublic } from './shared/types';
import { apiRequest } from './lib/apiClient';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthViews } from './components/AuthViews';
import { UserWorkspace } from './components/UserWorkspace';
import { AdminConsole, AdminLoginView } from './components/AdminConsole';
import { UserCommunications } from './components/UserCommunications';
import { Cookie } from 'lucide-react';
import { CmsPageView } from './components/CmsPageView';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { LandingPage } from './components/LandingPage';
import { useI18n } from './lib/i18n';

function getPathInfo() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  return { path, token: params.get('token') || '' };
}

export default function App() {
  const { locale, t } = useI18n();
  const [route, setRoute] = useState(() => getPathInfo().path);
  const [queryToken, setQueryToken] = useState(() => getPathInfo().token);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [onboardingBundle, setOnboardingBundle] = useState<OnboardingProvisionBundle | null>(null);
  const [admin, setAdmin] = useState<UserPublic | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);

  const navigate = (nextPath: string) => {
    window.history.pushState({}, '', nextPath);
    const info = getPathInfo();
    setRoute(info.path);
    setQueryToken(info.token);
  };

  useEffect(() => {
    const onPopState = () => {
      const info = getPathInfo();
      setRoute(info.path);
      setQueryToken(info.token);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        if (route.startsWith('/admin')) {
          try {
            const res = await apiRequest<{ authenticated?: boolean; admin: UserPublic | null }>('/api/admin/me');
            setAdmin(res.authenticated && res.admin ? res.admin : null);
          } catch {
            setAdmin(null);
          }
        } else {
          try {
            const res = await apiRequest<{ authenticated?: boolean; user: UserPublic | null }>('/api/auth/me');
            setUser(res.authenticated && res.user ? res.user : null);
          } catch {
            setUser(null);
          }
        }
      } finally {
        setBootstrapping(false);
      }
    })();
  }, [route]);

  useEffect(() => {
    const isPrivate =
      route.startsWith('/admin') ||
      route.startsWith('/dashboard') ||
      route.startsWith('/verify-email') ||
      route.startsWith('/reset-password');

    let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.name = 'robots';
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.content = isPrivate ? 'noindex, nofollow' : 'index, follow';

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = `${window.location.origin}${route === '/' ? '/' : route}`;

    const absoluteUrl = canonical.href;
    for (const lang of ['pt', 'pt-PT', 'pt-AO', 'en', 'x-default']) {
      let alt = document.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${lang}"]`);
      if (!alt) {
        alt = document.createElement('link');
        alt.rel = 'alternate';
        alt.hreflang = lang;
        document.head.appendChild(alt);
      }
      alt.href = absoluteUrl;
    }

    const routeTitlesPt: Record<string, string> = {
      '/': 'ApiGrade — Gestão Segura de APIs, Webhooks e Eventos',
      '/login': 'Entrar — ApiGrade',
      '/register': 'Criar Conta — ApiGrade',
      '/dashboard': 'Painel do Utilizador — ApiGrade',
      '/admin': 'Consola Administrativa — ApiGrade',
      '/admin/login': 'Acesso Administrativo — ApiGrade',
      '/privacidade': 'Política de Privacidade — ApiGrade',
      '/termos': 'Termos de Utilização — ApiGrade',
      '/cookies': 'Política de Cookies — ApiGrade',
      '/sobre': 'Sobre o ApiGrade — Plataforma de APIs e Webhooks',
    };
    const routeTitlesEn: Record<string, string> = {
      '/': 'ApiGrade — Secure API, Webhook and Event Management',
      '/login': 'Sign In — ApiGrade',
      '/register': 'Create Account — ApiGrade',
      '/dashboard': 'Workspace Dashboard — ApiGrade',
      '/admin': 'Admin Console — ApiGrade',
      '/admin/login': 'Admin Access — ApiGrade',
      '/privacidade': 'Privacy Policy — ApiGrade',
      '/termos': 'Terms of Service — ApiGrade',
      '/cookies': 'Cookie Policy — ApiGrade',
      '/sobre': 'About ApiGrade — API and Webhook Platform',
    };
    const titles = locale === 'en' ? routeTitlesEn : routeTitlesPt;
    document.title = titles[route] ?? (locale === 'en' ? routeTitlesEn['/'] : routeTitlesPt['/']);
  }, [route, locale]);

  useEffect(() => {
    void apiRequest('/api/public/track-view', { method: 'POST', body: { path: route, referrer: document.referrer } }).catch(() => undefined);
  }, [route]);

  const handleUserLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setUser(null);
    setOnboardingBundle(null);
    navigate('/login');
  };

  const handleAdminLogout = async () => {
    try {
      await apiRequest('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAdmin(null);
    navigate('/admin/login');
  };

  return (
    <ErrorBoundary>
      <div id="main-content" tabIndex={-1} className="outline-none">
        {bootstrapping ? (
          <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
            <div className="text-sm text-slate-500">{t('A carregar ApiGrade...', 'Loading ApiGrade...')}</div>
          </div>
        ) : route.startsWith('/admin') ? (
          admin ? (
            <AdminConsole
              admin={admin}
              onLogout={handleAdminLogout}
              onBackToApp={() => navigate('/dashboard')}
            />
          ) : (
            <AdminLoginView
              onAdminAuthenticated={(adm) => {
                setAdmin(adm);
                navigate('/admin');
              }}
              onBackToApp={() => navigate('/login')}
            />
          )
        ) : (
          <CmsPageView path={route} fallback={
            user ? (
              <>
                <UserWorkspace
                  user={user}
                  onboardingBundle={onboardingBundle}
                  onDismissOnboarding={() => setOnboardingBundle(null)}
                  onUserUpdated={setUser}
                  onLogout={handleUserLogout}
                />
                <UserCommunications />
                <footer className="fixed bottom-0 right-0 z-30 flex items-center gap-1.5 p-2" aria-label="Rodapé">
                  <PWAInstallButton />
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new Event('apigrade:open-cookie-prefs'))}
                    aria-label="Preferências de cookies"
                    title="Preferências de cookies"
                    className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-400 shadow-sm hover:text-slate-700"
                  >
                    <Cookie className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/admin/login')}
                    aria-label="ApiGrade"
                    title="ApiGrade"
                    className="rounded-lg border border-slate-200 bg-white/90 p-1.5 shadow-sm hover:bg-white transition-colors cursor-pointer"
                  >
                    <img src="/icon.svg" alt="ApiGrade" className="h-5 w-5 rounded" />
                  </button>
                </footer>
              </>
            ) : route === '/' ? (
              <LandingPage
                onGetStarted={() => navigate('/register')}
                onLogin={() => navigate('/login')}
                onNavigate={navigate}
                onAdminAccess={() => navigate('/admin/login')}
              />
            ) : (
              <>
                <AuthViews
                  initialMode={
                    route === '/register'
                      ? 'register'
                      : route === '/verify-email'
                      ? 'verify'
                      : route === '/reset-password'
                      ? 'reset'
                      : 'login'
                  }
                  initialToken={queryToken}
                  onAuthenticated={(u, bundle) => {
                    setUser(u);
                    if (bundle) setOnboardingBundle(bundle);
                    navigate('/dashboard');
                  }}
                  onNavigateAdmin={() => navigate('/admin/login')}
                />
                <footer className="fixed bottom-0 right-0 z-30 flex items-center gap-1.5 p-2" aria-label="Rodapé">
                  <PWAInstallButton />
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new Event('apigrade:open-cookie-prefs'))}
                    aria-label="Preferências de cookies"
                    title="Preferências de cookies"
                    className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-400 shadow-sm hover:text-slate-700"
                  >
                    <Cookie className="h-4 w-4" />
                  </button>
                </footer>
              </>
            )
          } />
        )}
      </div>
      <CookieConsentBanner />
    </ErrorBoundary>
  );
}
