import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/design-system.css';
import './styles/components.css';
import './styles/pages.css';

const staleBuildReloadKey = 'apple-care-stale-build-reload';
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const lastReload = Number(sessionStorage.getItem(staleBuildReloadKey) || 0);
  if (Date.now() - lastReload < 10_000) return;
  sessionStorage.setItem(staleBuildReloadKey, String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
