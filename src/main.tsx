import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { I18nProvider } from './lib/i18n.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <I18nProvider>
    <App />
  </I18nProvider>
);

function startAutomaticUpdates(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  let controlled = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  const checkForUpdate = async (registration: ServiceWorkerRegistration): Promise<void> => {
    try {
      await registration.update();
      const response = await fetch('/build-version.json', {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!response.ok) return;
      const latest = (await response.json()) as { buildId?: string };
      if (latest.buildId && latest.buildId !== __APIGRADE_BUILD_ID__) {
        registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
        await registration.update();
      }
    } catch {
      // Keep the current session working when the network is temporarily unavailable.
    }
  };

  void navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then((registration) => {
      void checkForUpdate(registration);
      window.setInterval(() => {
        if (!document.hidden) void checkForUpdate(registration);
      }, 60_000);
      window.addEventListener('focus', () => void checkForUpdate(registration));
    })
    .catch(() => {
      // The application remains usable where Service Workers are unavailable.
    });
}

if (import.meta.env.PROD) {
  window.addEventListener('load', startAutomaticUpdates, { once: true });
}
