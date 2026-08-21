const endpoint = 'http://127.0.0.1:9222';
const appOrigin = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:5173';
const appUrl = `${appOrigin}/?smoke-test=${Date.now()}#/login`;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getPageTarget() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const targets = await fetch(`${endpoint}/json/list`).then((response) => response.json());
      const page = targets.find((target) => target.type === 'page');
      if (page) return page;
    } catch {
      // Chrome may still be starting.
    }
    await wait(250);
  }
  throw new Error('Chrome DevTools endpoint did not become ready.');
}

const target = await getPageTarget();
const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
const runtimeErrors = [];
const consoleWarnings = [];
const localNetworkFailures = [];
const requests = new Map();
let nextId = 1;
let loginRequestCount = 0;

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const details = message.params.exceptionDetails;
    runtimeErrors.push(details.exception?.description || details.text);
  }
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    runtimeErrors.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '));
  }
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'warning') {
    consoleWarnings.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '));
  }
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'warning') {
    consoleWarnings.push(message.params.entry.text);
  }
  if (message.method === 'Network.requestWillBeSent') {
    requests.set(message.params.requestId, message.params.request.url);
    if (message.params.request.url.includes('/api/auth/login')) loginRequestCount += 1;
  }
  if (message.method === 'Network.responseReceived') {
    const { response } = message.params;
    if (response.url.startsWith(appOrigin) && response.status >= 400 && response.status !== 401) {
      localNetworkFailures.push(`${response.status} ${response.url}`);
    }
  }
  if (message.method === 'Network.loadingFailed' && !message.params.canceled) {
    const url = requests.get(message.params.requestId) || '';
    if (url.startsWith(appOrigin)) localNetworkFailures.push(`${message.params.errorText} ${url}`);
  }
});

await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

function send(method, params = {}) {
  const id = nextId;
  nextId += 1;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 10000);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function assertSelector(selector, label) {
  const found = await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  if (!found) {
    const page = await evaluate(`({ url: location.href, body: document.body.innerText.slice(0, 300) })`);
    throw new Error(`Missing ${label}: ${selector}\nURL: ${page.url}\nBody: ${page.body}\nErrors: ${runtimeErrors.join(' | ')}`);
  }
  process.stdout.write(`PASS ${label}\n`);
}

async function waitForSelector(selector, label, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) {
      process.stdout.write(`PASS ${label}\n`);
      return;
    }
    await wait(100);
  }
  await assertSelector(selector, label);
}

async function go(hash, selector, label, delay = 1000) {
  await evaluate(`location.hash = ${JSON.stringify(hash)}`);
  await wait(delay);
  await waitForSelector(selector, label, 8000);
}

await send('Runtime.enable');
await send('Page.enable');
await send('Log.enable');
await send('Network.enable');
await send('Storage.clearDataForOrigin', {
  origin: appOrigin,
  storageTypes: 'local_storage,session_storage',
});
await send('Page.navigate', { url: appUrl });
await wait(400);
await evaluate('localStorage.clear(); sessionStorage.clear(); location.reload()');
await wait(2500);
await waitForSelector('.login-page', 'login page', 10000);
await evaluate(`(() => { const input = document.querySelector('#username'); input.focus(); input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); })()`);
await waitForSelector('.login-input-wrap.is-focused', 'login field focus animation', 3000);

await evaluate(`document.querySelector('.login-form').requestSubmit()`);
await wait(100);
await assertSelector('.form-error:not(.hidden)', 'login validation');
await assertSelector('.login-input-wrap.is-shaking', 'invalid login field shake animation');

const requestsBeforeInvalidLogin = loginRequestCount;
await send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 500,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
await evaluate(`(() => {
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setValue(document.querySelector('#username'), 'admin');
  setValue(document.querySelector('#password'), 'wrong-password');
  document.querySelector('.login-form').requestSubmit();
  document.querySelector('.login-form').requestSubmit();
})()`);
await wait(50);
await assertSelector('.login-loading-text', 'login text animation');
await assertSelector('.login-btn-submit.is-loading', 'login button loading animation');
await assertSelector('.login-input-wrap.has-value', 'login field typing animation');
await wait(1800);
await send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
await waitForSelector('.login-card .alert--danger', 'invalid login feedback');
if (loginRequestCount - requestsBeforeInvalidLogin !== 1) throw new Error('Repeated submit created multiple login requests.');
process.stdout.write('PASS repeated login submit is deduplicated\n');

await evaluate(`(() => {
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setValue(document.querySelector('#username'), 'admin');
  setValue(document.querySelector('#password'), 'admin');
  document.querySelector('input[name="remember-me"]').click();
  document.querySelector('.login-form').requestSubmit();
})()`);
await waitForSelector('.login-success', 'welcome-back success state', 10000);
await wait(100);
const earlyWelcomeText = await evaluate(`document.querySelector('.login-success__title').textContent`);
await wait(250);
const laterWelcomeText = await evaluate(`document.querySelector('.login-success__title').textContent`);
if (!'مرحبًا بعودتك، Apple Care Admin'.startsWith(laterWelcomeText) || laterWelcomeText.length < earlyWelcomeText.length) {
  throw new Error('Welcome-back typewriter text did not progress.');
}
process.stdout.write('PASS welcome-back typewriter animation\n');
let fullWelcomeObserved = false;
for (let attempt = 0; attempt < 30; attempt += 1) {
  if (await evaluate(`document.querySelector('.login-success__title')?.textContent.includes('مرحبًا بعودتك، Apple Care Admin') || false`)) {
    fullWelcomeObserved = true;
    break;
  }
  await wait(40);
}
if (!fullWelcomeObserved) throw new Error('The full personalized welcome message was not displayed.');
process.stdout.write('PASS full personalized welcome message\n');
await wait(650);
await assertSelector('.dashboard-page', 'successful login and dashboard');
if (!await evaluate(`Boolean(localStorage.getItem('apple_care_session')) && localStorage.getItem('apple_care_session') !== 'true' && sessionStorage.getItem('apple_care_session') === null`)) {
  throw new Error('Remember-me state was not persisted in localStorage.');
}
process.stdout.write('PASS remember-me localStorage\n');
await evaluate('location.reload()');
await wait(1500);
await waitForSelector('.dashboard-page', 'session survives refresh', 10000);

const testProduct = await evaluate(`(async () => {
  const token = localStorage.getItem('apple_care_session') || sessionStorage.getItem('apple_care_session');
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const categories = await fetch('/api/categories', { headers }).then((response) => response.json());
  return fetch('/api/products', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      code: 'SMOKE-UI-' + Date.now(),
      name: 'AUTOMATED UI TEST PRODUCT',
      category: categories[0].id,
      sellPrice: 35,
      qty: 9,
      minQty: 3,
    }),
  }).then((response) => response.json());
})()`);
if (!testProduct) throw new Error('Temporary pre-deployment product was not found.');

await go('#/products', '.products-page .products-grid', 'products page', 1100);
await evaluate(`(() => {
  const input = document.querySelector('.toolbar__search .form-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, ${JSON.stringify(testProduct.code)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await wait(1400);
await waitForSelector('.products-grid .product-card', 'product search');
await evaluate(`(() => {
  const select = document.querySelector('.products-page .toolbar .form-select');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, ${JSON.stringify(testProduct.category)});
  select.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await wait(1000);
await waitForSelector('.products-grid .product-card', 'category filter');
await evaluate(`document.querySelector('.product-card')?.click()`);
await wait(900);
await assertSelector('.drawer-overlay', 'product details drawer');
await evaluate(`document.querySelector('.drawer__close')?.click()`);
await wait(350);

await go('#/inventory', '.products-page .combined-tab.active', 'inventory page', 1100);
await evaluate(`(() => {
  const button = document.querySelector('.toggle-btn');
  if (button && !button.classList.contains('active')) button.click();
})()`);
await wait(900);
await assertSelector('.toggle-btn.active', 'low-stock filter');
await go('#/products/new', '.product-form-page form', 'new product form', 500);
await evaluate(`document.querySelector('.product-form-page form').requestSubmit()`);
await wait(100);
await assertSelector('.product-form-page .form-error:not(.hidden)', 'product form validation');
await go(`#/products/${testProduct.id}/edit`, '.product-form-page form', 'edit product form', 900);
await go('#/operations', '.operations-page', 'operations page', 900);
await evaluate(`document.querySelector('.operations-page .page-header .btn--primary')?.click()`);
await wait(900);
await waitForSelector('.operations-page .modal', 'new operation modal');
await evaluate(`document.querySelector('.operations-page .modal .btn--glass')?.click()`);

await go('#/credit', '.credit-page', 'credit page', 900);
await assertSelector('.credit-summary-grid', 'credit receivable and payable summary');
if (await evaluate(`document.querySelectorAll('.credit-action').length`) !== 2) throw new Error('Credit page must expose one sale choice and one purchase choice.');
process.stdout.write('PASS credit sale and purchase choices\n');
await evaluate(`document.querySelector('.credit-action')?.click()`);
await waitForSelector('.credit-create-panel form', 'credit sale form');
await evaluate(`document.querySelector('.credit-create-panel form').requestSubmit()`);
await wait(100);
await assertSelector('.credit-create-panel .form-error:not(.hidden)', 'credit form validation');
await evaluate(`document.querySelector('.credit-create-panel .card-header .btn--glass')?.click()`);

await go('#/reports', '.reports-page', 'reports page', 1100);
await evaluate(`document.querySelectorAll('.period-tab')[1]?.click()`);
await wait(1200);
await assertSelector('.period-tab.active', 'report period tabs');
await go('#/suppliers', '.suppliers-page', 'suppliers page', 1100);
await assertSelector('.suppliers-page .suppliers-form-grid', 'supplier and payment forms');
const seededSupplierCount = await evaluate(`document.querySelectorAll('.suppliers-page tbody tr').length`);
if (seededSupplierCount < 3) throw new Error('Default suppliers are missing from the suppliers page.');
process.stdout.write('PASS default suppliers displayed\n');
await go('#/whatsapp', '.whatsapp-page .qr-card', 'whatsapp page', 2200);
await assertSelector('.wa-menu-manager__layout', 'WhatsApp menu manager');
await assertSelector('.wa-menu-preview__bubble', 'WhatsApp menu preview');
const originalMenuTitle = await evaluate(`document.querySelector('.wa-menu-meta-grid .form-input').value`);
await evaluate(`(() => {
  const input = document.querySelector('.wa-menu-meta-grid .form-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'Smoke Test Menu');
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await wait(100);
if (!await evaluate(`document.querySelector('.wa-menu-preview__bubble h3').textContent.includes('Smoke Test Menu')`)) {
  throw new Error('WhatsApp menu preview did not update with the form.');
}
process.stdout.write('PASS WhatsApp menu live preview\n');
await evaluate(`document.querySelector('.wa-menu-savebar .btn--glass')?.click()`);
await wait(100);
if (await evaluate(`document.querySelector('.wa-menu-meta-grid .form-input').value`) !== originalMenuTitle) {
  throw new Error('Cancel menu changes did not restore the saved values.');
}
process.stdout.write('PASS cancel WhatsApp menu changes\n');
await evaluate(`(async () => {
  const token = localStorage.getItem('apple_care_session') || sessionStorage.getItem('apple_care_session');
  const menu = await fetch('/api/whatsapp/menu', { headers: { Authorization: 'Bearer ' + token } }).then((response) => response.json());
  sessionStorage.setItem('smoke_original_whatsapp_menu', JSON.stringify(menu));
})()`);
await evaluate(`(() => {
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const title = document.querySelector('.wa-menu-meta-grid .form-input');
  const firstItem = document.querySelector('.wa-menu-item');
  const inputs = firstItem.querySelectorAll('input.form-input');
  setValue(title, 'Smoke Persisted Menu');
  setValue(inputs[0], '🧭');
  setValue(inputs[1], 'بحث تجريبي');
})()`);
await wait(100);
if (!await evaluate(`document.querySelector('.wa-menu-preview__item b').textContent === 'بحث تجريبي'`)) throw new Error('Menu label/emoji editing did not update the preview.');
process.stdout.write('PASS edit WhatsApp menu label and emoji\n');
await evaluate(`document.querySelector('.wa-menu-item .wa-menu-item__toggle input').click()`);
await wait(100);
if (await evaluate(`Array.from(document.querySelectorAll('.wa-menu-preview__item b')).some((item) => item.textContent === 'بحث تجريبي')`)) throw new Error('Hidden menu item remained in the preview.');
process.stdout.write('PASS hide WhatsApp menu item\n');
await evaluate(`document.querySelector('.wa-menu-item .wa-menu-item__toggle input').click()`);
await wait(100);
if (!await evaluate(`Array.from(document.querySelectorAll('.wa-menu-preview__item b')).some((item) => item.textContent === 'بحث تجريبي')`)) throw new Error('Re-enabled menu item did not return to the preview.');
process.stdout.write('PASS show WhatsApp menu item\n');
await evaluate(`document.querySelectorAll('.wa-menu-item')[0].querySelectorAll('.wa-menu-item__actions button')[1].click()`);
await wait(100);
if (await evaluate(`document.querySelector('.wa-menu-preview__item b').textContent`) === 'بحث تجريبي') throw new Error('Menu order did not change in the preview.');
process.stdout.write('PASS reorder WhatsApp menu items\n');
await evaluate(`document.querySelector('.wa-menu-savebar .btn--primary').click()`);
await wait(900);
await evaluate('location.reload()');
await wait(1800);
await assertSelector('.wa-menu-manager__layout', 'WhatsApp menu after refresh');
if (await evaluate(`document.querySelector('.wa-menu-meta-grid .form-input').value`) !== 'Smoke Persisted Menu') throw new Error('Saved WhatsApp menu did not persist after refresh.');
process.stdout.write('PASS save and refresh WhatsApp menu settings\n');
await evaluate(`(async () => {
  const token = localStorage.getItem('apple_care_session') || sessionStorage.getItem('apple_care_session');
  const original = JSON.parse(sessionStorage.getItem('smoke_original_whatsapp_menu'));
  await fetch('/api/whatsapp/menu', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(original),
  });
  sessionStorage.removeItem('smoke_original_whatsapp_menu');
})()`);
await go('#/settings', '.settings-page .settings-form', 'settings page', 1100);
await go('#/dashboard', '.dashboard-page', 'dashboard return', 1100);

await evaluate('history.back()');
await waitForSelector('.settings-page .settings-form', 'browser back navigation', 8000);
await evaluate('history.forward()');
await waitForSelector('.dashboard-page', 'browser forward navigation', 8000);

await evaluate(`(async () => {
  const token = localStorage.getItem('apple_care_session') || sessionStorage.getItem('apple_care_session');
  const response = await fetch('/api/products/${testProduct.id}', {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!response.ok) throw new Error('Could not delete the temporary UI test product.');
})()`);

await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
await wait(200);
await assertSelector('.cmd-overlay', 'command palette');
await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await wait(150);

await evaluate(`document.querySelector('.topbar__avatar')?.click()`);
await wait(100);
await assertSelector('#modal-container:not(.hidden) .modal', 'user account modal');
await evaluate(`document.querySelector('#modal-container .btn--glass')?.click()`);

await evaluate(`document.querySelector('.topbar__actions .topbar__icon-btn:last-child')?.click()`);
await wait(100);
await assertSelector('#modal-container:not(.hidden) .modal', 'logout confirmation');
await evaluate(`document.querySelector('#modal-container .btn--danger')?.click()`);
await wait(600);
await assertSelector('.login-page', 'logout returns to login');

if (runtimeErrors.length) {
  throw new Error(`Browser runtime errors:\n${runtimeErrors.join('\n')}`);
}
process.stdout.write('PASS no browser runtime errors\n');
if (consoleWarnings.length) {
  throw new Error(`Browser console warnings:\n${consoleWarnings.join('\n')}`);
}
process.stdout.write('PASS no browser console warnings\n');
if (localNetworkFailures.length) {
  throw new Error(`Local network failures:\n${localNetworkFailures.join('\n')}`);
}
process.stdout.write('PASS no local failed requests or asset loading errors\n');
socket.close();
