import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { CaptureProvider } from './capture.tsx';
import { ToastProvider } from './toast.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <CaptureProvider>
        <App />
      </CaptureProvider>
    </ToastProvider>
  </StrictMode>,
);
