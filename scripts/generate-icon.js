const fs = require("node:fs");
const path = require("node:path");

const OUTPUT_DIR = path.join(__dirname, "..", "assets");
const OUTPUT_FILE = path.join(OUTPUT_DIR, "icon.ico");
const SIZES = [256, 128, 64, 48, 32, 16];

function roundedRectAlpha(x, y, size, radius) {
  const margin = size * 0.06;
  const left = margin;
  const top = margin;
  const right = size - margin;
  const bottom = size - margin;
  const cx = x < left + radius ? left + radius : x > right - radius ? right - radius : x;
  const cy = y < top + radius ? top + radius : y > bottom - radius ? bottom - radius : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2 ? 255 : 0;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return Math.hypot(px - x, py - y);
}

function setPixel(pixels, size, x, y, rgba) {
  const offset = (y * size + x) * 4;
  pixels[offset] = rgba[0];
  pixels[offset + 1] = rgba[1];
  pixels[offset + 2] = rgba[2];
  pixels[offset + 3] = rgba[3];
}

function drawGlyph(pixels, size, glyph, left, top, scale, color) {
  for (let row = 0; row < glyph.length; row += 1) {
    for (let col = 0; col < glyph[row].length; col += 1) {
      if (glyph[row][col] !== "1") {
        continue;
      }
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const px = left + col * scale + x;
          const py = top + row * scale + y;
          if (px >= 0 && py >= 0 && px < size && py < size) {
            setPixel(pixels, size, px, py, color);
          }
        }
      }
    }
  }
}

function drawText(pixels, size) {
  const glyphs = {
    W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  };
  const scale = Math.max(1, Math.floor(size / 42));
  const gap = scale * 2;
  const glyphWidth = 5 * scale;
  const totalWidth = glyphWidth * 3 + gap * 2;
  const left = Math.floor((size - totalWidth) / 2);
  const top = Math.floor(size * 0.65);
  const color = [220, 253, 246, 255];
  drawGlyph(pixels, size, glyphs.W, left, top, scale, color);
  drawGlyph(pixels, size, glyphs.S, left + glyphWidth + gap, top, scale, color);
  drawGlyph(pixels, size, glyphs.L, left + (glyphWidth + gap) * 2, top, scale, color);
}

function createPixels(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const radius = size * 0.18;
  const centerX = size * 0.43;
  const centerY = size * 0.37;
  const lensRadius = size * 0.2;
  const stroke = Math.max(2, size * 0.045);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const alpha = roundedRectAlpha(x, y, size, radius);
      if (alpha === 0) {
        continue;
      }

      const shade = Math.round((x / size) * 24 - (y / size) * 18);
      const base = [15 + shade, 118 + shade, 110 + shade, alpha];
      const lensDistance = Math.abs(Math.hypot(x - centerX, y - centerY) - lensRadius);
      const handleDistance = distanceToSegment(x, y, centerX + lensRadius * 0.62, centerY + lensRadius * 0.62, size * 0.73, size * 0.67);

      if (lensDistance <= stroke || handleDistance <= stroke) {
        setPixel(pixels, size, x, y, [236, 253, 245, 255]);
      } else if (Math.hypot(x - centerX, y - centerY) < lensRadius - stroke) {
        setPixel(pixels, size, x, y, [20, 184, 166, 255]);
      } else {
        setPixel(pixels, size, x, y, base);
      }
    }
  }

  if (size >= 32) {
    drawText(pixels, size);
  }

  return pixels;
}

function createDib(size, pixels) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const maskStride = Math.ceil(size / 32) * 4;
  const dib = Buffer.alloc(headerSize + xorSize + maskStride * size);
  dib.writeUInt32LE(headerSize, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(0, 16);
  dib.writeUInt32LE(xorSize, 20);

  let offset = headerSize;
  for (let y = size - 1; y >= 0; y -= 1) {
    for (let x = 0; x < size; x += 1) {
      const source = (y * size + x) * 4;
      dib[offset] = pixels[source + 2];
      dib[offset + 1] = pixels[source + 1];
      dib[offset + 2] = pixels[source];
      dib[offset + 3] = pixels[source + 3];
      offset += 4;
    }
  }

  return dib;
}

function createIco() {
  const images = SIZES.map((size) => ({ size, dib: createDib(size, createPixels(size)) }));
  const directorySize = 6 + images.length * 16;
  const totalSize = directorySize + images.reduce((sum, image) => sum + image.dib.length, 0);
  const ico = Buffer.alloc(totalSize);
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(images.length, 4);

  let imageOffset = directorySize;
  images.forEach((image, index) => {
    const entryOffset = 6 + index * 16;
    ico[entryOffset] = image.size === 256 ? 0 : image.size;
    ico[entryOffset + 1] = image.size === 256 ? 0 : image.size;
    ico[entryOffset + 2] = 0;
    ico[entryOffset + 3] = 0;
    ico.writeUInt16LE(1, entryOffset + 4);
    ico.writeUInt16LE(32, entryOffset + 6);
    ico.writeUInt32LE(image.dib.length, entryOffset + 8);
    ico.writeUInt32LE(imageOffset, entryOffset + 12);
    image.dib.copy(ico, imageOffset);
    imageOffset += image.dib.length;
  });

  return ico;
}

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.writeFileSync(OUTPUT_FILE, createIco());
console.log(`Wrote ${OUTPUT_FILE}`);
