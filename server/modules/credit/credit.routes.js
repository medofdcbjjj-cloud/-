import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import {
  getCreditSummary,
  getCreditTransaction,
  listCreditPayments,
  listCreditTransactions,
} from './credit.repository.js';
import { addCreditPayment, addCreditTransaction } from './credit.service.js';

export const creditRouter = Router();

creditRouter.get('/', (request, response) => {
  const status = typeof request.query.status === 'string' ? request.query.status : '';
  const type = typeof request.query.type === 'string' ? request.query.type : '';
  if (status && !['unpaid', 'partially_paid', 'paid'].includes(status)) throw new HttpError(422, 'Invalid credit status');
  if (type && !['sale', 'purchase'].includes(type)) throw new HttpError(422, 'Invalid credit transaction type');
  const limit = Math.min(1000, Math.max(1, Number(request.query.limit) || 500));
  response.json(listCreditTransactions({ status, type, search: request.query.search || '', limit }));
});

creditRouter.get('/summary', (_request, response) => response.json(getCreditSummary()));

creditRouter.post('/', (request, response) => {
  const result = addCreditTransaction(request.body, request.auth.user.id, 'dashboard');
  response.status(result.duplicate ? 200 : 201).json(result);
});

creditRouter.get('/:id', (request, response) => {
  const transaction = getCreditTransaction(request.params.id);
  if (!transaction) throw new HttpError(404, 'Credit transaction not found');
  response.json({ ...transaction, payments: listCreditPayments(transaction.id) });
});

creditRouter.get('/:id/payments', (request, response) => {
  if (!getCreditTransaction(request.params.id)) throw new HttpError(404, 'Credit transaction not found');
  response.json(listCreditPayments(request.params.id));
});

creditRouter.post('/:id/payments', (request, response) => {
  const result = addCreditPayment(request.params.id, request.body, request.auth.user.id, 'dashboard');
  response.status(result.duplicate ? 200 : 201).json(result);
});
