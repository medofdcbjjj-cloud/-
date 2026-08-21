import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(projectRoot, 'public', 'img', 'logo.png');
const outputPath = path.join(projectRoot, 'public', 'img', 'apple-care.ico');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const images = await Promise.all(sizes.map((size) => sharp(sourcePath)
  .resize(size, size, {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toBuffer()));

const headerSize = 6;
const directoryEntrySize = 16;
let imageOffset = headerSize + directoryEntrySize * images.length;
const header = Buffer.alloc(headerSize);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

const directory = Buffer.alloc(directoryEntrySize * images.length);
images.forEach((image, index) => {
  const offset = index * directoryEntrySize;
  const size = sizes[index];
  directory.writeUInt8(size === 256 ? 0 : size, offset);
  directory.writeUInt8(size === 256 ? 0 : size, offset + 1);
  directory.writeUInt8(0, offset + 2);
  directory.writeUInt8(0, offset + 3);
  directory.writeUInt16LE(1, offset + 4);
  directory.writeUInt16LE(32, offset + 6);
  directory.writeUInt32LE(image.length, offset + 8);
  directory.writeUInt32LE(imageOffset, offset + 12);
  imageOffset += image.length;
});

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, Buffer.concat([header, directory, ...images]));
console.log(`Created ${outputPath} with ${sizes.length} sizes: ${sizes.join(', ')}`);
