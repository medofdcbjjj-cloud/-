import qrcode from 'qrcode';
import bwipjs from 'bwip-js';
import sharp from 'sharp';
import { decodeBarcodeImage } from '../server/modules/whatsapp/barcode-reader.js';
import { findValidEan13, isValidEan13, matchKnownProductCode } from '../server/modules/whatsapp/barcode-ocr.js';

const expected = 'REDMI-13C';
const qrImage = await qrcode.toBuffer(expected, { width: 500, margin: 4 });
const qrActual = await decodeBarcodeImage(qrImage);
if (qrActual !== expected) throw new Error(`Expected ${expected}, received ${qrActual}`);
process.stdout.write('PASS QR barcode image decoding\n');

const linearImage = await bwipjs.toBuffer({ bcid: 'code128', text: expected, scale: 4, height: 18, includetext: true });
const linearActual = await decodeBarcodeImage(linearImage);
if (linearActual !== expected) throw new Error(`Expected ${expected}, received ${linearActual}`);
process.stdout.write('PASS Code 128 product barcode image decoding\n');

const photographedBarcode = await sharp({
  create: { width: 1080, height: 1920, channels: 3, background: '#e8e4df' },
})
  .composite([{ input: await sharp(linearImage).flatten({ background: '#ffffff' }).resize({ width: 560 }).jpeg({ quality: 72 }).toBuffer(), left: 260, top: 690 }])
  .jpeg({ quality: 58, chromaSubsampling: '4:2:0' })
  .toBuffer();
const photographedActual = await decodeBarcodeImage(photographedBarcode);
if (photographedActual !== expected) throw new Error(`Expected photographed ${expected}, received ${photographedActual}`);
process.stdout.write('PASS compressed phone-style barcode photo decoding\n');

const ean13 = '6970280943950';
if (!isValidEan13(ean13) || isValidEan13('6970280943951')) throw new Error('EAN-13 checksum validation failed');
if (findValidEan13('69702807943950') !== ean13) throw new Error('OCR guard-bar correction failed');
process.stdout.write('PASS EAN-13 OCR checksum and extra guard-bar validation\n');

if (matchKnownProductCode('A2692P21', ['A2692P21']) !== 'A2692P21') throw new Error('Known alphanumeric code matching failed');
if (matchKnownProductCode('XXA2692P21YY', ['A2692P21']) !== 'A2692P21') throw new Error('Noisy alphanumeric code matching failed');
if (matchKnownProductCode('UNKNOWN', ['A2692P21']) !== null) throw new Error('Unknown OCR code must not be accepted');
process.stdout.write('PASS known alphanumeric product-code OCR matching\n');
