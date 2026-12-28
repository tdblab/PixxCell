// SPDX-License-Identifier: GPL-3.0-or-later
// Common image model helpers.

export function emptySeries() {
  return {
    name: '',
    sizeX: 0, sizeY: 0, sizeZ: 1, sizeC: 1, sizeT: 1,
    dtype: 'uint16', bits: null,
    physical: { x: null, y: null, z: null },
    channels: [],
    objective: null,
    acquired: null,
    instrument: null,
    hasHardwareChannelInfo: false,
    metaSource: '',
  };
}

const CTORS = {
  uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array,
  uint32: Uint32Array, int32: Int32Array, float32: Float32Array, float64: Float64Array,
};

export function arrayFor(dtype, lenOrBuffer) {
  const C = CTORS[dtype] || Uint16Array;
  if (typeof lenOrBuffer === 'number') return new C(lenOrBuffer);
  const bytes = lenOrBuffer.byteLength - (lenOrBuffer.byteLength % C.BYTES_PER_ELEMENT);
  return new C(lenOrBuffer, 0, bytes / C.BYTES_PER_ELEMENT);
}

export const bytesPer = (dtype) => (CTORS[dtype] || Uint16Array).BYTES_PER_ELEMENT;

// Copy little-endian bytes (possibly unaligned) into a typed array of dtype.
export function fromBytes(dtype, bytes, count) {
  const C = CTORS[dtype] || Uint16Array;
  const n = count ?? Math.floor(bytes.length / C.BYTES_PER_ELEMENT);
  const out = new C(n);
  new Uint8Array(out.buffer).set(bytes.subarray(0, n * C.BYTES_PER_ELEMENT));
  return out;
}
