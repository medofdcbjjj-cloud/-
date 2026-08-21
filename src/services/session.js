const SESSION_KEY = 'apple_care_session';
let memoryToken = '';

export function getSessionToken() {
  if (memoryToken) return memoryToken;
  try {
    const token = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) || '';
    return token === 'true' ? '' : token;
  } catch {
    return '';
  }
}

export function storeSessionToken(token, remember) {
  memoryToken = token;
  try {
    const activeStorage = remember ? localStorage : sessionStorage;
    const inactiveStorage = remember ? sessionStorage : localStorage;
    inactiveStorage.removeItem(SESSION_KEY);
    activeStorage.setItem(SESSION_KEY, token);
  } catch {
    // The current tab continues using the in-memory token when storage is blocked.
  }
}

export function clearSessionToken() {
  memoryToken = '';
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage may be blocked by the browser.
  }
}
