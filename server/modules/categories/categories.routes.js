import { Router } from 'express';
import { listCategories } from './categories.repository.js';

export const categoriesRouter = Router();

categoriesRouter.get('/', (_request, response) => {
  response.json(listCategories());
});
