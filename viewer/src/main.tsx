import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Root frontier (BC-VD-001): a shell-level render crash (header,
        sidebar, providers) must never leave a blank page — fall back to
        a reload prompt instead. Per-view boundaries inside App handle
        view-level crashes without reaching this one. */}
    <ErrorBoundary reloadOnRetry>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
