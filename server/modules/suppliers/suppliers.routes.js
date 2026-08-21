import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import { listSupplierPayments, listSuppliers } from './suppliers.repository.js';
import { addSupplier, addSupplierPayment, updateSupplier } from './suppliers.service.js';

export const suppliersRouter = Router();

suppliersRouter.get('/', (request, response) => {
  response.json(listSuppliers({ enabledOnly: request.query.enabled === 'true' }));
});

suppliersRouter.post('/', (request, response) => {
  response.status(201).json(addSupplier(request.body));
});

suppliersRouter.put('/:id', (request, response) => {
  response.json(updateSupplier(request.params.id, request.body));
});

suppliersRouter.get('/payments/list', (request, response) => {
  const limit = Math.min(1000, Math.max(1, Number(request.query.limit) || 200));
  const period = typeof request.query.period === 'string' ? request.query.period : 'all';
  if (!['today', 'week', 'month', 'all'].includes(period)) throw new HttpError(422, 'Invalid period');
  response.json(listSupplierPayments({ supplierId: request.query.supplierId || '', period, limit }));
});

suppliersRouter.post('/:id/payments', (request, response) => {
  response.status(201).json(addSupplierPayment(request.params.id, request.body, request.auth.user.id, 'dashboard'));
});
