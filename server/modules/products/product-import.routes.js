import { Router, raw } from 'express';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import { database } from '../../db/connection.js';
import { listCategories } from '../categories/categories.repository.js';
import {
  buildClassifiedRows,
  buildImportReportBuffer,
  buildSummary,
  detectMapping,
  parseWorkbook,
} from './product-import.core.js';
import { writeAuditLog } from '../audit/audit.service.js';

export const productImportRouter = Router();

// ── In-memory staged uploads (no files written to disk) ─────────────────────
// Each analyse response creates a short-lived stage holding only the parsed rows
// and headers. It is cleared on commit/cancel or after a TTL. This keeps imported
// data temporary and avoids persisting untrusted uploads anywhere on disk.
const importStages = new Map();
const STAGE_TTL_MS = 30 * 60 * 1000;

function createStage(payload) {
  const token = randomUUID();
  importStages.set(token, { ...payload, createdAt: Date.now() });
  pruneStages();
  return token;
}

function getStage(token) {
  if (!token) throw new HttpError(422, 'Invalid import session token');
  const stage = importStages.get(token);
  if (!stage) throw new HttpError(404, 'Import session not found or expired; please re-upload the file');
  if (Date.now() - stage.createdAt > STAGE_TTL_MS) {
    importStages.delete(token);
    throw new HttpError(404, 'Import session expired; please re-upload the file');
  }
  return stage;
}

function deleteStage(token) {
  if (token) importStages.delete(token);
}

function pruneStages() {
  const now = Date.now();
  for (const [token, stage] of importStages) {
    if (now - stage.createdAt > STAGE_TTL_MS) importStages.delete(token);
  }
}

function listExistingCodes() {
  return database.prepare('SELECT code FROM products WHERE code IS NOT NULL AND TRIM(code) <> \'\' AND archived = 0 AND permanently_deleted = 0').all().map((row) => row.code);
}

function listArchivedCodes() {
  return database.prepare('SELECT code FROM products WHERE code IS NOT NULL AND TRIM(code) <> \'\' AND archived = 1 AND permanently_deleted = 0').all().map((row) => row.code);
}

// The analyse route accepts a raw file upload (no multipart parser is installed,
// so an `express.raw` parser scoped to this route reads the buffer directly).
productImportRouter.post(
  '/analyse',
  raw({ type: () => true, limit: '30mb' }),
  async (request, response) => {
    const buffer = request.body;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new HttpError(422, 'No file uploaded');
    }
    const filename = String(request.query.filename || request.get('x-filename') || 'import.xlsx');
    const parsed = await parseWorkbook(buffer, filename);
    const mapping = detectMapping(parsed.headers);
    const token = createStage({ filename, headers: parsed.headers, rows: parsed.rows });
    response.json({
      token,
      filename,
      headers: parsed.headers,
      rowCount: parsed.rows.length,
      suggestedMapping: mapping,
      categories: listCategories(),
    });
  },
);

productImportRouter.post('/preview', (request, response) => {
  const { token, mapping, defaultCategoryId } = request.body || {};
  const stage = getStage(token);
  const resolvedMapping = mapping && typeof mapping === 'object' ? mapping : detectMapping(stage.headers);
  const classified = buildClassifiedRows({
    rows: stage.rows,
    mapping: resolvedMapping,
    headers: stage.headers,
    categories: listCategories(),
    existingCodes: listExistingCodes(),
    archivedCodes: listArchivedCodes(),
    defaultCategoryId: defaultCategoryId || undefined,
  });
  const summary = buildSummary(classified);
  const previewRows = classified.slice(0, 500);
  response.json({
    summary,
    totalRows: classified.length,
    preview: previewRows.map((row) => ({
      excelRow: row.excelRow,
      status: row.status,
      errors: row.errors,
      fields: row.fields,
    })),
    mapping: resolvedMapping,
  });
});

productImportRouter.post('/commit', async (request, response) => {
  const { token, mapping, strategy, defaultCategoryId } = request.body || {};
  const stage = getStage(token);
  const resolvedMapping = mapping && typeof mapping === 'object' ? mapping : detectMapping(stage.headers);
  const classified = buildClassifiedRows({
    rows: stage.rows,
    mapping: resolvedMapping,
    headers: stage.headers,
    categories: listCategories(),
    existingCodes: listExistingCodes(),
    archivedCodes: listArchivedCodes(),
    defaultCategoryId: defaultCategoryId || undefined,
  });
  const summary = buildSummary(classified);

  const { importClassifiedRows } = await import('./product-import.core.js');
  const results = importClassifiedRows({ classified, strategy: { updateExisting: Boolean(strategy?.updateExisting) } });
  writeAuditLog({
    action: 'product_import',
    entity: 'product_import',
    entityId: token,
    source: 'dashboard',
    actorId: request.auth.user.id,
    metadata: { filename: stage.filename, inserted: results.inserted, updated: results.updated, skipped: results.skipped },
  });

  const errored = classified.filter((row) => row.status === 'invalid' || row.status === 'duplicate');
  let report = null;
  if (errored.length) {
    report = {
      filename: `apple-care-import-report-${new Date().toISOString().slice(0, 10)}.xlsx`,
      buffer: (await buildImportReportBuffer(errored)).toString('base64'),
    };
  }
  deleteStage(token);
  response.json({ summary, results, report });
});

productImportRouter.post('/cancel', (request, response) => {
  const { token } = request.body || {};
  deleteStage(token);
  response.json({ cancelled: true });
});
