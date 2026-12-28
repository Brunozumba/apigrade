import { useEffect, useState } from 'react';
import type { UserPublic } from './shared/types';
import { apiRequest } from './lib/apiClient';
import { signOutFirebase } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthViews } from './components/AuthViews';
import { UserWorkspace } from './components/UserWorkspace';
import { AdminConsole, AdminLoginView } from './components/AdminConsole';
import { UserCommunications } from './components/UserCommunications';
import { LockKeyhole } from 'lucide-react';
import { CmsPageView } from './components/CmsPageView';

function getPathInfo() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  return { path, token: params.get('token') || '' };
}

export default function App() {
  const [route, setRoute] = useState(() => getPathInfo().path);
  const [queryToken, setQueryToken] = useState(() => getPathInfo().token);
  const [user, setUser] = useState<UserPublic | null>(null);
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
    void apiRequest('/api/public/track-view', { method: 'POST', body: { path: route, referrer: document.referrer } }).catch(() => undefined);
  }, [route]);

  const handleUserLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await signOutFirebase();
    setUser(null);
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
      {bootstrapping ? (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
          <div className="text-sm text-slate-500">A carregar ApiGrade...</div>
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
      ) : !['/', '/login', '/register', '/verify-email', '/reset-password', '/dashboard'].includes(route) ? (
        <CmsPageView path={route} />
      ) : user ? (
        <>
          <UserWorkspace
            user={user}
            onUserUpdated={setUser}
            onLogout={handleUserLogout}
          />
          <UserCommunications />
          <button type="button" onClick={() => navigate('/admin/login')} aria-label="Acesso administrativo" title="Acesso administrativo" className="fixed bottom-3 right-3 z-30 rounded-full border border-slate-200 bg-white/90 p-2 text-slate-400 shadow-sm hover:text-slate-700">
            <LockKeyhole className="h-4 w-4" />
          </button>
        </>
      ) : (
        <AuthViews
          initialMode={
            route === '/verify-email'
              ? 'verify'
              : route === '/reset-password'
              ? 'reset'
              : 'login'
          }
          initialToken={queryToken}
          onAuthenticated={(u) => {
            setUser(u);
            navigate('/dashboard');
          }}
          onNavigateAdmin={() => navigate('/admin/login')}
        />
      )}
    </ErrorBoundary>
  );
}
