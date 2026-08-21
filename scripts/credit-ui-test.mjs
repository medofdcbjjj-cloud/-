const endpoint = 'http://127.0.0.1:9222';
const appOrigin = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000';
const wait = (milliseconds) => new Promise((accept) => setTimeout(accept, milliseconds));

let target;
for (let attempt = 0; attempt < 30; attempt += 1) {
  try {
    const targets = await fetch(`${endpoint}/json/list`).then((response) => response.json());
    target = targets.find((item) => item.type === 'page');
    if (target) break;
  } catch {}
  await wait(200);
}
if (!target) throw new Error('Chrome DevTools endpoint did not become ready.');

const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
const runtimeErrors = [];
let nextId = 1;
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const accept = pending.get(message.id);
    pending.delete(message.id);
    accept(message);
  } else if (message.method === 'Runtime.exceptionThrown') {
    runtimeErrors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
  } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    runtimeErrors.push(message.params.args.map((argument) => argument.value || argument.description || '').join(' '));
  }
});
await new Promise((accept, reject) => {
  socket.addEventListener('open', accept, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
const send = (method, params = {}) => new Promise((accept) => {
  const id = nextId++;
  pending.set(id, accept);
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const message = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (message.error) throw new Error(message.error.message);
  if (message.result.exceptionDetails) throw new Error(message.result.exceptionDetails.exception?.description || message.result.exceptionDetails.text);
  return message.result.result.value;
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
};
const waitFor = async (selector) => {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
    await wait(100);
  }
  throw new Error(`Missing selector ${selector}`);
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: `${appOrigin}/#/login` });
await waitFor('.login-page');
const login = await evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) }).then(async response => ({ ok: response.ok, body: await response.json() }))`);
assert(login.ok && login.body.token, 'credit UI test authenticates');
await evaluate(`localStorage.setItem('apple_care_session', ${JSON.stringify(login.body.token)}); location.href = '/?credit-ui=' + Date.now() + '#/credit'`);
await waitFor('.credit-page');
await waitFor('.credit-summary-grid');
assert(await evaluate(`document.querySelectorAll('.credit-summary-card').length === 2`), 'credit page displays separate receivable and payable summaries');
assert(await evaluate(`document.querySelectorAll('.credit-action').length === 2`), 'credit page displays sale and purchase choices under one section');
await evaluate(`document.querySelectorAll('.credit-action')[0].click()`);
await waitFor('.credit-create-panel form');
assert(await evaluate(`Boolean(document.querySelector('#credit-search') && document.querySelector('#credit-product') && document.querySelector('#credit-quantity') && document.querySelector('#credit-price'))`), 'credit sale form contains product, quantity and manual price fields');
await evaluate(`document.querySelector('.credit-create-panel form').requestSubmit()`);
await waitFor('.credit-create-panel .form-error:not(.hidden)');
assert(true, 'credit sale form validates before review');
await evaluate(`document.querySelector('.credit-create-panel .card-header .btn--glass').click()`);
await waitFor('.credit-action');
await evaluate(`document.querySelectorAll('.credit-action')[1].click()`);
await waitFor('#credit-party');
assert(await evaluate(`document.querySelectorAll('#credit-party option').length === 3`), 'credit purchase form asks for customer or supplier');
await waitFor('.credit-page table, .credit-page .alert--danger');
if (!await evaluate(`Boolean(document.querySelector('.credit-page table'))`)) {
  const diagnostics = await evaluate(`Promise.all(['/api/credit', '/api/credit/summary', '/api/products'].map(async url => { const response = await fetch(url, { headers: { Authorization: 'Bearer ' + localStorage.getItem('apple_care_session') } }); return { url, status: response.status, text: (await response.text()).slice(0, 200) }; }))`);
  throw new Error(`Credit page data failed to load: ${JSON.stringify(diagnostics)}`);
}
assert(true, 'credit operations table is rendered');
await wait(200);
assert(runtimeErrors.length === 0, `credit UI has no browser runtime errors${runtimeErrors.length ? `: ${runtimeErrors.join(' | ')}` : ''}`);
socket.close();
