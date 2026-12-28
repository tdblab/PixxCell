// SPDX-License-Identifier: GPL-3.0-or-later
// Decompression codecs used by TIFF / CZI / ND2 readers.
import { decompressSync, unzlibSync, inflateSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';

export function inflate(bytes) {
  // zlib-wrapped (most TIFF/ND2) or raw deflate
  try { return unzlibSync(bytes); } catch (e) { /* fallthrough */ }
  try { return decompressSync(bytes); } catch (e) { /* fallthrough */ }
  return inflateSync(bytes);
}

export function zstd(bytes) { return zstdDecompress(bytes); }

// TIFF LZW (MSB-first, with "early change").
export function lzw(input, expectedSize) {
  const out = new Uint8Array(expectedSize || input.length * 4);
  let outLen = 0;
  const dictPrefix = new Int32Array(4096);
  const dictChar = new Uint8Array(4096);
  const dictLen = new Int32Array(4096);
  let bitPos = 0;
  const totalBits = input.length * 8;
  let codeLen = 9;
  let next = 258;
  let prev = -1;
  let buf = out;
  const ensure = (n) => {
    if (outLen + n > buf.length) {
      const nb = new Uint8Array(Math.max(buf.length * 2, outLen + n));
      nb.set(buf.subarray(0, outLen));
      buf = nb;
    }
  };
  const readCode = () => {
    if (bitPos + codeLen > totalBits) return 257;
    let v = 0;
    for (let i = 0; i < codeLen; i++) {
      const byte = input[(bitPos + i) >> 3];
      const bit = (byte >> (7 - ((bitPos + i) & 7))) & 1;
      v = (v << 1) | bit;
    }
    bitPos += codeLen;
    return v;
  };
  const writeString = (code) => {
    const len = dictLen[code];
    ensure(len);
    let c = code;
    for (let i = len - 1; i >= 0; i--) {
      buf[outLen + i] = dictChar[c];
      c = dictPrefix[c];
    }
    outLen += len;
  };
  for (let i = 0; i < 256; i++) { dictChar[i] = i; dictLen[i] = 1; dictPrefix[i] = -1; }
  for (;;) {
    const code = readCode();
    if (code === 257) break;
    if (code === 256) {
      codeLen = 9; next = 258; prev = -1;
      continue;
    }
    if (prev === -1) {
      writeString(code);
      prev = code;
      continue;
    }
    if (code < next) {
      writeString(code);
      // add prev + first char of code
      let c = code; while (dictPrefix[c] !== -1) c = dictPrefix[c];
      if (next < 4096) {
        dictPrefix[next] = prev; dictChar[next] = dictChar[c]; dictLen[next] = dictLen[prev] + 1; next++;
      }
    } else {
      let c = prev; while (dictPrefix[c] !== -1) c = dictPrefix[c];
      if (next < 4096) {
        dictPrefix[next] = prev; dictChar[next] = dictChar[c]; dictLen[next] = dictLen[prev] + 1; next++;
      }
      writeString(code);
    }
    prev = code;
    if (next + 1 >= (1 << codeLen) && codeLen < 12) codeLen++;
  }
  return buf.subarray(0, outLen);
}

export function packbits(input, expectedSize) {
  const out = new Uint8Array(expectedSize);
  let i = 0, o = 0;
  while (i < input.length && o < expectedSize) {
    const n = (input[i] << 24) >> 24;
    i++;
    if (n >= 0) {
      const cnt = n + 1;
      out.set(input.subarray(i, i + cnt), o);
      i += cnt; o += cnt;
    } else if (n !== -128) {
      const cnt = 1 - n;
      out.fill(input[i], o, o + cnt);
      i++; o += cnt;
    }
  }
  return out;
}

// Undo TIFF horizontal predictor (2) in place on decoded bytes (native byte order already applied).
export function undoPredictor2(arr, width, height, samples) {
  const rowLen = width * samples;
  for (let y = 0; y < height; y++) {
    const base = y * rowLen;
    for (let x = samples; x < rowLen; x++) arr[base + x] += arr[base + x - samples];
  }
}

// Floating point predictor (3) for 32-bit floats; bytes is big-endian byte-shuffled per row.
export function undoPredictor3(bytes, width, height, samples, bytesPerSample) {
  const rowBytes = width * samples * bytesPerSample;
  const out = new Uint8Array(bytes.length);
  for (let y = 0; y < height; y++) {
    const row = bytes.subarray(y * rowBytes, (y + 1) * rowBytes);
    for (let i = 1; i < rowBytes; i++) row[i] = (row[i] + row[i - 1]) & 0xff;
    const n = width * samples;
    for (let k = 0; k < n; k++) {
      for (let b = 0; b < bytesPerSample; b++) {
        // big-endian order in shuffled planes -> little-endian output
        out[y * rowBytes + k * bytesPerSample + (bytesPerSample - 1 - b)] = row[b * n + k];
      }
    }
  }
  return out;
}
