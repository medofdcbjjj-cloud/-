import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';

export function notFoundHandler(request, _response, next) {
  next(new HttpError(404, `Route not found: ${request.method} ${request.originalUrl}`));
}

export function errorHandler(error, _request, response, _next) {
  if (error instanceof HttpError) {
    return response.status(error.status).json({
      error: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }

  if (error?.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'Invalid JSON body' });
  }

  logger.error('Unexpected HTTP request error', error);
  return response.status(500).json({ error: 'Internal server error' });
}
