// SPDX-License-Identifier: GPL-3.0-or-later
// Image encoders. PNG and JPEG come from the browser; TIFF (uncompressed RGB, with resolution tags) and BMP
// (24-bit) are written here so they work in every browser.

export function encodeBMP(rgba, W, H) {
  const row = Math.ceil((W * 3) / 4) * 4, size = 54 + row * H;
  const buf = new ArrayBuffer(size), dv = new DataView(buf), u8 = new Uint8Array(buf);
  dv.setUint8(0, 0x42); dv.setUint8(1, 0x4d); dv.setUint32(2, size, true); dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true); dv.setInt32(18, W, true); dv.setInt32(22, H, true);
  dv.setUint16(26, 1, true); dv.setUint16(28, 24, true); dv.setUint32(34, row * H, true);
  dv.setInt32(38, 3780, true); dv.setInt32(42, 3780, true);   // 96 dpi
  for (let y = 0; y < H; y++) {
    const src = (H - 1 - y) * W * 4, dst = 54 + y * row;     // bottom row first
    for (let x = 0; x < W; x++) { u8[dst + x * 3] = rgba[src + x * 4 + 2]; u8[dst + x * 3 + 1] = rgba[src + x * 4 + 1]; u8[dst + x * 3 + 2] = rgba[src + x * 4]; }
  }
  return new Blob([buf], { type: 'image/bmp' });
}

// dpi: written as XResolution / YResolution; pixelUm: if given, also stored as an ImageJ-style description
export function encodeTIFF(rgba, W, H, { dpi = 300, pixelUm = null, description = 'PixxCell' } = {}) {
  const desc = pixelUm ? `ImageJ=1.54\nunit=micron\n${description}\n` : description + '\n';
  const descBytes = new TextEncoder().encode(desc + '\0');
  const nTags = 13, ifdSize = 2 + nTags * 12 + 4;
  const bpsOff = 8 + ifdSize, resOff = bpsOff + 6, descOff = resOff + 16, dataOff = descOff + descBytes.length + (descBytes.length & 1);
  const dataSize = W * H * 3, buf = new ArrayBuffer(dataOff + dataSize), dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
  let p = 8; dv.setUint16(p, nTags, true); p += 2;
  const tag = (id, type, count, value) => { dv.setUint16(p, id, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) dv.setUint16(p + 8, value, true); else dv.setUint32(p + 8, value, true); p += 12; };
  // resolution: ImageJ convention (pixels per micron, unit 'none' + unit=micron in the description) when the pixel
  // size is known, otherwise dots per inch
  const res = pixelUm ? [Math.round(1e6 / pixelUm), 1e6] : [dpi, 1];
  tag(256, 4, 1, W); tag(257, 4, 1, H); tag(258, 3, 3, bpsOff); tag(259, 3, 1, 1); tag(262, 3, 1, 2);
  tag(270, 2, descBytes.length, descOff);
  tag(273, 4, 1, dataOff); tag(277, 3, 1, 3); tag(278, 4, 1, H); tag(279, 4, 1, dataSize);
  tag(282, 5, 1, resOff); tag(283, 5, 1, resOff + 8); tag(296, 3, 1, pixelUm ? 1 : 2);
  dv.setUint32(p, 0, true);
  dv.setUint16(bpsOff, 8, true); dv.setUint16(bpsOff + 2, 8, true); dv.setUint16(bpsOff + 4, 8, true);
  dv.setUint32(resOff, res[0], true); dv.setUint32(resOff + 4, res[1], true); dv.setUint32(resOff + 8, res[0], true); dv.setUint32(resOff + 12, res[1], true);
  u8.set(descBytes, descOff);
  for (let i = 0, j = dataOff; i < W * H; i++, j += 3) { u8[j] = rgba[i * 4]; u8[j + 1] = rgba[i * 4 + 1]; u8[j + 2] = rgba[i * 4 + 2]; }
  return new Blob([buf], { type: 'image/tiff' });
}

export function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The browser could not encode the image'))), type, quality));
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function makeCanvas(W, H) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H);
  const c = document.createElement('canvas'); c.width = W; c.height = H; return c;
}
