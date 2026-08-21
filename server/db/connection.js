import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { runMigrations } from './migrate.js';

mkdirSync(dirname(config.databasePath), { recursive: true });

export const database = new DatabaseSync(config.databasePath);
database.exec('PRAGMA foreign_keys = ON;');
database.exec('PRAGMA journal_mode = WAL;');
runMigrations(database);

export function checkDatabaseConnection() {
  return database.prepare('SELECT 1 AS connected').get().connected === 1;
}

export function closeDatabase() {
  database.close();
}
