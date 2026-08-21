import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import { getOperationById, listOperations } from './operations.repository.js';
import { addOperation } from './operations.service.js';

export const operationsRouter = Router();

operationsRouter.get('/', (request, response) => {
  const requestedLimit = Number.parseInt(request.query.limit, 10);
  const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 500) : 100;
  const type = typeof request.query.type === 'string' && ['sale', 'return'].includes(request.query.type)
    ? request.query.type
    : '';
  const search = typeof request.query.search === 'string' ? request.query.search : '';
  response.json(listOperations({ limit, type, search }));
});

operationsRouter.get('/:id', (request, response) => {
  const operation = getOperationById(request.params.id);
  if (!operation) throw new HttpError(404, 'Operation not found');
  response.json(operation);
});

operationsRouter.post('/', (request, response) => {
  response.status(201).json(addOperation(request.body, request.auth.user.id));
});
