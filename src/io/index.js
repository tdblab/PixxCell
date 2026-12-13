// Format detection and dispatch.
import { openTiff } from './tiff.js';
import { openOIR } from './oir.js';
import { openCZI } from './czi.js';
import { openLIF } from './lif.js';
import { openND2 } from './nd2.js';
import { openBitmap, openMRC, openDV } from './simple.js';
import { openIMS } from './ims.js';
import { openOBF } from './obf.js';
import { openSTK, openND } from './metamorph.js';

export const SUPPORTED = [
  { ext: ['.ome.tif', '.ome.tiff', '.tif', '.tiff', '.btf', '.tf8'], label: 'OME-TIFF / TIFF / BigTIFF / ImageJ' },
  { ext: ['.oir'], label: 'Olympus OIR' },
  { ext: ['.czi'], label: 'Zeiss CZI' },
  { ext: ['.nd2'], label: 'Nikon ND2' },
  { ext: ['.lif'], label: 'Leica LIF' },
  { ext: ['.ims'], label: 'Imaris IMS' },
  { ext: ['.lsm'], label: 'Zeiss LSM' },
  { ext: ['.nd', '.stk'], label: 'MetaMorph ND / STK (LiveSR, VisiView)' },
  { ext: ['.obf', '.msr'], label: 'Abberior OBF (STEDYCON, Imspector)' },
  { ext: ['.qptiff'], label: 'Akoya QPTIFF' },
  { ext: ['.dv', '.r3d'], label: 'DeltaVision' },
  { ext: ['.mrc', '.rec', '.mrcs', '.map'], label: 'MRC / EM map' },
  { ext: ['.png', '.jpg', '.jpeg', '.bmp', '.webp'], label: 'PNG / JPEG / BMP' },
];

// Formats we recognise but cannot decode in a browser, with guidance.
export const CONVERT_HINTS = {
  '.vsi': 'Olympus VSI slide files reference separate .ets folders. Open in Fiji (Bio-Formats) or OlyVIA and export as OME-TIFF.',
  '.oib': 'Older FluoView OIB containers are not supported yet. Open in Fiji and save as OME-TIFF, or re-export from FluoView.',
  '.oif': 'FluoView OIF datasets span many files. Open in Fiji and save as OME-TIFF.',
  '.zvi': 'Zeiss ZVI is not supported. Open in Fiji (Bio-Formats) and save as OME-TIFF.',
  '.lei': 'Leica LEI is not supported. Open in Fiji and save as OME-TIFF.',
  '.ics': 'ICS/IDS is not supported yet. Open in Fiji and save as OME-TIFF.',
  '.ids': 'ICS/IDS is not supported yet. Open in Fiji and save as OME-TIFF.',
  '.dcm': 'DICOM is not supported. Open in Fiji and save as OME-TIFF.',
  '.im3': 'Akoya IM3 is not supported. Export component data as QPTIFF/OME-TIFF from inForm.',
};

export const ACCEPT = [...SUPPORTED.flatMap((s) => s.ext), ...Object.keys(CONVERT_HINTS)].join(',');

export function extOf(name) {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.ome.tif') || n.endsWith('.ome.tiff')) return n.endsWith('.ome.tiff') ? '.ome.tiff' : '.ome.tif';
  const i = n.lastIndexOf('.');
  return i < 0 ? '' : n.slice(i);
}

export async function openImage(src) {
  const head = await src.bytes(0, 64);
  const ascii = String.fromCharCode(...head.subarray(0, 32));
  const ext = extOf(src.name);
  if (ascii.startsWith('OLYMPUSRAWFORMAT')) return openOIR(src);
  if (ascii.startsWith('OMAS_BF\n')) return openOBF(src);
  if (ext === '.nd' || ascii.startsWith('"NDInfoFile"')) return openND(src);
  if (ascii.startsWith('ZISRAWFILE')) return openCZI(src);
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (dv.getUint32(0, true) === 0x0abeceda || ascii.includes('ND2 FILE SIGNATURE')) return openND2(src);
  if (dv.getUint32(0, false) === 0x0000000c && ext === '.nd2') throw new Error('Legacy JPEG2000 ND2 files are not supported. Export from NIS-Elements as OME-TIFF, or convert with Fiji.');
  if (dv.getUint32(0, true) === 0x70 && head[8] === 0x2a) return openLIF(src);
  if (ascii.startsWith('\x89HDF\r\n\x1a\n') || ext === '.ims') return openIMS(src);
  if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) return ext === '.stk' ? openSTK(src) : openTiff(src);
  if (ext === '.dv' || ext === '.r3d') return openDV(src);
  if (ext === '.mrc' || ext === '.rec' || ext === '.mrcs' || ext === '.map') return openMRC(src);
  if (head[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return openBitmap(src);
  if (head[0] === 0xff && head[1] === 0xd8) return openBitmap(src);
  if (ascii.startsWith('BM') || ascii.startsWith('RIFF')) return openBitmap(src);
  if (CONVERT_HINTS[ext]) throw new Error(CONVERT_HINTS[ext]);
  throw new Error(`"${src.name}" is not a recognized microscopy format. Supported: ${SUPPORTED.map((s) => s.label).join(', ')}.`);
}
