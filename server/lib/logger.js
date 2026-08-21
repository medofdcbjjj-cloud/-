import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const logPath = resolve('server/data/logs/app.log');
const rotatedPath = `${logPath}.1`;
const MAX_SIZE = 1024 * 1024;
mkdirSync(dirname(logPath), { recursive: true });

function rotateIfNeeded() {
  if (!existsSync(logPath) || statSync(logPath).size < MAX_SIZE) return;
  if (existsSync(rotatedPath)) unlinkSync(rotatedPath);
  renameSync(logPath, rotatedPath);
}

function write(level, message, error) {
  const detail = error instanceof Error ? ` | ${error.name}: ${error.message}` : '';
  const line = `${new Date().toISOString()} [${level}] ${message}${detail}`;
  try {
    rotateIfNeeded();
    appendFileSync(logPath, `${line}\n`, 'utf8');
  } catch {
    // Logging must never interrupt the application.
  }
  const output = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log;
  output(line);
}

export const logger = {
  info: (message) => write('INFO', message),
  warn: (message) => write('WARN', message),
  error: (message, error) => write('ERROR', message, error),
};
