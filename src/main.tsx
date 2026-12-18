import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import i18n from './i18n';
import './index.css';

const CHUNK_RELOAD_GUARD_KEY = 'plantify_chunk_reload_once';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      if (!window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)) {
        window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });

  if (import.meta.env.PROD) {
    try {
      let hadControllerAtBoot = Boolean(navigator.serviceWorker?.controller);
      const notifyUpdateAvailable = (applyUpdate: () => Promise<void> | void) => {
        window.dispatchEvent(
          new CustomEvent('plantify:sw-update-available', {
            detail: { applyUpdate },
          }),
        );
      };

      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          notifyUpdateAvailable(() => updateSW(true));
        },
        onRegisteredSW(_swUrl, registration) {
          if (!registration) return;
          if (registration.waiting) {
            notifyUpdateAvailable(() => updateSW(true));
          }
          const checkForUpdates = () => {
            void registration.update().catch(() => undefined);
          };
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              checkForUpdates();
            }
          });
          window.setInterval(checkForUpdates, 30 * 60 * 1000);
        },
        onRegisterError() {
          // Ignore SW registration failures in restricted/private contexts
        },
      });

      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (hadControllerAtBoot) {
            notifyUpdateAvailable(() => {
              window.location.reload();
            });
          } else {
            hadControllerAtBoot = true;
          }
        });
      }
    } catch {
      // Never block app boot on SW registration
    }
  } else if ('serviceWorker' in navigator) {
    // In dev preview, clear any previously registered service worker / precache
    // so stale cached chunks from prior builds cannot cause a blank screen.
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => undefined);
    if ('caches' in window) {
      void window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith('workbox-precache') || key.startsWith('plantify-pages-'))
              .map((key) => window.caches.delete(key)),
          ),
        )
        .catch(() => undefined);
    }
  }

  document.addEventListener('focusin', (event) => {
    if (window.innerWidth >= 1024) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      window.setTimeout(() => {
        if (typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 220);
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <I18nextProvider i18n={i18n}>
        <App />
      </I18nextProvider>
    </ErrorBoundary>
  </StrictMode>,
);
