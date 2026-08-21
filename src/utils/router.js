import { useCallback, useEffect, useMemo, useState } from 'react';

export const routes = [
  { id: 'login', pattern: /^\/login$/, public: true },
  { id: 'dashboard', pattern: /^\/dashboard$/, public: false },
  { id: 'whatsapp', pattern: /^\/whatsapp(-setup)?$/, public: false },
  { id: 'operations', pattern: /^\/operations$/, public: false },
  { id: 'reports', pattern: /^\/reports$/, public: false },
  { id: 'suppliers', pattern: /^\/suppliers$/, public: false },
  { id: 'credit', pattern: /^\/credit$/, public: false },
  { id: 'product-new', pattern: /^\/products\/new$/, public: false },
  { id: 'product-edit', pattern: /^\/products\/([^/]+)\/edit$/, public: false },
  { id: 'products', pattern: /^\/products$/, public: false },
  { id: 'archive', pattern: /^\/products\/archive$/, public: false },
  { id: 'inventory', pattern: /^\/inventory$/, public: false },
  { id: 'settings', pattern: /^\/settings$/, public: false },
];

export function getHashPath() {
  return window.location.hash.replace(/^#/, '') || '/login';
}

export function resolveRoute(path) {
  for (const route of routes) {
    const match = path.match(route.pattern);
    if (match) return { route, params: match.slice(1) };
  }
  return null;
}

export function navigate(path) {
  window.location.hash = `#${path}`;
}

export function useHashRouter(isLoggedIn) {
  const [path, setPath] = useState(getHashPath);

  useEffect(() => {
    const syncPath = () => setPath(getHashPath());
    window.addEventListener('hashchange', syncPath);
    return () => window.removeEventListener('hashchange', syncPath);
  }, []);

  const resolution = useMemo(() => resolveRoute(path), [path]);
  const guardedPath = useMemo(() => {
    if (!resolution) return isLoggedIn ? path : '/login';
    if (!resolution.route.public && !isLoggedIn) return '/login';
    if (resolution.route.public && isLoggedIn) return '/dashboard';
    return path;
  }, [isLoggedIn, path, resolution]);

  useEffect(() => {
    if (guardedPath !== path) navigate(guardedPath);
  }, [guardedPath, path]);

  const go = useCallback((nextPath) => navigate(nextPath), []);
  return { path: guardedPath, resolution: resolveRoute(guardedPath), navigate: go };
}
