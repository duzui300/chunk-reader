/**
 * Generates the extension's PNG icons without external dependencies.
 * Run with: npm run icons
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(rootDir, 'public', 'icons');
const sizes = [16, 32, 48, 128];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function insideRoundedRect(x, y, width, height, radius) {
  if (x < 0 || y < 0 || x > width || y > height) return false;
  const centerX = Math.min(Math.max(x, radius), width - radius);
  const centerY = Math.min(Math.max(y, radius), height - radius);
  const dx = x - centerX;
  const dy = y - centerY;
  return dx * dx + dy * dy <= radius * radius;
}

const BACKGROUND = [111, 92, 241];
const INK = [255, 250, 240];
const HIGHLIGHT = [255, 209, 102];

const BARS = [
  { x0: 0.2, x1: 0.8, y0: 0.255, y1: 0.35, color: INK },
  { x0: 0.2, x1: 0.68, y0: 0.435, y1: 0.53, color: HIGHLIGHT },
  { x0: 0.2, x1: 0.56, y0: 0.615, y1: 0.71, color: INK }
];

function drawIcon(size) {
  const supersample = 4;
  const output = Buffer.alloc(size * size * 4);
  const radius = size * 0.24;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;

      for (let subY = 0; subY < supersample; subY += 1) {
        for (let subX = 0; subX < supersample; subX += 1) {
          const px = x + (subX + 0.5) / supersample;
          const py = y + (subY + 0.5) / supersample;

          let color = null;

          if (insideRoundedRect(px, py, size, size, radius)) {
            color = BACKGROUND;

            for (const bar of BARS) {
              const barX = px - bar.x0 * size;
              const barY = py - bar.y0 * size;
              const barWidth = (bar.x1 - bar.x0) * size;
              const barHeight = (bar.y1 - bar.y0) * size;

              if (insideRoundedRect(barX, barY, barWidth, barHeight, barHeight / 2)) {
                color = bar.color;
              }
            }
          }

          if (color) {
            red += color[0];
            green += color[1];
            blue += color[2];
            alpha += 255;
          }
        }
      }

      const samples = supersample * supersample;
      const offset = (y * size + x) * 4;
      output[offset] = alpha > 0 ? Math.round(red / (alpha / 255)) : 0;
      output[offset + 1] = alpha > 0 ? Math.round(green / (alpha / 255)) : 0;
      output[offset + 2] = alpha > 0 ? Math.round(blue / (alpha / 255)) : 0;
      output[offset + 3] = Math.round(alpha / samples);
    }
  }

  return encodePng(size, size, output);
}

mkdirSync(outputDir, { recursive: true });

for (const size of sizes) {
  const filePath = resolve(outputDir, `icon${size}.png`);
  writeFileSync(filePath, drawIcon(size));
  console.log(`Wrote ${filePath}`);
}
