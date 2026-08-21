import { database } from '../../db/connection.js';

const selectCategories = database.prepare(`
  SELECT id, label, icon
  FROM categories
  ORDER BY label COLLATE NOCASE
`);

export function listCategories() {
  return selectCategories.all();
}
