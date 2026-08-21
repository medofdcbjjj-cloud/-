import { database, closeDatabase } from './connection.js';

const applied = database.prepare('SELECT name, applied_at FROM schema_migrations ORDER BY name').all();
console.log(`Database is ready. Applied migrations: ${applied.length}`);
applied.forEach((migration) => console.log(`- ${migration.name}`));
closeDatabase();
