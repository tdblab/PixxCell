// SPDX-License-Identifier: GPL-3.0-or-later
// The list of file types PixxCell opens (kept apart from the readers so the page can show it without loading them).

export const SUPPORTED = [
  { ext: ['.ome.tif', '.ome.tiff', '.tif', '.tiff', '.btf', '.tf8'], label: 'OME-TIFF / TIFF / BigTIFF / ImageJ' },
  { ext: ['.oir'], label: 'Olympus OIR' },
  { ext: ['.czi'], label: 'Zeiss CZI' },
  { ext: ['.nd2'], label: 'Nikon ND2' },
  { ext: ['.lif', '.lof', '.xlef'], label: 'Leica LIF / LOF / XLEF' },
  { ext: ['.ims'], label: 'Imaris IMS' },
  { ext: ['.lsm'], label: 'Zeiss LSM' },
  { ext: ['.nd', '.stk'], label: 'MetaMorph ND / STK (LiveSR, VisiView)' },
  { ext: ['.obf', '.msr'], label: 'Abberior OBF (STEDYCON, Imspector)' },
  { ext: ['.qptiff'], label: 'Akoya QPTIFF' },
  { ext: ['.svs'], label: 'Aperio SVS' },
  { ext: ['.ndpi'], label: 'Hamamatsu NDPI' },
  { ext: ['.scn'], label: 'Leica SCN' },
  { ext: ['.bif'], label: 'Ventana BIF' },
  { ext: ['.vsi'], label: 'Olympus VSI (with its _name_ folder)' },
  { ext: ['.dv', '.r3d'], label: 'DeltaVision' },
  { ext: ['.mrc', '.rec', '.mrcs', '.map'], label: 'MRC / EM map' },
  { ext: ['.oib', '.oif'], label: 'Olympus OIB / OIF (FV1000, FV10i)' },
  { ext: ['.dcm', '.dicom'], label: 'DICOM (incl. whole-slide)' },
  { ext: ['.zarr'], label: 'OME-Zarr (drop the folder)' },
  { ext: ['.n5'], label: 'N5 (drop the folder)' },
  { ext: ['.xml'], label: 'BigDataViewer (.xml with its .h5)' },
  { ext: ['.klb'], label: 'KLB (Keller lab)' },
  { ext: ['.ics', '.ids'], label: 'ICS / IDS (Huygens)' },
  { ext: ['.pic'], label: 'Bio-Rad PIC' },
  { ext: ['.nii', '.nii.gz', '.hdr', '.img'], label: 'NIfTI / Analyze' },
  { ext: ['.nrrd', '.nhdr'], label: 'NRRD' },
  { ext: ['.fits', '.fit', '.fts'], label: 'FITS' },
  { ext: ['.v3draw'], label: 'Vaa3D raw' },
  { ext: ['.am'], label: 'Amira / Avizo' },
  { ext: ['.dm3', '.dm4'], label: 'Gatan DM3 / DM4' },
  { ext: ['.pgm', '.ppm', '.pnm'], label: 'PGM / PPM' },
  { ext: ['.ome', '.ome.xml'], label: 'OME-XML' },
  { ext: ['.png', '.jpg', '.jpeg', '.bmp', '.webp', '.gif'], label: 'PNG / JPEG / BMP / GIF' },
];

// Formats we recognise but cannot decode in a browser, with guidance.
export const CONVERT_HINTS = {
  '.mrxs': '3DHistech MRXS slides are not supported yet. Export the slide as OME-TIFF or TIFF from SlideViewer / CaseViewer, or convert with QuPath or Fiji.',
  '.sld': 'SlideBook files are not supported. Export as OME-TIFF from SlideBook, or open in Fiji and save as OME-TIFF.',
  '.mvd2': 'Volocity libraries are not supported. Export the images as OME-TIFF from Volocity.',
  '.sdt': 'Becker & Hickl FLIM files are not supported. Open in Fiji or SPCImage and save as OME-TIFF.',
  '.ptu': 'PicoQuant FLIM files are not supported. Open in Fiji or SymPhoTime and save as OME-TIFF.',
  '.zvi': 'Zeiss ZVI is not supported. Open in Fiji (Bio-Formats) and save as OME-TIFF.',
  '.lei': 'Leica LEI is not supported. Open in Fiji and save as OME-TIFF.',
  '.im3': 'Akoya IM3 is not supported. Export component data as QPTIFF/OME-TIFF from inForm.',
};

export const ACCEPT = [...SUPPORTED.flatMap((s) => s.ext), ...Object.keys(CONVERT_HINTS)].join(',');

export function extOf(name) {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.ome.tif') || n.endsWith('.ome.tiff')) return n.endsWith('.ome.tiff') ? '.ome.tiff' : '.ome.tif';
  const i = n.lastIndexOf('.');
  return i < 0 ? '' : n.slice(i);
}
