import { request } from './http.js';
import { clearSessionToken, getSessionToken, storeSessionToken } from './session.js';

let currentUserRequest = null;

export const authService = {
  isLoggedIn: () => Boolean(getSessionToken()),

  async login(username, password, remember = false) {
    const result = await request('/auth/login', {
      method: 'POST',
      body: { username, password, remember },
      token: '',
      clearOnUnauthorized: false,
    });
    storeSessionToken(result.token, remember);
    currentUserRequest = Promise.resolve(result.user);
    return result.user;
  },

  async getCurrentUser() {
    if (!currentUserRequest) {
      currentUserRequest = request('/auth/me')
        .then((result) => result.user)
        .catch((error) => {
          currentUserRequest = null;
          throw error;
        });
    }
    return currentUserRequest;
  },

  logout() {
    const token = getSessionToken();
    currentUserRequest = null;
    clearSessionToken();
    if (token) request('/auth/logout', { method: 'POST', token, clearOnUnauthorized: false }).catch(() => {});
  },
};
