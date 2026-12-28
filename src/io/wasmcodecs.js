// SPDX-License-Identifier: GPL-3.0-or-later
// Image codecs that browsers cannot decode on their own, bundled as WebAssembly so PixxCell works offline:
//   JPEG-XR (Zeiss CZI, HD Photo TIFF)       jxrlib by Microsoft (BSD), via the "jpegxr" package
//   JPEG 2000 (SVS, legacy ND2, DICOM, TIFF)  OpenJPEG (BSD-2), via @cornerstonejs/codec-openjpeg (MIT)
//   JPEG-LS (DICOM, TIFF 34676)               CharLS (BSD-3), via @cornerstonejs/codec-charls (MIT)
//   Lossless JPEG (DICOM, some TIFF/NDPI)     jpeg-lossless-decoder-js (MIT)
// Each decoder starts the first time it is needed. All return { width, height, channels, bits, signed, data }
// where data is a typed array with samples interleaved (pixel by pixel), in the machine's (little-endian) order.
import jpegxrFactory from 'jpegxr';
import OpenJPEGWASM from '@cornerstonejs/codec-openjpeg/decodewasmjs';
import openjpegWasm from '@cornerstonejs/codec-openjpeg/decodewasm';
import CharLSWASM from '@cornerstonejs/codec-charls/decodewasmjs';
import charlsWasm from '@cornerstonejs/codec-charls/decodewasm';
import { Decoder as LosslessDecoder } from 'jpeg-lossless-decoder-js';

const once = (make) => { let p = null; return () => (p ||= make()); };
const quiet = { print: () => {}, printErr: () => {} };
// In Node (tests) the .wasm import is a path or Buffer; in the bundle it is a Uint8Array.
const nodeRead = (path) => import(/* @vite-ignore */ ['node', 'fs'].join(':')).then((fs) => fs.promises.readFile(path));
const wasmBytes = async (w) => (typeof w === 'string' ? new Uint8Array(await nodeRead(w)) : w);

const jxr = once(() => jpegxrFactory(quiet));
const openjpeg = once(async () => OpenJPEGWASM({ ...quiet, wasmBinary: await wasmBytes(openjpegWasm) }));
const charls = once(async () => CharLSWASM({ ...quiet, wasmBinary: await wasmBytes(charlsWasm) }));

function typed(bytes, bits, signed) {
  const b = bytes.byteOffset % 2 ? bytes.slice() : bytes;
  if (bits <= 8) return signed ? new Int8Array(b.buffer, b.byteOffset, b.length) : b;
  if (bits <= 16) return signed ? new Int16Array(b.buffer, b.byteOffset, b.length >> 1) : new Uint16Array(b.buffer, b.byteOffset, b.length >> 1);
  const c = b.byteOffset % 4 ? b.slice() : b;
  return new Uint32Array(c.buffer, c.byteOffset, c.length >> 2);
}

// JPEG-XR. BGR pixel formats are returned as RGB unless native is set (CZI keeps its own BGR order).
// Float/half formats are not supported here.
export async function decodeJPEGXR(bytes, native = false) {
  const codec = await jxr();
  let im;
  try { im = codec.decode(bytes); } catch (e) { throw new Error(`Could not decode a JPEG-XR block (${e.message || e})`); }
  const pi = im.pixelInfo;
  const ch = pi.channels, bits = Number(pi.bitDepth);
  if (!(bits === 8 || bits === 16)) throw new Error(`JPEG-XR ${pi.bitDepth}-bit (${pi.colorFormat}) data is not supported yet`);
  const per = pi.bitsPerPixel / bits;   // samples stored per pixel (may include padding)
  let src = typed(im.bytes, bits, false);
  if (per !== ch || (pi.bgr && !native)) {
    const out = bits === 8 ? new Uint8Array(im.width * im.height * ch) : new Uint16Array(im.width * im.height * ch);
    for (let i = 0, n = im.width * im.height; i < n; i++) for (let k = 0; k < ch; k++) {
      const kk = pi.bgr && !native && ch >= 3 && k < 3 ? 2 - k : k;
      out[i * ch + k] = src[i * per + kk];
    }
    src = out;
  }
  return { width: im.width, height: im.height, channels: ch, bits, signed: false, data: src, bgr: !!pi.bgr && native };
}

// JPEG 2000 codestream (J2K) or JP2 file.
export async function decodeJPEG2000(bytes) {
  const m = await openjpeg();
  const d = new m.J2KDecoder();
  try {
    d.getEncodedBuffer(bytes.length).set(bytes);
    d.decode();
    const f = d.getFrameInfo();
    const raw = d.getDecodedBuffer();
    const data = typed(new Uint8Array(raw).slice(), f.bitsPerSample, f.isSigned);
    return { width: f.width, height: f.height, channels: f.componentCount, bits: f.bitsPerSample, signed: !!f.isSigned, data };
  } catch (e) {
    throw new Error(`Could not decode a JPEG 2000 block (${typeof e === 'number' ? 'error code ' + e : e.message || e})`);
  } finally { d.delete(); }
}

// JPEG-LS (lossless or near-lossless).
export async function decodeJPEGLS(bytes) {
  const m = await charls();
  const d = new m.JpegLSDecoder();
  try {
    d.getEncodedBuffer(bytes.length).set(bytes);
    d.decode();
    const f = d.getFrameInfo();
    const data = typed(new Uint8Array(d.getDecodedBuffer()).slice(), f.bitsPerSample, false);
    const ch = f.componentCount;
    let out = data;
    if (ch > 1 && d.getInterleaveMode && d.getInterleaveMode() === 0) {   // planar → interleaved
      const n = f.width * f.height; out = new data.constructor(n * ch);
      for (let k = 0; k < ch; k++) for (let i = 0; i < n; i++) out[i * ch + k] = data[k * n + i];
    }
    return { width: f.width, height: f.height, channels: ch, bits: f.bitsPerSample, signed: false, data: out };
  } catch (e) {
    throw new Error(`Could not decode a JPEG-LS block (${typeof e === 'number' ? 'error code ' + e : e.message || e})`);
  } finally { d.delete(); }
}

// Lossless JPEG (ITU T.81 process 14, SOF3), 2 to 16 bits.
export function decodeJPEGLossless(bytes) {
  const dec = new LosslessDecoder();
  const b = bytes.byteOffset || bytes.length !== bytes.buffer.byteLength ? bytes.slice() : bytes;
  const out = dec.decompress(b.buffer, 0, b.length);
  const bytesPer = dec.getBytesPerComponent ? dec.getBytesPerComponent() : (dec.precision > 8 ? 2 : 1);
  const ch = dec.numComp || 1;
  const data = bytesPer === 1 ? new Uint8Array(out) : new Uint16Array(out);
  return { width: dec.xDim, height: dec.yDim, channels: ch, bits: dec.precision || bytesPer * 8, signed: false, data };
}

// Which JPEG flavour is this stream? Looks at the first frame marker.
export function jpegKind(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0x4f && bytes[2] === 0xff && bytes[3] === 0x51) return 'j2k';
  if (bytes.length > 12 && bytes[4] === 0x6a && bytes[5] === 0x50 && bytes[6] === 0x20 && bytes[7] === 0x20) return 'j2k'; // JP2 box
  if (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0xbc) return 'jxr';
  if (bytes[0] === 0x57 && bytes[1] === 0x4d && bytes[2] === 0x50 && bytes[3] === 0x48) return 'jxr'; // "WMPHOTO" codestream
  for (let i = 2; i + 3 < bytes.length && i < 1 << 20;) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const m = bytes[i + 1];
    if (m === 0xff || m === 0x00 || (m >= 0xd0 && m <= 0xd8) || m === 0x01) { i += m === 0xff ? 1 : 2; continue; }
    if (m === 0xc3 || m === 0xc7 || m === 0xcb || m === 0xcf) return 'lossless';
    if (m === 0xf7) return 'jpegls';
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) return bytes[i + 4] > 8 ? 'jpeg12' : 'jpeg';
    i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
  }
  return 'jpeg';
}

// Any JPEG-family stream the browser cannot handle natively. Returns null for plain 8-bit JPEG (use the browser).
export async function decodeJPEGFamily(bytes) {
  switch (jpegKind(bytes)) {
    case 'j2k': return decodeJPEG2000(bytes);
    case 'jxr': return decodeJPEGXR(bytes);
    case 'lossless': return decodeJPEGLossless(bytes);
    case 'jpegls': return decodeJPEGLS(bytes);
    case 'jpeg12': throw new Error('12-bit JPEG compression is not supported yet');
    default: return null;
  }
}

// Baseline JPEG / PNG / WebP via the browser (works in Web Workers). Returns RGBA bytes.
export async function decodeWithBrowser(bytes, type, w, h) {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') throw new Error('This browser cannot decode compressed images in the background. Please use a current Chrome, Edge, Firefox or Safari.');
  const bmp = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const W = w || bmp.width, H = h || bmp.height;
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close();
  return { width: W, height: H, rgba: g.getImageData(0, 0, W, H).data };
}
