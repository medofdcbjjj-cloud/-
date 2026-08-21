import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import { getProductById, listProducts } from './products.repository.js';
import { addProduct, deleteProduct, listArchivedProductsWithMeta, retrieveProduct, updateProduct } from './products.service.js';
import { buildProductsExcel, PRODUCT_EXPORT_MIME } from './product-export.service.js';

export const productsRouter = Router();

productsRouter.get('/', (request, response) => {
  const search = typeof request.query.search === 'string' ? request.query.search : '';
  const category = typeof request.query.category === 'string' ? request.query.category : '';
  const lowStockOnly = request.query.lowStockOnly === 'true';
  response.json(listProducts({ search, category, lowStockOnly }));
});

// GET /api/products/export — downloads the active products as a spreadsheet.
// Accepts the same filters as the website list so exports always match the UI.
productsRouter.get('/export', async (request, response) => {
  const search = typeof request.query.search === 'string' ? request.query.search : '';
  const category = typeof request.query.category === 'string' ? request.query.category : '';
  const lowStockOnly = request.query.lowStockOnly === 'true';
  const quantityBelowParam = request.query.quantityBelow;
  const quantityBelow = quantityBelowParam !== undefined && quantityBelowParam !== ''
    ? Number(quantityBelowParam)
    : null;
  const report = await buildProductsExcel({ search, category, lowStockOnly, quantityBelow });
  response.setHeader('Content-Type', PRODUCT_EXPORT_MIME);
  response.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
  response.setHeader('Content-Length', String(report.buffer.length));
  response.send(report.buffer);
});

productsRouter.get('/archived', (_request, response) => {
  response.json(listArchivedProductsWithMeta());
});

productsRouter.get('/:id', (request, response) => {
  const product = getProductById(request.params.id);
  if (!product) throw new HttpError(404, 'Product not found');
  response.json(product);
});

productsRouter.post('/', (request, response) => {
  response.status(201).json(addProduct(request.body, { actorId: request.auth.user.id, source: 'dashboard' }));
});

productsRouter.put('/:id', (request, response) => {
  response.json(updateProduct(request.params.id, request.body, { actorId: request.auth.user.id, source: 'dashboard' }));
});

productsRouter.post('/:id/restore', (request, response) => {
  response.json(retrieveProduct(request.params.id, { actorId: request.auth.user.id, source: 'dashboard' }));
});

productsRouter.delete('/:id', (request, response) => {
  response.json(deleteProduct(request.params.id, { actorId: request.auth.user.id, source: 'dashboard' }));
});
