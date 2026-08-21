import { computeReconnectDelay, isNetworkUp } from '../server/modules/whatsapp/whatsapp.service.js';

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, condition) {
  if (condition) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; failures.push(name); console.log(`FAIL ${name}`); }
}

function okEqual(name, actual, expected) {
  ok(`${name} (expected ${expected}, got ${actual})`, actual === expected);
}

// Barely a backoff ladder: first retry must be near-instant (< 1s), then climb
// exponentially and cap at 60s (never unbounded).
const delays = [0, 1, 2, 3, 4, 5, 6, 7, 20, 100];
const got = delays.map(computeReconnectDelay);
const expected = [600, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 60000];
okEqual('ladder[0] fast first attempt', got[0], expected[0]);
ok('ladder[0] <= 1000ms', got[0] <= 1000);
okEqual('ladder[1]', got[1], expected[1]);
okEqual('ladder[2]', got[2], expected[2]);
okEqual('ladder[3]', got[3], expected[3]);
okEqual('ladder[4]', got[4], expected[4]);
okEqual('ladder[5]', got[5], expected[5]);
okEqual('ladder[6] cap', got[6], expected[6]);
okEqual('ladder huge attempt stays capped at 60s', computeReconnectDelay(20), 60000);
okEqual('ladder never grows past cap', Math.max(...got), 60000);
ok('ladder strictly (weakly) monotonic', got.every((value, index) => index === 0 || value >= got[index - 1]));

// isNetworkUp should resolve to a boolean quickly and never hang (guards hot-loop
// protection). Value depends on this machine's connectivity, so we only assert
// well-formedness + timeout behavior.
const started = Date.now();
const probe = await Promise.race([
  isNetworkUp(1200),
  new Promise((resolveProbe) => setTimeout(() => resolveProbe('TIMED_OUT'), 2500)),
]);
const probeMs = Date.now() - started;
ok('isNetworkUp returns a boolean (or does not itself time out)', typeof probe === 'boolean' || probe === 'TIMED_OUT');
ok(`isNetworkUp resolves promptly (${probeMs}ms)`, probeMs < 2500);
console.log(`isNetworkUp result: ${probe} (${probeMs}ms)`);

console.log(`\n${pass} PASS, ${fail} FAIL`);
if (fail > 0) {
  console.log('Failures:');
  failures.forEach((name) => console.log(`  - ${name}`));
  process.exit(1);
}