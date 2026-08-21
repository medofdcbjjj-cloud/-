import { clearSessionToken, getSessionToken } from './session.js';

export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  const token = options.token ?? getSessionToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body !== undefined && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');

  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    body: options.body === undefined || options.body instanceof FormData
      ? options.body
      : JSON.stringify(options.body),
  });
  if (response.status === 401 && options.clearOnUnauthorized !== false) {
    clearSessionToken();
    window.dispatchEvent(new Event('apple-care:unauthorized'));
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new ApiError(payload.error || payload.message || 'Request failed', response.status, payload.details);
  }
  if (response.status === 204) return null;
  return response.json();
}
