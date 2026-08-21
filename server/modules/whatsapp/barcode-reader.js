import sharp from 'sharp';
import {
  BinaryBitmap,
  BarcodeFormat,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatOneDReader,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const BARCODE_DECODE_TIMEOUT_MS = 25_000;
const MAX_IMAGE_PIXELS = 20_000_000;

function decodePixels(data, width, height, includeQr = true) {
  const source = new RGBLuminanceSource(new Uint8ClampedArray(data), width, height);
  const hints = new Map();
  hints.set(DecodeHintType.TRY_HARDER, true);
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.ITF,
    BarcodeFormat.CODABAR,
  ]);
  const sources = [source, source.invert()];
  for (const currentSource of sources) {
    for (const Binarizer of [HybridBinarizer, GlobalHistogramBinarizer]) {
      const bitmap = new BinaryBitmap(new Binarizer(currentSource));
      const readers = includeQr ? [new MultiFormatOneDReader(hints), new QRCodeReader()] : [new MultiFormatOneDReader(hints)];
      for (const reader of readers) {
        try {
          return reader.decode(bitmap, hints).getText().trim();
        } catch {
          // Try the next reader, inversion and binarization strategy.
        }
      }
    }
  }
  throw new Error('BARCODE_NOT_FOUND');
}

async function _decodeBarcodeImageCore(input, { allowedCodes = [] } = {}) {
  const image = Buffer.isBuffer(input) ? input : Buffer.from(String(input || ''), 'base64');
  if (!image.length) throw new Error('EMPTY_BARCODE_IMAGE');
  if (image.length > MAX_IMAGE_BYTES) throw new Error('BARCODE_IMAGE_TOO_LARGE');

  try {
    const { data, info } = await sharp(image, { limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const immediate = decodePixels(data, info.width, info.height);
    if (immediate) return immediate;
  } catch {
    // Continue with stronger preprocessing for compressed phone photos.
  }

  const oriented = await sharp(image, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .flatten({ background: '#ffffff' })
    .greyscale()
    .png()
    .toBuffer();
  const metadata = await sharp(oriented).metadata();
  const width = metadata.width || 1;
  const height = metadata.height || 1;
  if (width >= 240 && height >= 240) {
    const focusRegion = {
      left: Math.round(width * 0.1),
      top: Math.round(height * 0.325),
      width: Math.max(1, Math.round(width * 0.86)),
      height: Math.max(1, Math.round(height * 0.41)),
    };
    for (const angle of [-2, 2]) {
      try {
        const corrected = await sharp(oriented)
          .extract(focusRegion)
          .rotate(angle, { background: '#ffffff' })
          .normalize()
          .sharpen({ sigma: 1.2 })
          .jpeg({ quality: 95 })
          .toBuffer();
        const { data, info } = await sharp(corrected)
          .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
          .greyscale()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const value = decodePixels(data, info.width, info.height, false);
        if (value) return value;
      } catch {
        // Continue with the next small perspective correction.
      }
    }
  }
  const regions = [{ left: 0, top: 0, width, height }];
  if (width >= 80 && height >= 80) {
    const centerWidth = Math.max(1, Math.round(width * 0.8));
    const centerHeight = Math.max(1, Math.round(height * 0.65));
    regions.push({ left: Math.floor((width - centerWidth) / 2), top: Math.floor((height - centerHeight) / 2), width: centerWidth, height: centerHeight });
    const bandHeight = Math.max(1, Math.round(height * 0.36));
    const availableTop = height - bandHeight;
    for (let index = 0; index < 5; index += 1) {
      regions.push({ left: 0, top: Math.round((availableTop * index) / 4), width, height: bandHeight });
    }
  }

  for (const [regionIndex, region] of regions.entries()) {
    const base = sharp(oriented)
      .extract(region)
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    const variants = regionIndex === 0
      ? [base.clone(), base.clone().normalize(), base.clone().normalize().sharpen(), base.clone().normalize().threshold(155)]
      : [base.clone().normalize(), base.clone().normalize().sharpen()];
    for (const variant of variants) {
      try {
        const { data, info } = await variant.raw().toBuffer({ resolveWithObject: true });
        const value = decodePixels(data, info.width, info.height, false);
        if (value) return value;
      } catch {
        // Try the next preprocessing variant or crop.
      }
    }
  }

  try {
    const { decodePrintedEan13, decodePrintedProductCode } = await import('./barcode-ocr.js');
    const printedValue = await decodePrintedEan13(image);
    if (printedValue) return printedValue;
    const printedProductCode = await decodePrintedProductCode(image, allowedCodes);
    if (printedProductCode) return printedProductCode;
  } catch {
    // Keep the original not-found result if OCR cannot recognize a safe known code.
  }
  throw new Error('BARCODE_NOT_FOUND');
}

export async function decodeBarcodeImage(input, options = {}) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('BARCODE_DECODE_TIMEOUT')), BARCODE_DECODE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([_decodeBarcodeImageCore(input, options), timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
  }
}
