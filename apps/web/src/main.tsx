import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { CaptureProvider } from './capture.tsx';
import { ToastProvider } from './toast.tsx';
import './styles.css';

// The service worker (production only: in development Vite serves fresh files).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
  // The first time it takes over, the screens' answers so far weren't kept: fetch them through it,
  // so the app can be read offline from the start.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    for (const path of ['/api/me', '/api/overview', '/api/items', '/api/settings', '/api/preparedness']) {
      fetch(path, { credentials: 'same-origin' }).catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <CaptureProvider>
        <App />
      </CaptureProvider>
    </ToastProvider>
  </StrictMode>,
);
