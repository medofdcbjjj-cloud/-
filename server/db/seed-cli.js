import { closeDatabase, database } from './connection.js';
import { seedDatabase } from './seed.js';

const result = seedDatabase(database);
console.log(result.applied ? `Applied data seed: ${result.name}` : `Data seed already applied: ${result.name}`);
closeDatabase();
