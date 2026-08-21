import { Router } from 'express';
import { listAuditLogs } from './audit.service.js';

export const auditRouter = Router();

auditRouter.get('/', (request, response) => {
  response.json(listAuditLogs({
    limit: request.query.limit,
    action: typeof request.query.action === 'string' ? request.query.action : '',
    entity: typeof request.query.entity === 'string' ? request.query.entity : '',
  }));
});
