import { readFile } from 'node:fs/promises';
import path from 'node:path';

const sessionDirectory = process.argv[2];
if (!sessionDirectory || !path.isAbsolute(sessionDirectory)) {
  console.error('An absolute Chromium session directory is required.');
  process.exit(2);
}

const activePortPath = path.join(sessionDirectory, 'DevToolsActivePort');
let lines;
try {
  lines = (await readFile(activePortPath, 'utf8')).trim().split(/\r?\n/);
} catch {
  console.log('Chromium DevTools endpoint was not available; process cleanup will use the verified path fallback.');
  process.exit(0);
}

const port = Number(lines[0]);
const websocketPath = lines[1];
if (!Number.isInteger(port) || !websocketPath) {
  console.log('Chromium DevTools endpoint was invalid; process cleanup will use the verified path fallback.');
  process.exit(0);
}

await new Promise((resolve) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${websocketPath}`);
  const timeout = setTimeout(() => {
    socket.close();
    resolve();
  }, 4000);

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  });
  socket.addEventListener('close', () => {
    clearTimeout(timeout);
    resolve();
  });
  socket.addEventListener('error', () => {
    clearTimeout(timeout);
    resolve();
  });
});

console.log('Requested a clean close for the project Chromium session.');
