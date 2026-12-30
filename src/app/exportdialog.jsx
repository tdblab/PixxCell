// SPDX-License-Identifier: GPL-3.0-or-later
// The Export window: saves each channel and every combination of channels as separate pictures.
import { useState, useRef, useEffect } from 'preact/hooks';
import { encodeBMP, encodeTIFF, canvasToBlob, download } from '../export/encode.js';
import { channelSets, setLabels, safeName, canPickFolder, pickPlace, folderTarget, zipTarget } from '../export/images.js';
import { Icon, Row, Seg, Toggle, Slider, Progress } from './ui.jsx';

const MAX_SIDE = 16384;
const RATIOS = { '1:1': 1, '4:3': 4 / 3, '16:9': 16 / 9, '9:16': 9 / 16 };

export function ExportDialog({ viewer, info, mode, mip, z, t, chans, stem, showPlane, showPlaneExact, onClose, say, Modal }) {
  const v = viewer.current, IR = v.innerRect();
  const [picked, setPicked] = useState(() => chans.map((_, i) => i));
  const [what, setWhat] = useState('all');
  const [fmt, setFmt] = useState('png');
  const [jq, setJq] = useState(0.92);
  const [area, setArea] = useState(mode === '2d' ? 'native' : '4k');
  const [shape, setShape] = useState('auto');
  const [planes, setPlanes] = useState('shown');
  const [sb, setSb] = useState(info.calibrated && v.opts.scalebar);
  const [legend, setLegend] = useState(false);
  const [box, setBox] = useState(!!v.opts.box);
  const [busy, setBusy] = useState(null);
  const cancel = useRef(false);
  useEffect(() => () => { cancel.current = true; }, []);

  const flat = mode === '2d';
  const stack = flat && info.Z > 1;
  const sets = channelSets(picked, chans.length > 1 ? what : 'single');
  const nPlanes = stack && planes === 'all' ? info.Z : 1;
  const count = sets.length * nPlanes;

  // the frame (2D): which part of the image is saved. fz = zoom (1 = the whole image fits), cx, cy = middle, in image pixels
  const [bw, bh] = flat ? v.rotBox(v.pW, v.pH) : [1, 1];
  const ratio = RATIOS[shape] || (flat ? bw / bh : null);
  const onScreen = (r) => {
    const b = v.boxOnScreen(), s = v.view.scale;
    if (b.fits || !b.vis) return { fz: 1, cx: bw / 2, cy: bh / 2 };
    return { fz: Math.max(bw, bh * r) / (Math.min(b.vis.w, b.vis.h * r) / s), cx: (b.vis.x + b.vis.w / 2 - b.all.x) / s, cy: (b.vis.y + b.vis.h / 2 - b.all.y) / s };
  };
  const [frm, setFrm] = useState(() => (flat ? onScreen(bw / bh) : null));
  const maxZ = Math.max(20, Math.max(bw, bh) / 64);
  const place2 = (f) => {   // the frame for a zoom and middle, kept on the image
    const fz = Math.min(maxZ, Math.max(1, f.fz)), w = Math.max(bw, bh * ratio) / fz, h = w / ratio;
    const cx = w >= bw ? bw / 2 : Math.min(bw - w / 2, Math.max(w / 2, f.cx)), cy = h >= bh ? bh / 2 : Math.min(bh - h / 2, Math.max(h / 2, f.cy));
    return { fz, cx, cy, w, h, x: cx - w / 2, y: cy - h / 2 };
  };
  const F = flat ? place2(frm) : null;
  const fillZ = flat ? Math.max(bw, bh * ratio) / Math.min(bw, bh * ratio) : 1;

  // picture size, and the part of the image drawn on it
  const dims = () => {
    if (flat && area === 'native') {   // one image pixel = one picture pixel
      const fw = Math.max(1, Math.round(F.w)), fh = Math.max(1, Math.round(F.w / ratio)), k = Math.min(1, MAX_SIDE / Math.max(fw, fh));
      return [Math.max(1, Math.round(fw * k)), Math.max(1, Math.round(fh * k))];
    }
    const side = Math.max(IR.w, IR.h);
    if (ratio) {   // the chosen size is the long side
      const long = Math.round(Math.min(7680, { screen: side, x2: side * 2, '4k': 3840, '8k': 7680 }[area] || side));
      return ratio >= 1 ? [long, Math.round(long / ratio)] : [Math.round(long * ratio), long];
    }
    const w = { screen: IR.w, x2: IR.w * 2, '4k': 3840, '8k': 7680 }[area] || IR.w;
    const W = Math.round(Math.min(7680, w)), H = Math.round(W * IR.h / IR.w), k = Math.min(1, 7680 / H);
    return [Math.round(W * k), Math.round(H * k)];
  };
  const [W, H] = dims();
  const frameFor = () => (area === 'native' ? { x: Math.round(F.cx - W / 2), y: Math.round(F.cy - H / 2), w: Math.max(1, Math.round(F.w)) } : { x: F.x, y: F.y, w: F.w });
  const folder = safeName(stem(info.name) + (info.series > 1 ? `_series${info.si + 1}` : '') + (info.T > 1 ? `_t${t + 1}` : ''), 100);

  const toggle = (i) => setPicked(picked.includes(i) ? picked.filter((k) => k !== i) : [...picked, i].sort((a, b) => a - b));

  const encode = async (cv) => {
    if (fmt === 'png') return canvasToBlob(cv, 'image/png');
    if (fmt === 'jpg') return canvasToBlob(cv, 'image/jpeg', jq);
    const px = cv.getContext('2d').getImageData(0, 0, W, H).data;
    if (fmt === 'bmp') return encodeBMP(px, W, H);
    const umpp = info.calibrated && mode === '2d' && area === 'native' ? v.umPerPixel2D() * Math.max(1, Math.round(F.w)) / W : null;
    return encodeTIFF(px, W, H, { pixelUm: umpp, description: `PixxCell ${mode} view of ${info.name}` });
  };

  // one picture showing only the channels in this set. The screen's channels are put back before anything else runs.
  const render = (set, w = W, h = H, quality = 'best', frame = flat ? frameFor() : null) => {
    const keep = v.chans;
    v.chans = chans.map((c, i) => ({ ...c, visible: set.includes(i) }));
    const opts = { scalebar: sb, legend, box, quality };
    try {
      if (flat) return v.renderImage(w, h, { ...opts, frame });
      if (!ratio) return v.renderImage(w, h, opts);
      // slices and 3D: the view as on screen, placed in the middle of the chosen shape
      const k = Math.min(w / IR.w, h / IR.h), iw = Math.max(1, Math.round(IR.w * k)), ih = Math.max(1, Math.round(IR.h * k));
      const inner = v.renderImage(iw, ih, opts), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d'); cx.fillStyle = `rgb(${v.glOpts().bg.slice(0, 3).map((c) => Math.round(c * 255)).join(',')})`; cx.fillRect(0, 0, w, h);
      cx.drawImage(inner, Math.round((w - iw) / 2), Math.round((h - ih) / 2));
      return cv;
    } finally { v.chans = keep; v.invalidate(); }
  };

  // ---- the preview: the ticked channels together, exactly the framing that will be saved
  const pre = useRef(null), drag = useRef(null);
  const PS = Math.min(1, (flat ? 900 : 640) / Math.max(W, H)), PW = Math.max(1, Math.round(W * PS)), PH = Math.max(1, Math.round(H * PS));
  useEffect(() => {
    if (busy) return undefined;
    const id = requestAnimationFrame(() => {
      const cv = pre.current;
      if (!cv) return;
      cv.width = PW; cv.height = PH;
      cv.getContext('2d').drawImage(render(picked, PW, PH, 'fast', flat ? { x: F.x, y: F.y, w: F.w } : null), 0, 0);
    });
    return () => cancelAnimationFrame(id);
  }, [PW, PH, F && F.x, F && F.y, F && F.w, picked, sb, legend, box, busy, shape]);

  // zoom about a point of the preview (0..1 across and down)
  const zoomAt = (fz, u = 0.5, vv = 0.5) => setFrm((old) => {
    const p = place2(old), n = place2({ ...p, fz }), px = p.x + u * p.w, py = p.y + vv * p.h;
    return { fz: n.fz, cx: px + (0.5 - u) * n.w, cy: py + (0.5 - vv) * n.h };
  });
  useEffect(() => {
    const cv = pre.current;
    if (!cv || !flat) return undefined;
    const wheel = (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(place2(frm).fz * Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => cv.removeEventListener('wheel', wheel);
  }, [frm, ratio]);
  const down = (e) => { if (!flat || busy) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, f: F }; };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const k = d.f.w / e.currentTarget.getBoundingClientRect().width;
    setFrm({ fz: d.f.fz, cx: d.f.cx - (e.clientX - d.x) * k, cy: d.f.cy - (e.clientY - d.y) * k });
  };
  const up = () => { drag.current = null; };

  const run = async () => {
    if (!sets.length) return say('Tick at least one channel.', 'error');
    cancel.current = false;
    let place = null;
    if (canPickFolder()) {
      // the browser only opens its "choose a place" window straight after the click
      try { place = await pickPlace(); if (!place) return; }
      catch (e) { say(`The browser did not open that place (${e.message}). The pictures will be saved as one ZIP file instead.`); place = false; }
    }
    setBusy({ frac: 0, text: 'Starting' });
    let made = 0, target = null, moved = false;
    try {
      target = place ? await folderTarget(place, folder) : zipTarget(folder);
      const labels = setLabels(sets, chans), digits = String(info.Z).length;
      for (let p = 0; p < nPlanes; p++) {
        if (stack && planes === 'all') { await showPlaneExact(p); moved = true; }
        else if (stack && !mip) { await showPlaneExact(z); }
        const plane = stack && planes === 'all' ? `_z${String(p + 1).padStart(digits, '0')}` : stack ? (mip ? '_max' : `_z${String(z + 1).padStart(digits, '0')}`) : '';
        for (let s = 0; s < sets.length; s++) {
          if (cancel.current) throw new Error('cancelled');
          setBusy({ frac: made / count, text: `Picture ${made + 1} of ${count}: ${labels[s]}` });
          await new Promise((r) => setTimeout(r, 15));
          const name = `${safeName(folder, 60)}_${labels[s]}${plane}.${fmt}`;
          // with many planes, each combination gets its own sub-folder
          await target.add(nPlanes > 1 ? `${labels[s]}/${name}` : name, await encode(render(sets[s])));
          made++;
        }
      }
      const zip = await target.done();
      if (zip) download(zip, `${folder}.zip`);
      say(`Saved ${made} picture${made === 1 ? '' : 's'} (${W} × ${H}) to ${target.where}.`);
      onClose();
    } catch (e) {
      const sofar = place && made ? ` ${made} finished picture${made === 1 ? ' is' : 's are'} in ${target.where}.` : '';
      if (e.message === 'cancelled') say('Export stopped.' + sofar);
      else { say(`Could not export: ${e.message}.${sofar}`, 'error'); setBusy(null); }
    } finally { if (moved) await showPlane(z, mip); }
  };

  return (
    <Modal title="Export images" icon="export" wide onClose={() => { if (!busy) onClose(); }}>
      <div class="exp">
      <div class="exppre">
        <canvas ref={pre} class={flat ? 'drag' : ''} style={{ width: `min(100%, calc(min(46vh, 400px) * ${W / H}))` }} aria-label="Preview of the exported picture" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {flat ? <>
          <div class="note">Drag the picture to move the tissue. Zoom with the slider or the mouse wheel.</div>
          <Row label="Zoom" wide><Slider value={Math.log(F.fz)} min={0} max={Math.log(maxZ)} step={0.005} onChange={(x) => zoomAt(Math.exp(x))} fmt={(x) => `${Math.exp(x).toFixed(1)}×`} /></Row>
          <div class="expbtns"><button class="btn ghost" disabled={!!busy} onClick={() => setFrm({ fz: 1, cx: bw / 2, cy: bh / 2 })}>Whole image</button>{fillZ > 1.001 && <button class="btn ghost" disabled={!!busy} onClick={() => setFrm({ fz: fillZ, cx: F.cx, cy: F.cy })}>Fill the frame</button>}<button class="btn ghost" disabled={!!busy} onClick={() => setFrm(onScreen(ratio))}>As in viewer</button></div>
        </> : <div class="note">To change what is in the frame, close this window and turn, move or zoom the view.</div>}
      </div>
      <div class="expopts">
      {chans.length > 1 && <Row label="Channels" wide><div class="chips">{chans.map((c, i) => <button key={i} class={'chip pick' + (picked.includes(i) ? ' sel' : '')} aria-pressed={picked.includes(i)} disabled={!!busy} onClick={() => toggle(i)}><i style={{ background: c.lut ? '#fff' : c.color }} />{c.name || `Channel ${i + 1}`}</button>)}</div></Row>}
      {chans.length > 1 && <Row label="Save" k="exportwhat" wide><Seg value={what} onChange={setWhat} options={[['all', 'Singles + all combinations'], ['single', 'Singles only'], ['merge', 'Merged only']]} /></Row>}
      <Row label="Format" k="format" wide><Seg value={fmt} onChange={setFmt} options={[['png', 'PNG'], ['jpg', 'JPEG'], ['tif', 'TIFF'], ['bmp', 'BMP']]} /></Row>
      {fmt === 'jpg' && <Row label="JPEG quality"><Slider value={jq} min={0.5} max={1} step={0.01} onChange={setJq} fmt={(x) => `${Math.round(x * 100)}%`} /></Row>}
      <Row label="Size" k="exportsize" wide><Seg value={area} onChange={setArea} options={[...(mode === '2d' ? [['native', 'Original pixels']] : []), ['screen', 'As on screen'], ['x2', '2×'], ['4k', '4K'], ['8k', '8K']]} /></Row>
      <Row label="Shape" k="exportshape" wide><Seg value={shape} onChange={setShape} options={[['auto', 'Automatic'], ['1:1', '1:1'], ['4:3', '4:3'], ['16:9', '16:9'], ['9:16', '9:16']]} /></Row>
      {stack && <Row label="Planes" k="exportplanes" wide><Seg value={planes} onChange={setPlanes} options={[['shown', mip ? 'Max projection' : `Plane ${z + 1}`], ['all', `Every plane (${info.Z})`]]} /></Row>}
      <Row label="Scale bar" k="scalebar"><Toggle on={sb && info.calibrated} onChange={(x) => (info.calibrated ? setSb(x) : say('This file has no pixel size, so no scale bar can be drawn.'))} /></Row>
      <Row label="Channel names on the picture" k="legend"><Toggle on={legend} onChange={setLegend} /></Row>
      {mode === '3d' && <Row label="Outline box" k="box"><Toggle on={box} onChange={setBox} /></Row>}
      <div class="note num">{sets.length ? `${count} picture${count === 1 ? '' : 's'}, ${W} × ${H} pixels, in a new folder "${folder}".` : 'Tick at least one channel.'}{count > 200 ? ' This is a lot of files and will take a while.' : ''}{canPickFolder() ? '' : ' This browser cannot create folders, so the folder is packed in one ZIP file in your Downloads.'}</div>
      {busy ? <><Progress frac={busy.frac} text={busy.text} /><div class="mbtns"><button class="btn ghost" onClick={() => { cancel.current = true; }}>Stop</button></div></>
        : <div class="mbtns"><button class="btn ghost" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!sets.length} onClick={run}><Icon n="export" size={16} /> {canPickFolder() ? 'Choose where to save' : 'Download ZIP'}</button></div>}
      </div>
      </div>
    </Modal>
  );
}
