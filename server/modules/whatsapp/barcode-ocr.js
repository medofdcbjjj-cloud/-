import sharp from 'sharp';
import { createWorker, OEM, PSM } from 'tesseract.js';
import englishData from '@tesseract.js-data/eng';

let workerPromise;
let recognitionQueue = Promise.resolve();

function isValidEan13(value) {
  if (!/^\d{13}$/.test(value)) return false;
  const digits = [...value].map(Number);
  const weightedSum = digits
    .slice(0, 12)
    .reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 1 : 3), 0);
  return (10 - (weightedSum % 10)) % 10 === digits[12];
}

function findValidEan13(text) {
  const digits = String(text || '').replace(/\D/g, '');
  if (digits.length === 13) return isValidEan13(digits) ? digits : null;

  // Phone compression often makes a guard bar look like one extra "1". Remove
  // up to three OCR-only digits, but accept the repair only when the checksum
  // leaves exactly one possible EAN-13 value.
  if (digits.length === 14) {
    const matches = new Set();
    const visit = (start, candidate) => {
      if (candidate.length === 13) {
        if (isValidEan13(candidate)) matches.add(candidate);
        return;
      }
      const required = 13 - candidate.length;
      for (let index = start; index <= digits.length - required; index += 1) {
        visit(index + 1, candidate + digits[index]);
      }
    };
    visit(0, '');
    if (matches.size === 1) return [...matches][0];
  }
  return null;
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker('eng', OEM.LSTM_ONLY, {
      langPath: englishData.langPath,
      gzip: englishData.gzip,
      cacheMethod: 'none',
    }).then(async (worker) => {
      return worker;
    }).catch((error) => {
      workerPromise = undefined;
      throw error;
    });
  }
  return workerPromise;
}

async function createDigitBands(image) {
  const oriented = sharp(image).rotate().flatten({ background: '#ffffff' });
  const metadata = await oriented.metadata();
  const width = metadata.width || 1;
  const height = metadata.height || 1;
  const left = Math.round(width * 0.073);
  const bandWidth = Math.max(1, Math.min(width - left, Math.round(width * 0.885)));
  const bands = [];

  for (const [topRatio, heightRatio] of [[0.61, 0.1], [0.59, 0.1], [0.63, 0.08]]) {
    const top = Math.min(height - 1, Math.round(height * topRatio));
    const bandHeight = Math.max(1, Math.min(height - top, Math.round(height * heightRatio)));
    bands.push(await oriented
      .clone()
      .extract({ left, top, width: bandWidth, height: bandHeight })
      .resize({ width: 1700, fit: 'inside' })
      .greyscale()
      .normalize()
      .sharpen({ sigma: 1 })
      .png()
      .toBuffer());
  }

  return bands;
}

async function recognizePrintedDigits(image) {
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_char_whitelist: '0123456789',
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
  });
  const bands = await createDigitBands(image);
  for (const band of bands) {
    const result = await worker.recognize(band);
    const ean13 = findValidEan13(result?.data?.text);
    if (ean13) return ean13;
  }
  return null;
}

function normalizeProductCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function matchKnownProductCode(text, allowedCodes) {
  const recognized = normalizeProductCode(text);
  if (!recognized) return null;
  const candidates = [...new Map(
    allowedCodes
      .map((code) => [normalizeProductCode(code), String(code).trim()])
      .filter(([normalized]) => normalized.length >= 4),
  ).entries()];
  const exact = candidates.find(([normalized]) => normalized === recognized);
  if (exact) return exact[1];
  const contained = candidates.filter(([normalized]) => recognized.includes(normalized));
  return contained.length === 1 ? contained[0][1] : null;
}

async function createProductCodeBands(image) {
  const oriented = sharp(image).rotate().flatten({ background: '#ffffff' });
  const metadata = await oriented.metadata();
  const width = metadata.width || 1;
  const height = metadata.height || 1;
  const regions = [];
  for (const [topRatio, heightRatio] of [[0.62, 0.14], [0.7, 0.14], [0.74, 0.08], [0.55, 0.14], [0.45, 0.14]]) {
    const top = Math.min(height - 1, Math.round(height * topRatio));
    regions.push({ left: 0, top, width, height: Math.max(1, Math.min(height - top, Math.round(height * heightRatio))) });
  }
  return Promise.all(regions.map((region) => oriented
    .clone()
    .extract(region)
    .resize({ width: 1600, fit: 'inside', withoutEnlargement: false })
    .greyscale()
    .normalize()
    .sharpen({ sigma: 1 })
    .png()
    .toBuffer()));
}

async function recognizePrintedProductCode(image, allowedCodes) {
  if (!Array.isArray(allowedCodes) || !allowedCodes.length) return null;
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
  });
  const bands = await createProductCodeBands(image);
  for (const band of bands) {
    const result = await worker.recognize(band);
    const code = matchKnownProductCode(result?.data?.text, allowedCodes);
    if (code) return code;
  }
  return null;
}

export function decodePrintedEan13(image) {
  const task = recognitionQueue.then(() => recognizePrintedDigits(image));
  recognitionQueue = task.catch(() => undefined);
  return task;
}

export function decodePrintedProductCode(image, allowedCodes) {
  const task = recognitionQueue.then(() => recognizePrintedProductCode(image, allowedCodes));
  recognitionQueue = task.catch(() => undefined);
  return task;
}

export { findValidEan13, isValidEan13, matchKnownProductCode };
