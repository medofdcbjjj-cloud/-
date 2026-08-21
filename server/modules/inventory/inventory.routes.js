import { Router } from 'express';
import { listProducts } from '../products/products.repository.js';

export const inventoryRouter = Router();

inventoryRouter.get('/', (request, response) => {
  const search = typeof request.query.search === 'string' ? request.query.search : '';
  const category = typeof request.query.category === 'string' ? request.query.category : '';
  const lowStockOnly = request.query.lowStockOnly === 'true';
  const inventory = listProducts({ search, category, lowStockOnly }).map((product) => ({
    id: product.id,
    code: product.code,
    name: product.name,
    category: product.category,
    qty: product.qty,
    minQty: product.minQty,
    isLow: product.qty <= product.minQty,
  }));
  response.json(inventory);
});
