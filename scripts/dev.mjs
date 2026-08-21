import { spawn } from 'node:child_process';

const processes = [
  spawn(process.execPath, ['--env-file-if-exists=.env', '--watch', 'server/index.js'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
];

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  processes.forEach((child) => child.kill('SIGTERM'));
  setTimeout(() => process.exit(exitCode), 100).unref();
}

processes.forEach((child) => {
  child.once('error', (error) => {
    console.error(error);
    shutdown(1);
  });
  child.once('exit', (code, signal) => {
    if (!shuttingDown && code !== 0 && signal !== 'SIGTERM') shutdown(code || 1);
  });
});

process.once('SIGINT', () => shutdown(0));
process.once('SIGTERM', () => shutdown(0));
