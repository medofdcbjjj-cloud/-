import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations');

export function runMigrations(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const appliedMigrations = new Set(
    database.prepare('SELECT name FROM schema_migrations').all().map(({ name }) => name),
  );
  const migrationFiles = readdirSync(migrationsDirectory)
    .filter((fileName) => fileName.endsWith('.sql'))
    .sort();
  const recordMigration = database.prepare('INSERT INTO schema_migrations (name) VALUES (?)');

  for (const fileName of migrationFiles) {
    if (appliedMigrations.has(fileName)) continue;

    const sql = readFileSync(resolve(migrationsDirectory, fileName), 'utf8');
    database.exec('BEGIN IMMEDIATE;');
    try {
      database.exec(sql);
      recordMigration.run(fileName);
      database.exec('COMMIT;');
    } catch (error) {
      database.exec('ROLLBACK;');
      throw new Error(`Failed to apply database migration ${fileName}`, { cause: error });
    }
  }
}
