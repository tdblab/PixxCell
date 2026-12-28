// SPDX-License-Identifier: GPL-3.0-or-later
// Format detection and dispatch.
import { openTiff } from './tiff.js';
import { openOIR } from './oir.js';
import { openCZI } from './czi.js';
import { openLIF, openXLEF } from './lif.js';
import { openND2 } from './nd2.js';
import { openBitmap, openMRC, openDV } from './simple.js';
import { openIMS } from './ims.js';
import { openOBF } from './obf.js';
import { openSTK, openND } from './metamorph.js';
import { omeSeries } from './tiff.js';
import { openDICOM } from './dicom.js';
import { openOIB, openOIF } from './olympus.js';
import { openZarr, openN5 } from './zarr.js';
import { openBDV } from './bdv.js';
import { openKLB } from './klb.js';
import { openDM } from './gatan.js';
import { openVSI } from './vsi.js';
import { latin1 } from './source.js';
import { openNIfTI, openNRRD, openFITS, openICS, openPIC, openV3DRaw, openPNM, openOMEXML, openAmira } from './sci.js';

import { SUPPORTED, CONVERT_HINTS, extOf } from './formats.js';
export { SUPPORTED, CONVERT_HINTS, ACCEPT, extOf } from './formats.js';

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
  if (ext === '.vsi') return openVSI(src);
  if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) return ext === '.stk' ? openSTK(src) : openTiff(src);
  if (ext === '.dv' || ext === '.r3d') return openDV(src);
  if (ext === '.mrc' || ext === '.rec' || ext === '.mrcs' || ext === '.map') return openMRC(src);
  if (head[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return openBitmap(src);
  if (head[0] === 0xff && head[1] === 0xd8) return openBitmap(src);
  if (ascii.startsWith('BM') || ascii.startsWith('RIFF')) return openBitmap(src);
  // ---- formats added in the Fiji-coverage update (checked after all earlier ones, so those behave as before) ----
  const lname = (src.name || '').toLowerCase();
  if (ext === '.dcm' || ext === '.dicom' || (src.size > 132 && latin1(await src.bytes(128, 4)) === 'DICM')) return openDICOM(src);
  if (ext === '.oib' && head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return openOIB(src);
  if (['.zattrs', 'zarr.json', '.zgroup', '.zarray'].includes(src.name)) return openZarr(src);
  if (src.name === 'attributes.json') return openN5(src);
  if (ext === '.oif') return openOIF(src);
  if (ext === '.xlef' || ext === '.xlif' || ext === '.xlcf') return openXLEF(src);
  if (ascii.startsWith('GIF8')) return openBitmap(src);
  if (ascii.startsWith('NRRD')) return openNRRD(src);
  if (/^#\s*(AmiraMesh|Avizo)/i.test(ascii)) return openAmira(src);
  if (ascii.startsWith('SIMPLE  =')) return openFITS(src);
  if (ascii.startsWith('raw_image_stack_by_hpeng')) return openV3DRaw(src);
  if (ext === '.ics' || ascii.startsWith('\t\nics_version') || ascii.startsWith('\t\rics_version')) return openICS(src);
  if (ext === '.pic' && dv.getUint16(54, true) === 12345) return openPIC(src);
  if (/^P[2356]\s/.test(ascii) && /\.(pgm|ppm|pnm)$/.test(lname)) return openPNM(src);
  if (dv.getInt32(0, true) === 348 || dv.getInt32(0, false) === 348 || dv.getInt32(0, true) === 540 || dv.getInt32(0, false) === 540
    || /\.nii(\.gz)?$/.test(lname) || ext === '.hdr') return openNIfTI(src);
  if ((ext === '.ome' || ext === '.xml') && /<OME[\s>]/.test(await src.ascii(0, Math.min(src.size, 4096)))) return openOMEXML(src, omeSeries);
  if (ext === '.xml' && /<SpimData/.test(await src.ascii(0, Math.min(src.size, 4096)))) return openBDV(src);
  if (ext === '.klb') return openKLB(src);
  if ((ext === '.dm3' || ext === '.dm4') && (dv.getUint32(0, false) === 3 || dv.getUint32(0, false) === 4)) return openDM(src);
  if (ext === '.img') throw new Error('An .img file holds only pixels. Select it together with its .hdr file.');
  if (ext === '.ids') throw new Error('An .ids file holds only pixels. Select it together with its .ics file.');
  if (ext === '.xml') throw new Error('This XML file is not an OME-XML or BigDataViewer dataset.');
  if (CONVERT_HINTS[ext]) throw new Error(CONVERT_HINTS[ext]);
  throw new Error(`"${src.name}" is not a recognized microscopy format. Supported: ${SUPPORTED.map((s) => s.label).join(', ')}.`);
}
