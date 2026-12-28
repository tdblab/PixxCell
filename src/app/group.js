// SPDX-License-Identifier: GPL-3.0-or-later
// Some microscope formats are several files: an .nd file with its .STK images, an OME-Zarr folder, an Olympus
// .vsi file with its _name_ folder, and so on. This groups the files the user gives into datasets: one main file
// that is opened, plus the files that belong to it. Files dropped as part of a folder carry their path in _path.

const pathOf = (f) => (f._path || f.name).replace(/\\/g, '/');
const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);
const baseOf = (n) => n.replace(/\.[^.]*$/, '');
const lower = (s) => s.toLowerCase();

// Folder datasets are recognized by a marker file at their top folder.
const FOLDER_MARKERS = [
  { names: ['.zattrs', 'zarr.json', '.zgroup', '.zarray'], prefer: ['.zattrs', 'zarr.json', '.zgroup', '.zarray'] },   // OME-Zarr
  { names: ['attributes.json'], prefer: ['attributes.json'] },                                                     // N5
];

// acceptExt: extensions to keep when looking through a folder; null keeps every file (chosen one by one).
export function groupFiles(list, acceptExt = null) {
  const files = [...list];
  const used = new Set();
  const groups = [];
  const add = (main, extras, name) => {
    used.add(main); for (const f of extras) used.add(f);
    groups.push({ main, extras, name: name || main.name, paths: { main: pathOf(main), extras: extras.map(pathOf) } });
  };

  // .nd files list their images in separate files (<name>_w1DAPI.STK ...): keep those with it
  for (const nd of files.filter((f) => /\.nd$/i.test(f.name))) {
    const stem = lower(nd.name.replace(/\.nd$/i, '')) + '_';
    const mine = files.filter((f) => f !== nd && !used.has(f) && lower(f.name).startsWith(stem) && /\.(stk|tif|tiff)$/i.test(f.name));
    add(nd, mine);
  }

  // OME-Zarr and N5 folders: the top folder that holds a marker file (only possible when a folder was dropped)
  for (const kind of FOLDER_MARKERS) {
    const markers = files.filter((f) => !used.has(f) && kind.names.includes(f.name) && f._path);
    const roots = [...new Set(markers.map((f) => dirOf(pathOf(f))))].sort((a, b) => a.length - b.length);
    const top = roots.filter((r, i) => !roots.slice(0, i).some((q) => r.startsWith(q)));
    for (const root of top) {
      const here = markers.filter((f) => dirOf(pathOf(f)) === root);
      const main = kind.prefer.map((n) => here.find((f) => f.name === n)).find(Boolean);
      const extras = files.filter((f) => f !== main && !used.has(f) && pathOf(f).startsWith(root));
      add(main, extras, root.replace(/\/$/, '').split('/').pop() || main.name);
    }
  }

  // a main file plus a folder or files named after it
  const companionRules = [
    { ext: /\.vsi$/i, match: (m, f) => pathOf(f).includes('/_' + baseOf(m.name) + '_/') && /\.ets$/i.test(f.name) },
    { ext: /\.mrxs$/i, match: (m, f) => dirOf(pathOf(f)).endsWith('/' + baseOf(m.name) + '/') || (!f._path && /^(slidedat\.ini|index\.dat|data\d+\.dat)$/i.test(f.name)) },
    { ext: /\.oif$/i, match: (m, f) => pathOf(f).includes('/' + m.name + '.files/') || (!f._path && /\.(tif|tiff|pty|lut|roi|bmp)$/i.test(f.name)) },
    { ext: /\.ics$/i, match: (m, f) => lower(f.name) === lower(baseOf(m.name) + '.ids') },
    { ext: /\.hdr$/i, match: (m, f) => lower(f.name) === lower(baseOf(m.name) + '.img') },
    { ext: /\.nhdr$/i, match: (m, f) => dirOf(pathOf(f)) === dirOf(pathOf(m)) && /\.(raw|raw\.gz|gz|nrrd)$/i.test(f.name) },
    { ext: /\.xml$/i, match: (m, f) => dirOf(pathOf(f)) === dirOf(pathOf(m)) && /\.(h5|hdf5)$/i.test(f.name) },
    { ext: /\.(xlef|xlif|xlcf)$/i, match: (m, f) => pathOf(f).startsWith(dirOf(pathOf(m))) && /\.(lof|xlif|xlcf|tif|tiff|png|jpg|jpeg|bmp)$/i.test(f.name) },
  ];
  for (const rule of companionRules) {
    for (const m of files.filter((f) => !used.has(f) && rule.ext.test(f.name))) {
      const extras = files.filter((f) => f !== m && !used.has(f) && rule.match(m, f));
      if (/\.xml$/i.test(m.name) && !extras.length) continue;   // an .xml is a dataset only with its .h5 data
      add(m, extras);
    }
  }

  // DICOM: the .dcm files of one folder are one stack
  const dcm = files.filter((f) => !used.has(f) && /\.(dcm|dicom)$/i.test(f.name));
  for (const d of [...new Set(dcm.map((f) => dirOf(pathOf(f))))]) {
    const inDir = dcm.filter((f) => dirOf(pathOf(f)) === d).sort((a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true }));
    add(inDir[0], inDir.slice(1), inDir.length > 1 ? (d.replace(/\/$/, '').split('/').pop() || inDir[0].name) : inDir[0].name);
  }

  // everything else: one file each, if PixxCell knows the type
  for (const f of files) {
    if (used.has(f)) continue;
    // in a folder, data files that only make sense with their header (.img, .ids, .h5, .xml ...) are not opened alone
    if (acceptExt && /\.(xml|h5|hdf5|img|ids|raw|ets)$/i.test(f.name)) continue;
    if (!acceptExt || acceptExt.some((x) => lower(f.name).endsWith(x))) add(f, []);
  }
  return groups;
}
