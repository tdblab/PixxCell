// SPDX-License-Identifier: GPL-3.0-or-later
import { LegalLink } from './legal.jsx';
import { useState, useRef, useEffect, useCallback, useMemo } from 'preact/hooks';
import { Viewer, fmtUm } from '../render/viewer.js';
import { openFile, loadSeries, loadPlane, cancelLoads, defaultChannels, autoLevels, dataMax, hexToRgb, toRaw, fromRaw, makeDemo, histOf } from './data.js';
import { ACCEPT, SUPPORTED } from '../io/formats.js';
import { groupFiles } from './group.js';
import { encodeBMP, encodeTIFF, canvasToBlob, download } from '../export/encode.js';
import { recordVideo, VIDEO_PRESETS, presetCamera } from '../export/video.js';
import { CHANNEL_STYLES, channelSteps, stepAt, chansWith, gridLayout, frameSize, SHAPES, keyCamera } from '../export/videoplan.js';
import { Icon, Logo, Q, Row, Seg, Toggle, Slider, Range2, Histogram, ColorPicker, Progress } from './ui.jsx';
import { useSettings, SettingsBar } from './settingsbar.jsx';
import { ExportDialog } from './exportdialog.jsx';

const SITE = 'https://tirthadasbanerjee.com';
// Help opens the full illustrated manual. It sits next to the app on the website; a copy opened from a local
// file uses the online manual instead.
const ONLINE = /^https?:/.test(location.protocol) ? '' : `${SITE}/PixxCell/`;
const openManual = () => window.open(/^https?:/.test(location.protocol) ? 'manual.html' : `${SITE}/PixxCell/manual.html`, '_blank', 'noopener');
const stem = (n) => (n || 'image').replace(/\.ome\.tiff?$/i, '').replace(/\.[^.]+$/, '');
const fmtRaw = (v) => (Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(3));
const DEFAULT_OPTS = { bg: 'black', smooth: true, blend: 'add', mode3d: 0, quality: 'balanced', zScale: 1, brightness: 1, box: true, cut: 0.2, ortho: false, clipMin: [0, 0, 0], clipMax: [1, 1, 1], scalebar: true };

// file endings PixxCell opens (used to pick the image files out of a dropped folder)
const ACCEPT_EXT = SUPPORTED.flatMap((x) => x.ext);
// every file inside dropped folders (and sub-folders)
async function filesFromEntries(entries) {
  const out = [];
  const walk = async (en) => {
    if (en.isFile) { try { const f = await new Promise((res, rej) => en.file(res, rej)); f._path = en.fullPath; out.push(f); } catch { out.blocked = true; } return; }
    if (!en.isDirectory) return;
    const rd = en.createReader();
    for (;;) {
      const batch = await new Promise((res) => rd.readEntries(res, () => { out.blocked = true; res([]); }));
      if (!batch.length) break;
      for (const x of batch) await walk(x);
    }
  };
  for (const en of entries) await walk(en);
  return out;
}

export function App() {
  const canvasRef = useRef(null), overlayRef = useRef(null), viewer = useRef(null);
  const data = useRef({ loaded: null, cache: new Map(), files: new Map() });
  const [files, setFiles] = useState([]);
  const [active, setActive] = useState(null);           // { id, si, t }
  const [loading, setLoading] = useState(null);
  const [chans, setChansState] = useState([]);
  const [mode, setModeState] = useState('2d');
  const [z, setZ] = useState(0);
  const [mip, setMip] = useState(true);
  const planeReq = useRef({ busy: false, want: null, token: 0 });
  const [opts, setOptsState] = useState(DEFAULT_OPTS);
  const [detail, setDetail] = useState('high');
  const [tool, setToolState] = useState(null);
  const [panel, setPanel] = useState(true);
  const [tab, setTab] = useState('channels');
  const [dialog, setDialog] = useState(null);
  const [keys, setKeys] = useState([]);            // views saved for the video's own camera path
  const [keyPick, setKeyPick] = useState(false);   // the small bar for saving those views is showing
  const videoSaved = useRef(null);                 // video settings kept while the window is closed
  const [hover, setHover] = useState(null);
  const [toast, setToast] = useState(null);
  const [drag, setDrag] = useState(false);
  const [rot, setRot] = useState({ a: 0, fx: 1, fy: 1 });   // 2D turn and flips (mirrors the viewer)
  const [picker, setPicker] = useState(null);
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState(null);
  const [engine, setEngine] = useState({ name: '', gpu: true });
  const [cursor, setCursor] = useState([0.5, 0.5, 0.5]);
  const [measures, setMeasures] = useState(0);
  const fileInput = useRef(null);

  const say = useCallback((msg, kind = 'info') => { setToast({ msg, kind, t: Date.now() }); }, []);
  useEffect(() => { if (!toast) return; const h = setTimeout(() => setToast(null), toast.kind === 'error' ? 9000 : 4000); return () => clearTimeout(h); }, [toast]);

  // ------------------------------------------------------------------ viewer
  useEffect(() => {
    const v = new Viewer(canvasRef.current, overlayRef.current, {
      onHover: (h) => setHover(h), onCursor: (c) => setCursor([...c]), onMeasure: (m) => setMeasures(m.length), onRot: (r) => setRot(r),
      onContextLost: () => say('The graphics card was reset by the system. Reload the page to continue.', 'error'),
    });
    viewer.current = v;
    window.__pixcell = { viewer: v };   // for automated tests and the browser console
    setEngine({ name: v.engineName, gpu: v.onGPU, cpu: v.cpu, fmt: v.ctx ? (v.ctx.caps.format === 'norm16' ? '16-bit integer' : '16-bit float') : '8-bit (processor)' });
    v.setOptions(DEFAULT_OPTS);
    if (navigator.deviceMemory && navigator.deviceMemory <= 4) setDetail('standard');
    const ro = new ResizeObserver(() => v.resize()); ro.observe(canvasRef.current);
    return () => ro.disconnect();
  }, []);

  // keep the image in the free part of the screen
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    const apply = () => {
      const small = window.innerWidth <= 900, side = panel && info;
      // on phones the plane and time sliders sit in their own rows above the tool buttons
      const rows = window.innerWidth <= 700 && info ? (mode === '2d' && info.Z > 1 ? 44 : 0) + (info.T > 1 ? 36 : 0) : 0;
      v.setInsets({ top: 66, left: small ? 8 : 12, bottom: side && small ? Math.round(window.innerHeight * 0.46) + 80 + rows : 72 + rows, right: side && !small ? 358 : (small ? 8 : 12) });
    };
    apply(); window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [panel, info, mode]);

  const setChans = (next) => { setChansState(next); viewer.current.setChannels(next); };
  const updateChan = (i, patch) => setChans(chans.map((c, k) => (k === i ? { ...c, ...patch, ...(patch.color ? { rgb: hexToRgb(patch.color) } : {}) } : c)));
  const setOpts = (patch) => { setOptsState((o) => { const n = { ...o, ...patch }; viewer.current.setOptions(n); return n; }); };
  const setMode = (m) => { if (!info) return; if (m !== '2d' && info.Z < 2 && m === 'slices') return say('Slices need a Z-stack (an image with several planes).'); setModeState(m); viewer.current.setMode(m); if (m !== '2d') setTool(null); };
  const setTool = (t) => { setToolState(t); viewer.current.setTool(t); };

  // ------------------------------------------------------------------ files
  const sets = useSettings({ chans, setChans, info, active, mode, mip, say, stem, show: () => { setPanel(true); setTab('channels'); } });
  const addFiles = async (list, fromFolder = false) => {
    let arr = [...list];
    if (!arr.length) return;
    if (!fromFolder && arr.some((f) => /\.json$/i.test(f.name))) { arr = await sets.take(arr); if (!arr.length) return; }
    // datasets made of several files (an .nd file and its .STK images, an OME-Zarr folder ...) open as one
    const groups = groupFiles(arr, fromFolder ? ACCEPT_EXT : null);
    let first = null;
    for (const g of groups) {
      try {
        setLoading({ frac: 0, text: `Opening ${g.name}` });
        const entry = await openFile(g.main, g.extras, { name: g.name, paths: g.paths });
        if (entry.warning) say(entry.warning);
        data.current.files.set(entry.id, entry);
        setFiles((fs) => [...fs, { id: entry.id, name: entry.name, size: entry.size, format: entry.format, series: entry.series }]);
        if (!first) first = entry;
      } catch (e) { say(`${g.name}: ${e.message}`, 'error'); }
    }
    setLoading(null);
    if (first) activate(first.id, 0, 0);
  };

  const activate = async (id, si = 0, t = 0, det = detail) => {
    const file = data.current.files.get(id); if (!file) return;
    const s = file.series[si];
    setLoading({ frac: 0, text: `Reading ${file.name}` }); setMenu(false);
    planeReq.current.token++; planeReq.current.want = null;
    try {
      const caps = viewer.current.ctx && viewer.current.ctx.caps;
      let scale = 1, loaded = file.demo ? data.current.demoLoaded : await loadSeries(file, si, t, { detail: det, caps, onProgress: (frac, text) => setLoading({ frac, text }) });
      data.current.loaded = loaded; data.current.cache = new Map(); data.current.file = file; data.current.si = si; data.current.t = t;
      const ph = s.physical || {}, calibrated = ph.x > 0;
      const px = calibrated ? ph.x : 1, py = ph.y > 0 ? ph.y : px, pz = ph.z > 0 ? ph.z : px;
      const inf = { W: s.sizeX, H: s.sizeY, Z: s.sizeZ, C: s.sizeC, T: s.sizeT, phys: [px, py, pz], calibrated, name: file.name, format: file.format, size: file.size,
        dtype: s.dtype, bits: s.bits, objective: s.objective, series: file.series.length, si, vdims: loaded.vdims, factors: loaded.factors, pdims: loaded.pdims, channels: s.channels };
      const ch = defaultChannels(file, s, loaded);
      const v = viewer.current;
      v.setImageInfo(inf);
      let { fxy, fz } = loaded.factors;
      let ok = v.setVolumes(loaded.channels.map((c) => c.vol), loaded.vdims, [px * fxy, py * fxy, pz * fz]);
      // the graphics card refused the 3D volume (not enough graphics memory): load a lighter 3D version and try again
      while (!ok && !file.demo && scale > 0.02) {
        scale /= 3;
        setLoading({ frac: 0, text: 'Your graphics card needs a lighter 3D version. Loading it' });
        loaded = await loadSeries(file, si, t, { detail: det, caps, scale, onProgress: (frac, text) => setLoading({ frac, text }) });
        data.current.loaded = loaded;
        ok = v.setVolumes(loaded.channels.map((c) => c.vol), loaded.vdims, [px * loaded.factors.fxy, py * loaded.factors.fxy, pz * loaded.factors.fz]);
        inf.vdims = loaded.vdims; inf.factors = loaded.factors; inf.pdims = loaded.pdims;
      }
      v.setPlanes(loaded.channels.map((c) => c.mip), loaded.pdims[0], loaded.pdims[1]);
      v.setChannels(ch); setChansState(ch);
      data.current.scale = scale; setKeys([]); setKeyPick(false);
      setInfo(inf); setActive({ id, si, t }); setZ(Math.floor(s.sizeZ / 2)); setMip(true);
      const m = s.sizeZ >= 8 && ok ? '3d' : '2d';
      if (m === '3d') v.presetView('34');
      setModeState(m); v.setMode(m); v.fit();
      setLoading(null);
      ({ fxy, fz } = loaded.factors);
      if (!ok) say('Your graphics card could not hold this image in 3D. 2D shows it in full. Try closing other tabs or apps, then open it again.', 'error');
      else if (scale < 1) say(`Your graphics card did not have room for the full 3D version, so 3D shows ${loaded.vdims.join(' × ')} voxels. 2D uses every pixel.`);
      else if (fxy > 1 || fz > 1) say(`3D shows this large image at ${loaded.vdims.join(' × ')} voxels to fit the graphics memory. 2D uses every pixel. Raise Detail in the View tab for more.`);
    } catch (e) { setLoading(null); say(e.message === 'cancelled' ? 'Loading cancelled.' : `Could not read ${file.name}: ${e.message}`, 'error'); }
  };

  const openDemo = () => {
    setLoading({ frac: 0.3, text: 'Making the demo image' });
    setTimeout(() => {
      const { file, loaded } = makeDemo();
      data.current.files.set(file.id, file); data.current.demoLoaded = loaded;
      setFiles((fs) => (fs.some((f) => f.id === 'demo') ? fs : [...fs, { id: file.id, name: file.name, size: file.size, format: file.format, series: file.series }]));
      activate('demo', 0, 0);
    }, 30);
  };

  const closeFile = (id) => {
    data.current.files.delete(id);
    const rest = files.filter((f) => f.id !== id);
    setFiles(rest);
    if (active && active.id === id) {
      if (rest.length) activate(rest[0].id, 0, 0);
      else clearView();
    }
  };
  // back to the home (welcome) screen; opened files stay in the file menu so they can be opened again
  const clearView = () => { setActive(null); setInfo(null); setChansState([]); data.current.loaded = null; viewer.current.has2D = viewer.current.has3D = false; viewer.current.info = null; viewer.current.invalidate(); viewer.current.drawOverlay(); };
  // Video through the time points: load each time point into the 3D view (channels and view stay as they are),
  // then put back the time point that was open.
  const timeVideo = {
    load: async (tt) => {
      const v = viewer.current, file = data.current.file, si = data.current.si; if (!file || file.demo) return;
      const L = await loadSeries(file, si, tt, { detail, caps: v.ctx && v.ctx.caps, scale: data.current.scale || 1 });
      v.setVolumes(L.channels.map((c) => c.vol), L.vdims, v.vphys);
      if (mip || info.Z < 2) v.setPlanes(L.channels.map((c) => c.mip), L.pdims[0], L.pdims[1]);
      else { const n = L.vdims[0] * L.vdims[1], zz = Math.min(L.vdims[2] - 1, Math.floor(z / L.factors.fz)); v.setPlanes(L.channels.map((c) => c.vol.subarray(zz * n, (zz + 1) * n)), L.vdims[0], L.vdims[1]); }
    },
    restore: async () => {
      const v = viewer.current, L = data.current.loaded; if (!L) return;
      v.setVolumes(L.channels.map((c) => c.vol), L.vdims, v.vphys);
      await showPlane(z, mip);
    },
  };
  const goHome = () => { if (loading) return; setMenu(false); setDialog(null); clearView(); };

  // ------------------------------------------------------------------ planes
  // Single planes of large images are read from the file on request. Only one read runs at a time; while it runs,
  // newer requests just replace the wanted plane, so stepping quickly through the stack never piles up work.
  // Until the full-detail plane arrives, the matching plane of the 3D copy in memory is shown at once.
  // For video frames: wait for the full-detail plane, never the quick stand-in
  const showPlaneExact = async (zz) => {
    const L = data.current.loaded, v = viewer.current; if (!L) return;
    const st = planeReq.current; st.token++; st.want = null; clearTimeout(st.timer);
    const { fxy, fz, f2 } = L.factors;
    if (info.Z < 2 || (fxy === 1 && fz === 1 && f2 === 1)) { const n = L.vdims[0] * L.vdims[1]; v.setPlanes(L.channels.map((c) => c.vol.subarray(zz * n, (zz + 1) * n)), L.vdims[0], L.vdims[1]); return; }
    const key = `${zz}`; let r = data.current.cache.get(key);
    if (!r) { r = await loadPlane(data.current.file, data.current.si, data.current.t, zz, chans, v.ctx && v.ctx.caps); data.current.cache.set(key, r); if (data.current.cache.size > 24) data.current.cache.delete(data.current.cache.keys().next().value); }
    v.setPlanes(r.planes, r.pdims[0], r.pdims[1]);
  };
  const showPlane = async (zz, useMip = mip) => {
    const L = data.current.loaded, v = viewer.current; if (!L) return;
    const st = planeReq.current; st.token++; clearTimeout(st.timer);
    if (useMip || info.Z < 2) { st.want = null; v.setPlanes(L.channels.map((c) => c.mip), L.pdims[0], L.pdims[1]); return; }
    const { fxy, fz, f2 } = L.factors;
    if (fxy === 1 && fz === 1 && f2 === 1) {
      st.want = null;
      const n = L.vdims[0] * L.vdims[1];
      v.setPlanes(L.channels.map((c) => c.vol.subarray(zz * n, (zz + 1) * n)), L.vdims[0], L.vdims[1]);
      return;
    }
    const hit = data.current.cache.get(`${zz}`);
    if (hit) { st.want = null; v.setPlanes(hit.planes, hit.pdims[0], hit.pdims[1]); return; }
    // show the quick stand-in only if the full plane takes longer than a moment, so normal stepping does not flicker
    const n = L.vdims[0] * L.vdims[1], vz = Math.min(L.vdims[2] - 1, Math.floor(zz / fz)), myTok = st.token;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      if (planeReq.current.token !== myTok) return;
      v.setPlanes(L.channels.map((c) => c.vol.subarray(vz * n, (vz + 1) * n)), L.vdims[0], L.vdims[1], true, L.pdims[0], L.pdims[1]);
    }, 80);
    st.want = zz;
    if (st.busy) return;
    st.busy = true;
    try {
      while (st.want != null) {
        const want = st.want, tok = st.token; st.want = null;
        const key = `${want}`;
        let r = data.current.cache.get(key);
        if (!r) {
          r = await loadPlane(data.current.file, data.current.si, data.current.t, want, chans, v.ctx && v.ctx.caps);
          data.current.cache.set(key, r);
          if (data.current.cache.size > 24) data.current.cache.delete(data.current.cache.keys().next().value);
        }
        if (tok === planeReq.current.token) { clearTimeout(planeReq.current.timer); v.setPlanes(r.planes, r.pdims[0], r.pdims[1]); }
      }
    } catch (e) {
     
      if (e.message !== 'cancelled') say(`Could not read plane ${zz + 1}: ${e.message}`, 'error');
    } finally { st.busy = false; }
  };
  useEffect(() => { if (info) showPlane(z, mip); }, [z, mip]);

  // ------------------------------------------------------------------ keyboard, drag and drop
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest && e.target.closest('input, textarea, select')) return;
      if (e.key === 'Escape') { setDialog(null); setPicker(null); setMenu(false); return; }
      if (dialog === 'export') return;   // nothing may change the view while pictures are being made
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'h' || k === '?') openManual();
      if (!info) return;
      if (k === '1') setMode('2d'); else if (k === '2') setMode('slices'); else if (k === '3') setMode('3d');
      else if (k === 'f') viewer.current.fit();
      else if (k === 'r' && mode === '2d') viewer.current.rotate2D(e.shiftKey ? -90 : 90);
      else if (k === '+' || k === '=') viewer.current.zoomBy(1.25); else if (k === '-') viewer.current.zoomBy(0.8);
      else if (k === 'p' && info.Z > 1) setMip((m) => !m);
      else if (k === 'm' && mode === '2d') setTool(tool === 'ruler' ? null : 'ruler');
      else if (k === 'b') setOpts({ scalebar: !opts.scalebar });
      else if (k === 's') setDialog('snap'); else if (k === 'e') setDialog('export'); else if (k === 'v') setDialog('video');
      else if (e.key === 'ArrowUp' && info.Z > 1) { e.preventDefault(); setMip(false); setZ((v) => Math.min(info.Z - 1, v + 1)); }
      else if (e.key === 'ArrowDown' && info.Z > 1) { e.preventDefault(); setMip(false); setZ((v) => Math.max(0, v - 1)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // drag and drop: set up once. The overlay shows while a file is held over the page and hides
  // 250 ms after the last 'dragover' (browsers send one about every 50 ms), so it never flickers.
  const addFilesRef = useRef(null); addFilesRef.current = addFiles;
  useEffect(() => {
    let shown = false, timer = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    const hide = () => { clearTimeout(timer); if (shown) { shown = false; setDrag(false); } };
    const over = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      if (!shown) { shown = true; setDrag(true); }
      clearTimeout(timer); timer = setTimeout(hide, 250);
    };
    const drop = (e) => {
      if (!hasFiles(e)) return; e.preventDefault(); hide();
      const dt = e.dataTransfer; if (!dt) return;
      // dropped folders: open the image files inside them (the entries must be taken before any waiting)
      const entries = [...(dt.items || [])].map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
      if (!entries.some((en) => en.isDirectory)) { if (dt.files?.length) addFilesRef.current(dt.files); return; }
      filesFromEntries(entries).then((list) => {
        const ok = groupFiles(list, ACCEPT_EXT);
        if (ok.length) addFilesRef.current(list, true);
        else if (list.blocked) say('The browser did not let PixxCell look inside that folder. This happens when PixxCell is opened as a file on your computer instead of from the website. Open the folder and select the files instead (for an .nd file, select it together with its .STK files).', 'error');
        else say('No microscope image files were found in that folder.', 'error');
      });
    };
    window.addEventListener('dragenter', over); window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { clearTimeout(timer); window.removeEventListener('dragenter', over); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);

  const fullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); };
  const activeFile = files.find((f) => active && f.id === active.id);

  return (
    <div class={'app' + (panel && info ? ' withpanel' : '')}>
      <canvas class="gl" ref={canvasRef} />
      <canvas class="ov" ref={overlayRef} />
      {!info && !loading && <Welcome onOpen={() => fileInput.current.click()} onDemo={openDemo} />}

      <header class="top">
        <div class="brand glass"><button class="homebtn" onClick={goHome} title="Home"><Logo /><span class="wm">Pix<span class="xx">x</span><b>Cell</b></span></button>
          {files.length > 0 && <button class="filechip" onClick={() => setMenu(!menu)} title="Files"><Icon n="file" size={15} /><span class="fn">{activeFile ? activeFile.name : 'Files'}</span><Icon n="chevron" size={14} /></button>}
          {!files.length && <button class="btn ghost sm" onClick={() => fileInput.current.click()}><Icon n="open" size={15} /> Open</button>}
        </div>
        {menu && <FileMenu files={files} active={active} onPick={(id) => activate(id, 0, 0)} onSeries={(si) => activate(active.id, si, 0)} onClose={closeFile} onOpen={() => fileInput.current.click()} onDemo={openDemo} onDismiss={() => setMenu(false)} />}
        {info && <div class="modes glass"><Seg value={mode} onChange={setMode} options={[['2d', '2D', 'Flat view (1)'], ['slices', 'Slices', 'Three cuts through the stack (2)'], ['3d', '3D', 'Volume view (3)']]} /><Q k={mode === 'slices' ? 'slices' : 'mode3d'} text={mode === '2d' ? 'The 2D view shows one plane or the maximum projection at full resolution. Slices cuts through the stack from three sides. 3D shows the whole volume, which you can turn with the mouse.' : undefined} side="right" /></div>}
        <div class="acts glass">
          <button class="ib" title="Watch the video tutorial" onClick={() => setDialog('tutorial')}><Icon n="play" /></button>
          <button class="ib" title="Open the manual (H)" onClick={openManual}><Icon n="help" /></button>
          <button class="ib" title="Full screen" onClick={fullscreen}><Icon n="full" /></button>
          {info && <button class={'ib' + (panel ? ' on' : '')} title="Side panel" onClick={() => setPanel(!panel)}><Icon n="panel" /></button>}
        </div>
      </header>

      {info && panel && (
        <aside class="side glass">
          <div class="tabs"><Seg value={tab} onChange={setTab} options={[['channels', 'Channels'], ['view', 'View'], ['info', 'Info']]} /></div>
          <div class="scroll">
            {tab === 'channels' && <ChannelsTab sets={sets} chans={chans} mode={mode} opts={opts} update={updateChan} setChans={setChans} picker={picker} setPicker={setPicker} autoFor={(c, i) => (mode === '2d' && !mip && info.Z > 1 && viewer.current.planeData ? autoLevels(histOf(viewer.current.planeData[i])) : autoLevels(c.hist))} />}
            {tab === 'view' && <ViewTab mode={mode} opts={opts} setOpts={setOpts} detail={detail} setDetail={(d) => { setDetail(d); if (active) activate(active.id, active.si, active.t, d); }} viewer={viewer} info={info} rot={rot} />}
            {tab === 'info' && <InfoTab info={info} engine={engine} />}
          </div>
          <div class="pfoot"><Credit engine={engine} /></div>
        </aside>
      )}

      {info && (
        <footer class="bottom glass">
          {mode === '2d' && info.Z > 1 && (
            <div class="zbar">
              <button class={'chip' + (mip ? ' on' : '')} onClick={() => setMip(!mip)} title="Max projection (P)">Max</button><Q k="mip" side="right" />
              <input type="range" class="zr" min={0} max={info.Z - 1} value={z} style={{ '--p': `${(z / Math.max(1, info.Z - 1)) * 100}%` }} onInput={(e) => { setMip(false); setZ(+e.currentTarget.value); }} />
              <span class="num zl">{mip ? `all ${info.Z}` : `${z + 1} / ${info.Z}`}</span><Q k="plane" side="right" />
            </div>
          )}
          {info.T > 1 && <div class="zbar"><span class="lbl">T</span><input type="range" class="zr" min={0} max={info.T - 1} value={active.t} onChange={(e) => activate(active.id, active.si, +e.currentTarget.value)} /><span class="num zl">{active.t + 1} / {info.T}</span><Q k="time" side="right" /></div>}
          <div class="tools">
            <button class="ib" title="Fit (F)" onClick={() => viewer.current.fit()}><Icon n="fit" /></button>
            {mode === '2d' && <button class="ib" title="Turn right 90° (R). Shift + R turns left. Shift + drag turns freely." onClick={() => viewer.current.rotate2D(90)}><Icon n="rotr" /></button>}
            {mode === '2d' && <button class={'ib' + (tool === 'ruler' ? ' on' : '')} title="Measure distance (M)" onClick={() => setTool(tool === 'ruler' ? null : 'ruler')}><Icon n="ruler" /></button>}
            {mode === '2d' && measures > 0 && <button class="ib" title="Clear measurements" onClick={() => { viewer.current.clearMeasures(); setMeasures(0); }}><Icon n="trash" /></button>}
            <button class={'ib' + (opts.scalebar ? ' on' : '')} title="Scale bar (B)" onClick={() => setOpts({ scalebar: !opts.scalebar })}><Icon n="scalebar" /></button>
            <span class="sep" />
            <button class="ib accent" title="Save picture (S)" onClick={() => setDialog('snap')}><Icon n="camera" /></button>
            <button class="ib accent" title="Record video (V)" onClick={() => setDialog('video')}><Icon n="video" /></button>
            <button class="exportbtn" title="Export images: each channel and every combination (E)" onClick={() => setDialog('export')}><Icon n="export" size={16} /><span>Export</span></button>
          </div>
        </footer>
      )}

      {info && <Readout hover={hover} info={info} chans={chans} z={mip ? null : z} mode={mode} cursor={cursor} viewer={viewer} />}
      {!(info && panel) && <div class="credit"><Credit engine={engine} /></div>}

      {loading && <div class="loadwrap"><Progress frac={loading.frac} text={loading.text} onCancel={/^Reading|lighter/.test(loading.text || '') ? cancelLoads : null} /></div>}
      {drag && <div class="dropov"><div class="dropcard glass"><Icon n="open" size={40} /><div>Drop to open</div><small>Files stay on your computer</small></div></div>}
      {toast && <div class={'toast glass ' + toast.kind} onClick={() => setToast(null)}>{toast.msg}</div>}
      {dialog === 'tutorial' && <TutorialDialog onClose={() => setDialog(null)} />}
      {dialog === 'snap' && info && <SnapDialog viewer={viewer} info={info} mode={mode} onClose={() => setDialog(null)} say={say} />}
      {dialog === 'export' && info && <ExportDialog viewer={viewer} info={info} mode={mode} mip={mip} z={z} t={active.t} chans={chans} stem={stem} showPlane={showPlane} showPlaneExact={showPlaneExact} onClose={() => setDialog(null)} say={say} Modal={Modal} />}
      {dialog === 'video' && info && <VideoDialog viewer={viewer} info={info} mode={mode} mip={mip} showPlane={showPlane} showPlaneExact={showPlaneExact} z={z} onClose={() => setDialog(null)} say={say}
        keys={keys} saved={videoSaved} timeVideo={timeVideo} onPickViews={() => { setDialog(null); setKeyPick(true); }} />}
      {keyPick && info && <KeyBar viewer={viewer} mode={mode} keys={keys} setKeys={setKeys} onDone={() => { setKeyPick(false); setDialog('video'); }} />}
      <input ref={fileInput} type="file" multiple accept={ACCEPT} style={{ display: 'none' }} onChange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ''; }} />
    </div>
  );
}

function Credit({ engine }) {
  return <>
    <span class={'eng' + (engine.gpu ? '' : ' cpu')} title={`Drawing with: ${engine.name}. Textures: ${engine.fmt}.`}><i />{engine.gpu ? 'GPU' : 'CPU'} · {engine.name}</span>
    <a href={SITE} target="_blank" rel="noopener">Designed by Tirtha Das Banerjee</a>
    <a href="https://github.com/tdblab/pixxcell/blob/main/LICENSE" target="_blank" rel="noopener" title="Free software under the GNU General Public License, version 3 or later">GPL v3</a>
    <LegalLink Modal={Modal} />
  </>;
}

// ------------------------------------------------------------------ welcome screen
function Welcome({ onOpen, onDemo }) {
  return (
    <div class="welcome">
      <div class="wcard">
        <div class="wlogo"><Logo size={64} /></div>
        <h1>Pix<span class="xx">x</span><b>Cell</b> <span class="wv">Viewer</span></h1>
        <p class="wsub">See your microscope images in 2D and 3D, right in the browser.</p>
        <div class="wdrop" onClick={onOpen} role="button" tabIndex={0}>
          <Icon n="open" size={30} />
          <div class="wd1">Drop microscopy images here</div>
          <div class="wd2">or click to choose files</div>
        </div>
        <div class="wbtns"><button class="btn primary" onClick={onOpen}><Icon n="open" size={16} /> Open files</button><button class="btn ghost" onClick={onDemo}><Icon n="spark" size={16} /> Try the demo</button></div>
        <div class="wbadges">
          <span><b>Private.</b> Your files never leave your computer.</span>
          <span><b>Works everywhere.</b> Chrome, Edge, Firefox and Safari on Windows, Mac, Linux and tablets, with any graphics card or none.</span>
        </div>
        <div class="wfmt">{SUPPORTED.map((s) => s.label).join(' · ')}</div>
      </div>
    </div>
  );
}

function FileMenu({ files, active, onPick, onSeries, onClose, onOpen, onDemo, onDismiss }) {
  const ref = useRef(null);
  useEffect(() => { const h = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('.filechip')) onDismiss(); }; window.addEventListener('pointerdown', h); return () => window.removeEventListener('pointerdown', h); }, []);
  const cur = files.find((f) => active && f.id === active.id);
  return (
    <div class="fmenu glass" ref={ref}>
      {files.map((f) => (
        <div key={f.id} class={'fitem' + (active && f.id === active.id ? ' on' : '')}>
          <button class="fname" onClick={() => onPick(f.id)}><Icon n="file" size={15} /><span>{f.name}</span><small>{f.format}</small></button>
          <button class="ib sm" title="Close this file" onClick={() => onClose(f.id)}><Icon n="close" size={14} /></button>
        </div>
      ))}
      {cur && cur.series.length > 1 && (
        <div class="fseries"><span>Series <Q k="series" side="right" /></span>
          <select value={active.si} onChange={(e) => onSeries(+e.currentTarget.value)}>{cur.series.map((s, i) => <option key={i} value={i}>{i + 1}. {s.name || `Series ${i + 1}`} ({s.sizeX}×{s.sizeY}{s.sizeZ > 1 ? `×${s.sizeZ}` : ''})</option>)}</select>
        </div>
      )}
      <div class="fbtns"><button class="btn ghost sm" onClick={onOpen}><Icon n="open" size={14} /> Open more</button><button class="btn ghost sm" onClick={onDemo}><Icon n="spark" size={14} /> Demo</button></div>
    </div>
  );
}

// ------------------------------------------------------------------ side panel tabs
function ChannelsTab({ sets, chans, mode, opts, update, setChans, picker, setPicker, autoFor }) {
  const showOpacity = mode === '3d' && opts.mode3d > 0;
  return (
    <div class="chs">
      <div class="chhead"><span>{chans.length} channel{chans.length === 1 ? '' : 's'}<Q k="names" /></span>
        <button class="btn ghost sm" onClick={() => setChans(chans.map((c, i) => ({ ...c, ...autoFor(c, i) })))}><Icon n="auto" size={14} /> Auto all</button><Q k="autoAll" />
      </div>
      <SettingsBar S={sets} />
      {chans.map((c, i) => {
        const max = Math.max(dataMax(c.hist), c.white, 0.002);
        return (
          <div key={i} class={'chcard' + (c.visible ? '' : ' off')}>
            <div class="chtop">
              <button class="ib sm" title={c.visible ? 'Hide' : 'Show'} onClick={() => update(i, { visible: !c.visible })}><Icon n={c.visible ? 'eye' : 'eyeOff'} size={16} /></button>
              <button class="dot" title="Color" style={{ background: c.lut ? 'linear-gradient(135deg,#000,#ff8a00,#fff)' : c.color, boxShadow: c.lut ? 'none' : `0 0 10px ${c.color}88` }} onClick={() => setPicker(picker === i ? null : i)} />
              <input class="chname" value={c.name} onChange={(e) => update(i, { name: e.currentTarget.value })} title="Rename" />
              <button class="btn ghost xs" title="Automatic contrast" onClick={() => update(i, autoFor(c, i))}>Auto</button><Q k="auto" />
            </div>
            {picker === i && <ColorPicker ch={c} onPick={(p) => update(i, p)} onClose={() => setPicker(null)} />}
            <div class="hrow"><Histogram ch={c} max={max} onLevels={(b, w) => update(i, { black: b, white: w })} /><Q k="histogram" /></div>
            <div class="lv">
              <label>Black <input class="num" type="number" value={Math.round(toRaw(c, c.black) * 1000) / 1000} onChange={(e) => update(i, { black: Math.min(c.white - 1e-4, Math.max(0, fromRaw(c, +e.currentTarget.value))) })} /></label><Q k="black" />
              <label>White <input class="num" type="number" value={Math.round(toRaw(c, c.white) * 1000) / 1000} onChange={(e) => update(i, { white: Math.max(c.black + 1e-4, Math.min(1, fromRaw(c, +e.currentTarget.value))) })} /></label><Q k="white" />
            </div>
            <div class="lrow"><span>Gamma</span><Slider value={c.gamma} min={0.2} max={3} step={0.05} onChange={(v) => update(i, { gamma: v })} fmt={(v) => v.toFixed(2)} /><Q k="gamma" /></div>
            {showOpacity && <div class="lrow"><span>Opacity</span><Slider value={c.opacity} min={0.02} max={1} step={0.01} onChange={(v) => update(i, { opacity: v })} fmt={(v) => v.toFixed(2)} /><Q k="opacity" /></div>}
          </div>
        );
      })}
    </div>
  );
}

function ViewTab({ mode, opts, setOpts, detail, setDetail, viewer, info, rot }) {
  return (
    <div class="viewtab">
      <Row label="Background" k="bg"><Seg small value={opts.bg} onChange={(v) => setOpts({ bg: v })} options={[['black', 'Black'], ['gray', 'Grey'], ['white', 'White']]} /></Row>
      {mode === '2d' && <>
        <Row label="Smooth pixels" k="smooth"><Toggle on={opts.smooth} onChange={(v) => setOpts({ smooth: v })} /></Row>
        <Row label="Mix channels" k="blend2d"><Seg small value={opts.blend} onChange={(v) => setOpts({ blend: v })} options={[['add', 'Add'], ['max', 'Brightest']]} /></Row>
        <Row label="Turn" k="rotate"><Slider value={Math.round(rot.a * 180 / Math.PI)} min={-180} max={180} step={1} fmt={(v) => `${v}°`} onChange={(v) => viewer.current.setRot2D({ a: v * Math.PI / 180 })} /></Row>
        <div class="rotbtns">
          <button class="btn ghost xs" title="Turn left 90° (Shift + R)" onClick={() => viewer.current.rotate2D(-90)}><Icon n="rotl" size={14} /> 90°</button>
          <button class="btn ghost xs" title="Turn right 90° (R)" onClick={() => viewer.current.rotate2D(90)}><Icon n="rotr" size={14} /> 90°</button>
          <button class={'btn ghost xs' + (rot.fx < 0 ? ' on' : '')} title="Mirror left to right" onClick={() => viewer.current.flip2D('h')}><Icon n="fliph" size={14} /> Flip</button>
          <button class={'btn ghost xs' + (rot.fy < 0 ? ' on' : '')} title="Mirror top to bottom" onClick={() => viewer.current.flip2D('v')}><Icon n="flipv" size={14} /> Flip</button>
          <button class="btn ghost xs" title="Back to the original orientation" disabled={!rot.a && rot.fx > 0 && rot.fy > 0} onClick={() => viewer.current.resetRot2D()}>Reset</button>
        </div>
      </>}
      {(mode === '3d' || mode === 'slices') && <>
        {mode === '3d' && <>
          <div class="sect">3D rendering</div>
          <Row label="Mode" k="mode3d" wide><Seg value={opts.mode3d} onChange={(v) => setOpts({ mode3d: v })} options={[[0, 'Max intensity'], [1, 'Blend'], [2, 'Shaded']]} /></Row>
          {opts.mode3d > 0 && <Row label="See-through below" k="cut"><Slider value={opts.cut} min={0} max={0.8} step={0.01} onChange={(v) => setOpts({ cut: v })} fmt={(v) => `${Math.round(v * 100)}%`} /></Row>}
          <Row label="Quality" k="quality"><Seg small value={opts.quality} onChange={(v) => setOpts({ quality: v })} options={[['fast', 'Fast'], ['balanced', 'Balanced'], ['best', 'Best']]} /></Row>
          <Row label="Brightness" k="brightness"><Slider value={opts.brightness} min={0.2} max={4} step={0.05} onChange={(v) => setOpts({ brightness: v })} fmt={(v) => v.toFixed(2)} /></Row>
          <Row label="Projection" k="ortho"><Seg small value={opts.ortho ? 'o' : 'p'} onChange={(v) => setOpts({ ortho: v === 'o' })} options={[['p', 'Perspective'], ['o', 'Orthographic']]} /></Row>
          <Row label="Outline box" k="box"><Toggle on={opts.box} onChange={(v) => setOpts({ box: v })} /></Row>
          <Row label="Views" k="views" wide><div class="vbtns">{[['xy', 'Top'], ['xz', 'Front'], ['yz', 'Side'], ['34', '3D']].map(([k, l]) => <button key={k} class="btn ghost xs" onClick={() => viewer.current.presetView(k)}>{l}</button>)}</div></Row>
        </>}
        <Row label="Z stretch" k="zscale"><Slider value={opts.zScale} min={0.2} max={6} step={0.05} onChange={(v) => setOpts({ zScale: v })} fmt={(v) => `${v.toFixed(2)}×`} /></Row>
        {mode === '3d' && <>
          <div class="sect">Crop <Q k="crop" /></div>
          {['X', 'Y', 'Z'].map((a, k) => <Range2 key={a} label={a} lo={opts.clipMin[k]} hi={opts.clipMax[k]} onChange={(lo, hi) => { const mn = [...opts.clipMin], mx = [...opts.clipMax]; mn[k] = lo; mx[k] = hi; setOpts({ clipMin: mn, clipMax: mx }); }} />)}
          <button class="btn ghost xs" onClick={() => setOpts({ clipMin: [0, 0, 0], clipMax: [1, 1, 1] })}>Reset crop</button>
        </>}
        <div class="sect">Data for 3D and slices</div>
        <Row label="Detail" k="detail"><Seg small value={detail} onChange={setDetail} options={[['standard', 'Standard'], ['high', 'High'], ['ultra', 'Ultra']]} /></Row>
        <div class="note">Loaded: {info.vdims.join(' × ')} voxels{info.factors.fxy > 1 || info.factors.fz > 1 ? ` (1/${info.factors.fxy} in XY${info.factors.fz > 1 ? `, 1/${info.factors.fz} in Z` : ''} of the file)` : ' (every voxel of the file)'}.</div>
      </>}
    </div>
  );
}

function InfoTab({ info, engine }) {
  const um = (v) => (info.calibrated ? `${+v.toPrecision(4)} µm` : 'not in file');
  const rows = [
    ['File', info.name], ['Format', info.format], ['File size', `${(info.size / 2 ** 20).toFixed(1)} MB`],
    ['Image size', `${info.W} × ${info.H} pixels${info.Z > 1 ? `, ${info.Z} planes` : ''}${info.T > 1 ? `, ${info.T} time points` : ''}`],
    ['Channels', `${info.C}`], ['Data type', `${info.dtype}${info.bits ? ` (${info.bits}-bit)` : ''}`],
    ['Pixel size', info.calibrated ? `${um(info.phys[0])} × ${um(info.phys[1])}` : 'not in file (shown in pixels)'],
    ...(info.Z > 1 ? [['Plane spacing (Z)', um(info.phys[2])]] : []),
    ...(info.calibrated ? [['Field of view', `${fmtUm(info.W * info.phys[0])} × ${fmtUm(info.H * info.phys[1])}${info.Z > 1 ? ` × ${fmtUm(info.Z * info.phys[2])}` : ''}`]] : []),
    ...(info.objective ? [['Objective', [info.objective.magnification && `${info.objective.magnification}×`, info.objective.na && `NA ${info.objective.na}`, info.objective.immersion].filter(Boolean).join(' ') || '–']] : []),
    ...(info.series > 1 ? [['Series', `${info.si + 1} of ${info.series}`]] : []),
    ['3D data loaded', `${info.vdims.join(' × ')} voxels`],
    ['Drawn by', engine.name], ['Texture precision', engine.fmt],
  ];
  return (
    <div class="infotab">
      {rows.map(([k, v]) => <div key={k} class="irow"><span>{k}</span><b>{v}</b></div>)}
      {info.channels && info.channels.some((c) => c.excitation || c.emission) && <>
        <div class="sect">Channels in the file</div>
        {info.channels.map((c, i) => <div key={i} class="irow"><span>{i + 1}. {c.name || '–'}</span><b>{[c.excitation && `ex ${Math.round(c.excitation)} nm`, c.emission && `em ${Math.round(c.emission)} nm`].filter(Boolean).join(' · ') || '–'}</b></div>)}
      </>}
    </div>
  );
}

function Readout({ hover, info, chans, z, mode, cursor, viewer }) {
  const v = viewer.current;
  if (mode === 'slices') {
    const p = cursor.map((c, k) => (k === 0 ? c * info.W : k === 1 ? c * info.H : c * info.Z));
    return <div class="readout glass num">x {Math.floor(p[0])} · y {Math.floor(p[1])} · z {Math.min(info.Z, Math.floor(p[2]) + 1)}/{info.Z}{info.calibrated ? `  |  ${fmtUm(p[0] * info.phys[0])}, ${fmtUm(p[1] * info.phys[1])}, ${fmtUm(p[2] * info.phys[2])}` : ''}</div>;
  }
  if (mode !== '2d' || !hover) return <div class="readout glass num dim">{mode === '3d' ? 'Drag to turn · scroll to zoom · right-drag to move' : 'Point at the image to see values · Shift + drag to turn'}</div>;
  const f = info.W / (v.pW || info.W), x = hover.x * f, y = hover.y * f;
  return (
    <div class="readout glass num">
      x {Math.floor(x)} · y {Math.floor(y)}{z != null && info.Z > 1 ? ` · z ${z + 1}` : ''}{info.calibrated ? `  |  ${fmtUm(x * info.phys[0])}, ${fmtUm(y * info.phys[1])}` : ''}
      <span class="vals">{chans.map((c, i) => c.visible && <span key={i}><i style={{ background: c.lut ? '#ccc' : c.color }} />{fmtRaw(toRaw(c, hover.values[i] / 65535))}</span>)}</span>
    </div>
  );
}

// ------------------------------------------------------------------ snapshot
function SnapDialog({ viewer, info, mode, onClose, say }) {
  const v = viewer.current, IR = v.innerRect(), cw = IR.w, chh = IR.h;
  const [fmt, setFmt] = useState('png');
  const [size, setSize] = useState('4k');
  const [jq, setJq] = useState(0.92);
  const [sb, setSb] = useState(info.calibrated);
  const [legend, setLegend] = useState(false);
  const [box, setBox] = useState(!!v.opts.box);
  const [busy, setBusy] = useState(null);
  const dims = useMemo(() => {
    if (size === 'native' && mode === '2d') { const [bw, bh] = v.rotBox(v.pW, v.pH), k = Math.min(1, 7680 / Math.max(bw, bh)); return [Math.round(bw * k), Math.round(bh * k)]; }
    if (mode === '2d') {   // the image's own shape
      const side = Math.max(cw, chh);
      return v.frameSize(Math.round(Math.min(7680, { screen: side, x2: side * 2, '4k': 3840, '8k': 7680 }[size] || side)));
    }
    const w = { screen: cw, x2: cw * 2, '4k': 3840, '8k': 7680 }[size] || cw;
    const W = Math.min(7680, Math.round(w)); return [W, Math.round(W * chh / cw)];
  }, [size, mode]);
  const save = async () => {
    setBusy({ frac: 0, text: 'Rendering' });
    await new Promise((r) => setTimeout(r, 30));
    try {
      const [W, H] = dims;
      const cv = v.renderImage(W, H, { scalebar: sb, legend, box, native: size === 'native', shaped: mode === '2d', own: true, quality: 'best', onProgress: (f) => setBusy({ frac: f * 0.9, text: 'Rendering' }) });
      setBusy({ frac: 0.92, text: 'Saving' });
      let blob;
      if (fmt === 'png') blob = await canvasToBlob(cv, 'image/png');
      else if (fmt === 'jpg') blob = await canvasToBlob(cv, 'image/jpeg', jq);
      else {
        const px = cv.getContext('2d').getImageData(0, 0, W, H).data;
        const umpp = info.calibrated && mode === '2d' && size === 'native' ? v.umPerPixel2D() * v.rotBox(v.pW, v.pH)[0] / W : null;
        blob = fmt === 'tif' ? encodeTIFF(px, W, H, { pixelUm: umpp, description: `PixxCell ${mode} view of ${info.name}` }) : encodeBMP(px, W, H);
      }
      download(blob, `${stem(info.name)}_${mode}_${W}x${H}.${fmt}`);
      say(`Saved ${W} × ${H} ${fmt.toUpperCase()} (${(blob.size / 2 ** 20).toFixed(1)} MB).`);
      onClose();
    } catch (e) { say(`Could not save the picture: ${e.message}`, 'error'); setBusy(null); }
  };
  return (
    <Modal title="Save picture" icon="camera" onClose={onClose}>
      <Row label="Format" k="format" wide><Seg value={fmt} onChange={setFmt} options={[['png', 'PNG'], ['jpg', 'JPEG'], ['tif', 'TIFF'], ['bmp', 'BMP']]} /></Row>
      {fmt === 'jpg' && <Row label="JPEG quality"><Slider value={jq} min={0.5} max={1} step={0.01} onChange={setJq} fmt={(x) => `${Math.round(x * 100)}%`} /></Row>}
      <Row label="Size" k="size" wide><Seg value={size} onChange={setSize} options={[['screen', 'Screen'], ['x2', '2×'], ['4k', '4K'], ['8k', '8K'], ...(mode === '2d' ? [['native', 'Original pixels']] : [])]} /></Row>
      <div class="note num">{dims[0]} × {dims[1]} pixels · about {Math.max(1, Math.round(dims[0] * dims[1] * (fmt === 'jpg' ? 0.4 : 3) / 2 ** 20))} MB</div>
      <Row label="Scale bar" k="scalebar"><Toggle on={sb && info.calibrated} onChange={(x) => (info.calibrated ? setSb(x) : say('This file has no pixel size, so no scale bar can be drawn.'))} /></Row>
      <Row label="Channel names" k="legend"><Toggle on={legend} onChange={setLegend} /></Row>
      {mode === '3d' && <Row label="Outline box" k="box"><Toggle on={box} onChange={setBox} /></Row>}
      {busy ? <Progress frac={busy.frac} text={busy.text} /> : <div class="mbtns"><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" onClick={save}><Icon n="camera" size={16} /> Save</button></div>}
    </Modal>
  );
}

// ------------------------------------------------------------------ video
function VideoDialog({ viewer, info, mode, mip, showPlane, showPlaneExact, z, onClose, say, keys, onPickViews, saved, timeVideo }) {
  const v = viewer.current;
  const can3d = mode === '3d', canZ = info.Z > 1;
  const presets = [...(can3d ? VIDEO_PRESETS : []), ...(canZ && !can3d ? [{ id: 'zsweep', name: 'Walk through the planes', hint: 'Shows every plane of the stack in turn, from the first to the last and back.' }] : []),
    { id: 'still', name: 'No movement', hint: 'The view stays as it is now. Good with the channel styles below.' },
    ...(can3d ? [{ id: 'keys', name: 'My own path', hint: 'Set a few views yourself; the video moves smoothly from one to the next.' }] : [])];
  const orig = v.chans;
  const init = saved.current && saved.current.file === info.name && saved.current.mode === mode ? saved.current.o : null;
  const [o, setO] = useState(() => init || {
    preset: presets[0].id, dur: 8, fps: 30, res: '1080', shape: '16:9', legend: true, title: '', output: 'video', turns: 1, dir: 1, loop: false,
    style: 'all', stepDur: 2, back: false, time: false, stamp: true, sb: true, box: !!v.opts.box,
    order: orig.map((c, i) => ({ i, on: !!c.visible })),
  });
  const set = (p) => setO((x) => { const n = { ...x, ...p }; saved.current = { file: info.name, mode, o: n }; return n; });
  const [busy, setBusy] = useState(null);
  const cancel = useRef(false);
  const periodic = ['turntable', 'tumble', 'rock', 'orbit'].includes(o.preset) || (o.preset === 'keys' && o.back);
  const turnable = ['turntable', 'tumble', 'rock', 'orbit', 'zoomspin', 'reveal'].includes(o.preset);
  const chosen = o.order.filter((x) => x.on).map((x) => x.i);
  const steps = channelSteps(o.style, chosen);
  const timed = o.style !== 'all' && o.style !== 'grid' && steps.length > 1;
  const length = timed ? steps.length * o.stepDur : o.dur;
  const gif = o.output === 'gif';
  const fps = gif ? Math.min(o.fps, 20) : o.fps;
  const short = gif ? Math.min(+o.res, 720) : +o.res;
  const [W, H] = frameSize(o.shape, short);
  const canTime = info.T > 1 && o.preset !== 'zsweep';
  const useTime = canTime && o.time;
  const keyCount = keys.length;
  const move = (k, d) => { const a = [...o.order], j = k + d; if (j < 0 || j >= a.length) return; [a[k], a[j]] = [a[j], a[k]]; set({ order: a }); };
  const nm = (i) => orig[i].name || `Channel ${i + 1}`;

  if (!presets.length) return null;
  const run = async () => {
    if (!chosen.length) { say('Pick at least one channel for the video.'); return; }
    if (o.preset === 'keys' && keyCount < 2) { say('Set at least two views for your own path.'); return; }
    cancel.current = false;
    const frames = Math.max(1, Math.round(length * fps)), base = v.cam.clone(), t0 = performance.now();
    const plain = o.style === 'all' && chosen.length === orig.filter((c) => c.visible).length && chosen.every((i) => orig[i].visible);
    const k = Math.max(1, Math.min(W, H) / 900);
    let out2 = null; const canvas = () => { if (!out2) { out2 = document.createElement('canvas'); out2.width = W; out2.height = H; } return out2; };
    let tLoaded = -1;
    setBusy({ frac: 0, text: 'Starting' });
    const draw = (cam, setIdx, w, h, legend, sb) => {
      if (!plain || setIdx !== null) v.chans = chansWith(orig, setIdx === null ? chosen : setIdx);
      try { return v.renderImage(w, h, { cam, scalebar: sb, legend, box: can3d ? o.box !== false : null, quality: 'balanced' }); } finally { v.chans = orig; }
    };
    const label = (cx, text, color, x, y, size, align = 'left') => {
      cx.save(); cx.font = `600 ${Math.round(size)}px system-ui, -apple-system, Segoe UI, sans-serif`; cx.textAlign = align; cx.textBaseline = 'middle';
      cx.shadowColor = 'rgba(0,0,0,0.85)'; cx.shadowBlur = 4 * k; cx.fillStyle = color; cx.fillText(text, x, y); cx.restore();
    };
    try {
      const out = await recordVideo({
        W, H, fps, frames, output: gif ? 'gif' : o.output === 'png' ? 'png' : 'video', loop: true, stem: stem(info.name), isCancelled: () => cancel.current,
        frame: async (i) => {
          const u = periodic && o.loop ? i / frames : frames > 1 ? i / (frames - 1) : 0;
          const sb = o.preset === 'zsweep' ? info.calibrated : (!can3d && o.sb && info.calibrated);
          if (o.preset === 'zsweep') await showPlaneExact(Math.round((u < 0.5 ? u * 2 : (1 - u) * 2) * (info.Z - 1)));
          if (useTime) { const tp = Math.min(info.T - 1, Math.floor(i / frames * info.T)); if (tp !== tLoaded) { await timeVideo.load(tp); tLoaded = tp; } }
          const cam = !can3d ? null : o.preset === 'keys' ? keyCamera(keys, u, base, o.back) : presetCamera(o.preset, base, u, { turns: o.turns, dir: o.dir });
          let img;
          if (o.style === 'grid' && chosen.length > 1) {
            const L = gridLayout(chosen.length + 1, W, H), cv = canvas(), cx = cv.getContext('2d');
            cx.fillStyle = '#000'; cx.fillRect(0, 0, W, H);
            const kk = Math.max(1, Math.min(L.tw, L.th) / 600);
            [...chosen.map((c) => [c]), null].forEach((s, n) => {
              const cell = L.cells[n]; cx.drawImage(draw(cam, s || chosen, L.tw, L.th, false, false), cell.x, cell.y);
              const c0 = s && orig[s[0]];
              label(cx, s ? nm(s[0]) : 'Merged', s ? (c0.lut ? '#ffffff' : c0.color) : '#ffffff', cell.x + 16 * kk, cell.y + 22 * kk, 20 * kk);
            });
            img = cv;
          } else if (timed) {
            const st = stepAt(i / fps, o.stepDur, steps.length);
            const A = draw(cam, steps[st.a], W, H, o.legend, sb);
            if (st.mix > 0) {
              const cv = canvas(), cx = cv.getContext('2d');
              cx.globalAlpha = 1; cx.drawImage(A, 0, 0);
              cx.globalAlpha = st.mix; cx.drawImage(draw(cam, steps[st.b], W, H, o.legend, sb), 0, 0); cx.globalAlpha = 1;
              img = cv;
            } else img = A;
          } else img = draw(cam, plain ? null : chosen, W, H, o.legend, sb);
          if (o.title.trim() || useTime) {
            const cv = canvas(), cx = cv.getContext('2d');
            if (img !== cv) cx.drawImage(img, 0, 0);
            if (o.title.trim()) label(cx, o.title.trim(), '#ffffff', W / 2, H - 34 * k, 26 * k, 'center');
            if (useTime && o.stamp) label(cx, `Time point ${Math.min(info.T, Math.floor(i / frames * info.T) + 1)} / ${info.T}`, '#ffffff', W - 26 * k, 26 * k, 20 * k, 'right');
            img = cv;
          }
          return img;
        },
        onProgress: (f) => { const el = (performance.now() - t0) / 1000, left = f > 0.02 ? el / f - el : null; setBusy({ frac: f, text: `Frame ${Math.round(f * frames)} of ${frames}${left != null ? ` · about ${left > 90 ? `${Math.round(left / 60)} min` : `${Math.round(left)} s`} left` : ''}` }); },
      });
      if (o.preset === 'zsweep') await showPlane(z, mip);
      if (useTime) await timeVideo.restore();
      v.invalidate();
      if (!out) { setBusy(null); say('Recording cancelled.'); return; }
      const what = o.style === 'all' ? '' : `_${o.style}`;
      download(out.blob, `${stem(info.name)}_${o.preset}${what}_${Math.min(W, H)}p.${out.ext}`);
      const kind = out.ext === 'zip' ? `${frames} PNG frames (ZIP)` : `${out.ext.toUpperCase()} ${out.ext === 'gif' ? 'animation' : 'video'}`;
      say(`Saved ${kind}, ${W} × ${H}, ${+length.toFixed(1)} s (${(out.blob.size / 2 ** 20).toFixed(1)} MB).`);
      onClose();
    } catch (e) {
      v.chans = orig; if (useTime) await timeVideo.restore().catch(() => {});
      v.invalidate(); setBusy(null); say(`Could not make the video: ${e.message}`, 'error');
    }
  };
  return (
    <Modal title="Record video" icon="video" onClose={() => { cancel.current = true; onClose(); }} wide>
      <div class="vsec">Camera</div>
      <div class="presets">
        {presets.map((p) => (
          <button key={p.id} class={'preset' + (o.preset === p.id ? ' on' : '')} onClick={() => set({ preset: p.id })}>
            <PresetIcon id={p.id} /><b>{p.name}</b><small>{p.hint}</small>
          </button>
        ))}
      </div>
      {turnable && <div class="vopts">
        <Row label={o.preset === 'rock' ? 'Swings' : 'Turns'} k="turns"><Seg small value={o.turns} onChange={(x) => set({ turns: x })} options={[[0.5, '½'], [1, '1'], [2, '2'], [3, '3']]} /></Row>
        <Row label="Direction" k="vdir"><Seg small value={o.dir} onChange={(x) => set({ dir: x })} options={[[1, '↻'], [-1, '↺']]} /></Row>
      </div>}
      {o.preset === 'keys' && <div class="keys">
        <div class="keyrow">{keys.length ? keys.map((kf, n) => <div class="keyth" key={n}><img src={kf.thumb} alt="" /><span>{n + 1}</span></div>) : <span class="note">No views yet.</span>}</div>
        <div class="vopts">
          <div class="row"><div class="rowc"><button class="btn ghost" onClick={onPickViews}><Icon n="video" size={15} /> {keys.length ? 'Change views' : 'Set views'}</button></div></div>
          <Row label="Back to the first view" k="vback"><Toggle on={o.back} onChange={(x) => set({ back: x })} /></Row>
        </div>
      </div>}
      <div class="vsec">Channels</div>
      <div class="presets small">
        {CHANNEL_STYLES.map((p) => (
          <button key={p.id} class={'preset' + (o.style === p.id ? ' on' : '')} onClick={() => set({ style: p.id })}><b>{p.name}</b><small>{p.hint}</small></button>
        ))}
      </div>
      <div class="corder">
        {o.order.map((x, n) => (
          <div class="crow" key={x.i}>
            <button class={'tick' + (x.on ? ' on' : '')} role="checkbox" aria-checked={x.on} onClick={() => set({ order: o.order.map((y) => (y.i === x.i ? { ...y, on: !y.on } : y)) })} />
            <span class="cdot" style={{ background: orig[x.i].lut ? '#fff' : orig[x.i].color }} />
            <span class="cname">{nm(x.i)}</span>
            <button class="ib sm" title="Earlier" disabled={n === 0} onClick={() => move(n, -1)}>▲</button>
            <button class="ib sm" title="Later" disabled={n === o.order.length - 1} onClick={() => move(n, 1)}>▼</button>
          </div>
        ))}
      </div>
      <div class="vopts">
        {timed ? <Row label="Time per step" k="steptime"><Slider value={o.stepDur} min={1} max={8} step={0.5} onChange={(x) => set({ stepDur: x })} fmt={(x) => `${x} s`} /></Row>
          : <Row label="Length" k="duration"><Slider value={o.dur} min={3} max={30} step={1} onChange={(x) => set({ dur: x })} fmt={(x) => `${x} s`} /></Row>}
        <Row label="Channel names" k="legend"><Toggle on={o.legend} onChange={(x) => set({ legend: x })} /></Row>
        {can3d && <Row label="Outline box" k="box"><Toggle on={o.box !== false} onChange={(x) => set({ box: x })} /></Row>}
        <Row label="Title" k="vtitle"><input class="txt" type="text" maxLength={80} placeholder="Optional" value={o.title} onInput={(e) => set({ title: e.currentTarget.value })} /></Row>
        {!can3d && o.preset !== 'zsweep' && info.calibrated && <Row label="Scale bar" k="scalebar"><Toggle on={o.sb} onChange={(x) => set({ sb: x })} /></Row>}
        {canTime && <Row label="Play through time" k="timelapse"><Toggle on={o.time} onChange={(x) => set({ time: x })} /></Row>}
        {useTime && <Row label="Time stamp" k="tstamp"><Toggle on={o.stamp} onChange={(x) => set({ stamp: x })} /></Row>}
      </div>
      <div class="vsec">Output</div>
      <div class="vopts">
        <Row label="Save as" k="vformat"><Seg small value={o.output} onChange={(x) => set(x === 'gif' ? { output: x, loop: true, fps: Math.min(o.fps, 15), res: '480' } : { output: x, res: +o.res < 1080 ? '1080' : o.res, fps: o.fps < 24 ? 30 : o.fps })} options={[['video', 'Video'], ['gif', 'GIF'], ['png', 'PNG frames']]} /></Row>
        <Row label="Shape" k="vshape"><Seg small value={o.shape} onChange={(x) => set({ shape: x })} options={SHAPES} /></Row>
        <Row label="Size" k="vres"><Seg small value={o.res} onChange={(x) => set({ res: x })} options={gif ? [['360', '360p'], ['480', '480p'], ['720', '720p']] : [['1080', '1080p'], ['1440', '1440p'], ['2160', '4K']]} /></Row>
        <Row label="Frames per second" k="fps"><Seg small value={o.fps} onChange={(x) => set({ fps: x })} options={gif ? [[10, '10'], [15, '15'], [20, '20']] : [[24, '24'], [30, '30'], [60, '60']]} /></Row>
        {periodic && <Row label="Seamless loop" k="vloop"><Toggle on={o.loop} onChange={(x) => set({ loop: x })} /></Row>}
      </div>
      <div class="note num">{W} × {H} pixels · {+length.toFixed(1)} s · {Math.max(1, Math.round(length * fps))} frames</div>
      {busy ? <Progress frac={busy.frac} text={busy.text} onCancel={() => { cancel.current = true; }} />
        : <div class="mbtns"><span class="note">The video starts from the view you have now.</span><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" onClick={run}><Icon n="play" size={15} /> Record</button></div>}
    </Modal>
  );
}

// Small bar shown while the user sets the views for the video's own camera path
function KeyBar({ viewer, mode, keys, setKeys, onDone }) {
  const add = async () => {
    const v = viewer.current, cam = v.cam.clone();
    const cv = v.renderImage(192, 108, { cam, scalebar: false, legend: false, quality: 'fast' });
    const blob = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/jpeg', quality: 0.8 }) : await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.8));
    setKeys((k) => [...k, { q: [...cam.q], dist: cam.dist, pan: [...cam.pan], thumb: URL.createObjectURL(blob) }]);
  };
  return (
    <div class="keybar glass">
      <span class="note">{mode === '3d' ? 'Turn, zoom and move the 3D view, then press Add view. Add two or more.' : 'Switch to 3D to set views.'}</span>
      <div class="keybtns">
        <button class="btn primary" disabled={mode !== '3d'} onClick={add}>Add view ({keys.length})</button>
        <button class="btn ghost" disabled={!keys.length} onClick={() => setKeys((k) => k.slice(0, -1))}>Undo</button>
        <button class="btn ghost" disabled={!keys.length} onClick={() => setKeys([])}>Clear</button>
        <button class="btn ghost" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}

function PresetIcon({ id }) {
  const paths = {
    turntable: <><ellipse cx="24" cy="30" rx="16" ry="5" /><path d="M24 10v14M18 14l6-5 6 5" /><path d="M38 29l2 3-3 1" /></>,
    tumble: <><ellipse cx="24" cy="24" rx="5" ry="15" /><path d="M10 24h28" /><path d="M27 10l-3-2 2 4" /></>,
    rock: <><path d="M12 30a14 14 0 0 1 24 0" /><path d="M12 30l-2-4M36 30l2-4" /><rect x="19" y="16" width="10" height="10" rx="2" /></>,
    orbit: <><ellipse cx="24" cy="26" rx="16" ry="6" transform="rotate(-15 24 26)" /><circle cx="24" cy="24" r="5" /><circle cx="38" cy="20" r="2" /></>,
    zoomspin: <><circle cx="21" cy="21" r="9" /><path d="M28 28l8 8M17 21h8M21 17v8" /></>,
    reveal: <><path d="M10 32h28M14 26h20M18 20h12" /><path d="M24 8v6M21 11l3 3 3-3" /></>,
    zsweep: <><path d="M10 14l14-6 14 6-14 6zM10 22l14 6 14-6M10 30l14 6 14-6" /></>,
    still: <><rect x="12" y="14" width="24" height="20" rx="3" /><path d="M18 24h12" /></>,
    keys: <><path d="M10 34c6-14 10-18 14-12s8 2 14-12" /><circle cx="10" cy="34" r="2.5" /><circle cx="24" cy="22" r="2.5" /><circle cx="38" cy="10" r="2.5" /></>,
  };
  return <svg class="picon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{paths[id]}</svg>;
}

// ------------------------------------------------------------------ video tutorial (plays the narrated video kept next to the app)
function TutorialDialog({ onClose }) {
  // the video has its captions built in
  return (
    <Modal title="Video tutorial (2.5 minutes)" icon="play" onClose={onClose} wide>
      <video class="tutvid" src={ONLINE + 'PixxCell.mp4'} controls autoplay playsInline preload="auto" />
    </Modal>
  );
}

// ------------------------------------------------------------------ help (the manual, inside the app)
function Modal({ title, icon, onClose, children, wide }) {
  return (
    <div class="modalwrap" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={'modal glass' + (wide ? ' wide' : '')}>
        <div class="mhead"><Icon n={icon} /><span>{title}</span><button class="ib" onClick={onClose} title="Close (Esc)"><Icon n="close" /></button></div>
        {children}
      </div>
    </div>
  );
}
