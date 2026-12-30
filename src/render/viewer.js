// SPDX-License-Identifier: GPL-3.0-or-later
// Viewer engine: owns the WebGL canvas and the overlay canvas, the three renderers (2D, slices, 3D), the camera,
// mouse / touch interaction, progressive 3D refinement, overlays, snapshots and video frames.
import { createGL, renderTiled, compile, FULLSCREEN_VS } from './gl.js';
import { View2D } from './view2d.js';
import { View3D } from './view3d.js';
import { SliceView } from './slices.js';
import { CpuRenderer } from './cpu.js';
import { Camera } from './math.js';
import { makeCanvas } from '../export/encode.js';

const QUALITY = { fast: 0.7, balanced: 1.25, best: 2.0 };
const BG = { black: [0, 0, 0], gray: [0.18, 0.19, 0.21], white: [1, 1, 1] };

export function niceLength(target) {
  const p = Math.pow(10, Math.floor(Math.log10(target))), m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}
export function fmtUm(v) {
  if (v >= 1000) return `${+(v / 1000).toFixed(v >= 10000 ? 0 : 1)} mm`;
  if (v >= 1) return `${+v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} µm`;
  return `${Math.round(v * 1000)} nm`;
}

export class Viewer {
  constructor(canvas, overlay, cb = {}) {
    this.canvas = canvas; this.overlay = overlay; this.cb = cb;
    this.ctx = createGL(canvas);
    this.cpu = !this.ctx;
    if (this.ctx) {
      this.v2 = new View2D(this.ctx); this.v3 = new View3D(this.ctx); this.sl = new SliceView(this.ctx, this.v3);
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; cb.onContextLost && cb.onContextLost(); });
    } else {
      this.cpuR = new CpuRenderer();
      this.c2d = canvas.getContext('2d');
    }
    this.cam = new Camera(); this.cam.preset('34');
    this.mode = '2d'; this.view = { scale: 1, offX: 0, offY: 0 };
    this.rot2d = { a: 0, fx: 1, fy: 1 };   // 2D: turn (radians, clockwise) and mirror flips, about the image center
    this.chans = []; this.opts = { bg: 'black', smooth: true, blend: 'add', mode3d: 0, quality: 'balanced', zScale: 1, brightness: 1, box: true, ortho: false, clipMin: [0, 0, 0], clipMax: [1, 1, 1], scalebar: true };
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.cursor = [0.5, 0.5, 0.5]; this.tool = null; this.measures = []; this.measureDraft = null;
    this.has2D = false; this.has3D = false;
    this.dirty = true; this.interactUntil = 0; this.refine = null;
    this.pointers = new Map();
    this.bindEvents();
    this.resize();
    this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
  }

  get engineName() { return this.ctx ? (this.ctx.caps.software ? 'Software renderer (processor)' : this.ctx.caps.renderer) : 'Processor (no WebGL2)'; }
  get onGPU() { return !!this.ctx && !this.ctx.caps.software; }

  // ------------------------------------------------------------------ data
  setImageInfo(info) {   // { W, H, Z, phys: [x, y, z] µm per pixel of the full image, f2 }
    this.info = info; this.rot2d = { a: 0, fx: 1, fy: 1 }; if (this.cb.onRot) this.cb.onRot({ ...this.rot2d }); this.fit(); this.cursor = [0.5, 0.5, (info.Z > 1 ? 0.5 : 0.5)];
  }
  // preview: a quick lower-detail stand-in (no pixel values are read out from it)
  // dispW, dispH: the size the plane covers on screen. A preview is a smaller picture stretched over the full
  // plane, so the image stays exactly where it is when the full-detail plane replaces it.
  setPlanes(planes, W, H, preview = false, dispW = W, dispH = H) {
    this.planePreview = preview;
    if (this.ctx) this.v2.setPlanes(planes, W, H, dispW, dispH); else this.cpuR.setPlanes(planes, W, H, dispW, dispH);
    this.planeData = planes; this.pW = dispW; this.pH = dispH; this.has2D = true; this.invalidate();
  }
  setVolumes(vols, dims, physVox) {
    const ok = this.ctx ? this.v3.setVolumes(vols, dims) : (this.cpuR.setVolumes(vols, dims), true);
    this.vdims = dims; this.vphys = physVox; this.has3D = ok; this.invalidate();
    return ok;
  }
  setChannels(chans) { this.chans = chans; this.invalidate(); }
  setOptions(o) {
    const smooth = o.smooth !== undefined && o.smooth !== this.opts.smooth;
    Object.assign(this.opts, o);
    if (smooth && this.ctx) this.v2.setSmooth(this.opts.smooth);
    this.invalidate();
  }
  setMode(m) { this.mode = m; this.measureDraft = null; this.invalidate(); this.drawOverlay(); }
  setTool(t) { this.tool = t; this.measureDraft = null; this.overlay.style.cursor = t === 'ruler' ? 'crosshair' : ''; this.drawOverlay(); }
  clearMeasures() { this.measures = []; this.drawOverlay(); }
  invalidate() { this.dirty = true; this.refine = null; }
  // free area of the screen (device pixels), not covered by the panels and bars
  setInsets(ins) { this.insets = ins; if (this.autoFit) this.fit(); this.invalidate(); this.drawOverlay(); }
  innerRect() {
    const k = this.dpr || 1, i = this.insets, W = this.canvas.width, H = this.canvas.height;
    const x = i.left * k, y = i.top * k;
    return { x, y, w: Math.max(50, W - x - i.right * k), h: Math.max(50, H - y - i.bottom * k) };
  }
  // 2D: where the image (turned or not) sits on the screen, and the part of it in the free area
  boxOnScreen() {
    const iw = this.pW || 1, ih = this.pH || 1, [bw, bh] = this.rotBox(iw, ih), v = this.view, r = this.innerRect();
    const w = bw * v.scale, h = bh * v.scale, x = v.offX + iw * v.scale / 2 - w / 2, y = v.offY + ih * v.scale / 2 - h / 2;
    const x0 = Math.max(r.x, x), y0 = Math.max(r.y, y), vis = { x: x0, y: y0, w: Math.min(r.x + r.w, x + w) - x0, h: Math.min(r.y + r.h, y + h) - y0 };
    return { all: { x, y, w, h }, vis: vis.w >= 1 && vis.h >= 1 ? vis : null, fits: w <= r.w + 1 && h <= r.h + 1 };
  }
  // 2D picture size with the image's own shape and the given long side
  frameSize(long) {
    const [bw, bh] = this.rotBox(this.pW || 1, this.pH || 1), k = long / Math.max(bw, bh);
    return [Math.max(1, Math.round(bw * k)), Math.max(1, Math.round(bh * k))];
  }
  camShift() {
    const r = this.innerRect(), W = this.canvas.width, H = this.canvas.height;
    return [(r.x + r.w / 2 - W / 2) / (W / 2), -(r.y + r.h / 2 - H / 2) / (H / 2)];
  }

  // ------------------------------------------------------------------ geometry
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = this.canvas.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    for (const c of [this.canvas, this.overlay]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    this.dpr = dpr;
    if (this.lowFbo && (this.lowFbo.W !== Math.ceil(W / 2) || this.lowFbo.H !== Math.ceil(H / 2))) this.freeFbo('lowFbo');
    if (this.fullFbo && (this.fullFbo.W !== W || this.fullFbo.H !== H)) this.freeFbo('fullFbo');
    this.invalidate();
  }
  fit() {
    if (!this.info) return;
    const r = this.innerRect(), iw = this.pW || this.info.W, ih = this.pH || this.info.H, [bw, bh] = this.rotBox(iw, ih);
    const s = Math.min(r.w / bw, r.h / bh) * 0.96;
    this.view = { scale: s, offX: r.x + r.w / 2 - iw * s / 2, offY: r.y + r.h / 2 - ih * s / 2 };
    this.autoFit = true;
    this.cam.dist = this.fitDist(); this.cam.pan = [0, 0];
    this.invalidate(); this.drawOverlay();
  }
  presetView(name) { this.cam.preset(name); this.cam.dist = this.fitDist(); this.invalidate(); this.drawOverlay(); }
  // camera distance that fits the volume in the free area (smaller area: further away)
  fitDist() { const r = this.innerRect(), H = this.canvas.height; return 2.45 / Math.max(0.2, Math.min(r.h, r.w) / H); }
  sliceLayout(W, H) {
    const i = this.info, size = [i.W * i.phys[0], i.H * i.phys[1], Math.max(1, i.Z) * i.phys[2] * this.opts.zScale];
    if (W) return SliceView.layout(W, H, size);
    // on screen: inside the free area
    const r = this.innerRect(), L = SliceView.layout(r.w, r.h, size, 20 * (this.dpr || 1), 10 * (this.dpr || 1));
    for (const k of ['xy', 'xz', 'yz']) L[k] = [L[k][0] + r.x, L[k][1] + r.y, L[k][2], L[k][3]];
    return L;
  }
  // µm per displayed image pixel in 2D (the 2D texture can be a reduced copy for gigantic scans)
  umPerPixel2D() { return this.info ? this.info.phys[0] * (this.info.W / (this.pW || this.info.W)) : 1; }

  // ------------------------------------------------------------------ rendering
  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.lost) return;
    if (this.dirty) { this.dirty = false; this.render(now); }
    else if (this.refine) this.stepRefine();
  }

  glOpts() {
    const o = this.opts;
    return { bg: BG[o.bg] || BG.black, smooth: o.smooth, blend: o.blend, mode: o.mode3d, zScale: o.zScale, brightness: o.brightness, box: o.box, cut: o.cut,
      clipMin: o.clipMin, clipMax: o.clipMax, phys: this.vphys || [1, 1, 1], rot: this.rot2d };
  }

  render(now = performance.now()) {
    const W = this.canvas.width, H = this.canvas.height;
    if (!this.ctx) return this.renderCPU();
    const gl = this.ctx.gl, bg = BG[this.opts.bg] || BG.black;
    const full = { x: 0, y: 0, w: W, h: H, fullW: W, fullH: H };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    if (this.mode === '2d' && this.has2D) this.v2.draw(this.view, this.chans, this.glOpts(), full);
    else if (this.mode === 'slices' && this.has3D) this.sl.draw(this.sliceLayout(), this.cursor, this.chans, this.glOpts(), full);
    else if (this.mode === '3d' && this.has3D) {
      this.cam.ortho = this.opts.ortho; this.cam.shift = this.camShift();
      const interacting = now < this.interactUntil || this.pointers.size > 0;
      // 1) fast preview at half resolution with fewer samples, shown at once
      const L = this.fbo('lowFbo', Math.ceil(W / 2), Math.ceil(H / 2));
      gl.bindFramebuffer(gl.FRAMEBUFFER, L.fb); gl.viewport(0, 0, L.W, L.H);
      this.v3.draw(this.cam, this.chans, { ...this.glOpts(), quality: QUALITY.fast * 0.8 }, { x: 0, y: 0, w: L.W, h: L.H, fullW: L.W, fullH: L.H });
      this.blit(L, W, H);
      if (interacting) {
        this.dirty = true;   // keep previewing until the interaction ends
        this.refine = null;
      } else {
        // 2) full quality, drawn in tiles over the next frames so slow graphics cards stay responsive
        const F = this.fbo('fullFbo', W, H);
        this.refine = { F, tiles: this.tileList(W, H), i: 0, opts: { ...this.glOpts(), quality: QUALITY[this.opts.quality] || 1.25, still: true } };
      }
    } else { gl.clearColor(...bg, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    this.drawOverlay();
  }

  tileList(W, H) {
    // tile size from an estimate of the work per pixel (samples per ray x channels)
    const n = Math.max(1, this.chans.length), d = this.vdims || [256, 256, 32];
    const samples = Math.max(d[0], d[1], d[2] * this.opts.zScale) * 1.7 * (QUALITY[this.opts.quality] || 1.25) * (this.opts.mode3d === 2 ? 4 : 1);
    const budget = this.onGPU ? 2.5e8 : 2.5e7;
    const px = Math.max(128 * 128, budget / (samples * n));
    const t = Math.max(128, Math.min(2048, Math.floor(Math.sqrt(px) / 64) * 64 || 128));
    const tiles = [];
    for (let y = 0; y < H; y += t) for (let x = 0; x < W; x += t) tiles.push([x, y, Math.min(t, W - x), Math.min(t, H - y)]);
    // centre first, so the interesting part sharpens first
    const cx = W / 2, cy = H / 2;
    tiles.sort((a, b) => Math.hypot(a[0] + a[2] / 2 - cx, a[1] + a[3] / 2 - cy) - Math.hypot(b[0] + b[2] / 2 - cx, b[1] + b[3] / 2 - cy));
    return tiles;
  }

  stepRefine() {
    const gl = this.ctx.gl, R = this.refine, W = this.canvas.width, H = this.canvas.height;
    const t0 = performance.now();
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.F.fb);
    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST);
    let k = 0;
    while (R.i < R.tiles.length && (k === 0 || performance.now() - t0 < 12)) {
      const [x, y, w, h] = R.tiles[R.i++];
      gl.scissor(x, y, w, h);
      this.v3.draw(this.cam, this.chans, { ...R.opts, box: false }, { x: 0, y: 0, w: W, h: H, fullW: W, fullH: H });
      k++;
    }
    gl.disable(gl.SCISSOR_TEST);
    if (R.i >= R.tiles.length) {
      this.refine = null;
      this.blit(R.F, W, H);
      if (R.opts.box) { gl.viewport(0, 0, W, H); this.v3.drawBox(this.cam.viewProj(W / H), this.v3.boxHalf(R.opts.phys, R.opts.zScale), R.opts); }
      this.drawOverlay();
      if (this.cb.onRendered) this.cb.onRendered();
    } else {
      // the canvas must be fully redrawn every frame: preview underneath, finished tiles on top
      this.blit(this.lowFbo, W, H);
      this.blit(R.F, W, H, R.tiles.slice(0, R.i));
    }
  }

  fbo(key, W, H) {
    if (this[key] && this[key].W === W && this[key].H === H) return this[key];
    this.freeFbo(key);
    const gl = this.ctx.gl, tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (this[key] = { fb, tex, W, H });
  }
  freeFbo(key) { const f = this[key]; if (!f || !this.ctx) return; const gl = this.ctx.gl; gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); this[key] = null; }
  // Copies an off-screen picture onto the canvas by drawing it, not with blitFramebuffer: Firefox refuses the
  // blit into the page's canvas on some systems, which left only the outline box visible in 3D.
  copyProg() {
    if (this._copy) return this._copy;
    const gl = this.ctx.gl;
    const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uInv; out vec4 o;
void main() { o = vec4(texture(uTex, gl_FragCoord.xy * uInv).rgb, 1.0); }`;
    this._copy = { ...compile(gl, FULLSCREEN_VS, FS), vao: gl.createVertexArray() };
    return this._copy;
  }
  blit(F, W, H, rects = null) {
    const gl = this.ctx.gl, P = this.copyProg();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(P.p); gl.bindVertexArray(P.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, F.tex);
    gl.uniform1i(P.uni.uTex, 0); gl.uniform2f(P.uni.uInv, 1 / W, 1 / H);
    if (rects) {
      gl.enable(gl.SCISSOR_TEST);
      for (const [x, y, w, h] of rects) { gl.scissor(x, y, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      gl.disable(gl.SCISSOR_TEST);
    } else gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  renderCPU() {
    const W = this.canvas.width, H = this.canvas.height, o = this.glOpts();
    const interacting = performance.now() < this.interactUntil || this.pointers.size > 0;
    if (this.mode === '3d' && this.has3D) {
      // the processor is slow at 3D: small while turning, larger when still
      const s = interacting ? 0.25 : 0.5, w = Math.max(64, W * s | 0), h = Math.max(64, H * s | 0);
      const img = new ImageData(w, h);
      this.cpuR.draw3D(img, this.cam, this.chans, o, this.cpuR.vols ? this.boxHalfCPU() : [0.5, 0.5, 0.5]);
      const tmp = makeCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0);
      this.c2d.imageSmoothingQuality = 'high'; this.c2d.drawImage(tmp, 0, 0, W, H);
      if (interacting) this.dirty = true;
    } else {
      const img = this.c2d.createImageData(W, H);
      if (this.mode === '2d' && this.has2D) this.cpuR.draw2D(img, this.view, this.chans, o);
      else if (this.mode === 'slices' && this.has3D) this.cpuR.drawSlices(img, this.sliceLayout(), this.cursor, this.chans, o);
      this.c2d.putImageData(img, 0, 0);
    }
    this.drawOverlay();
  }
  boxHalfCPU() {
    const [X, Y, Z] = this.vdims, p = this.vphys || [1, 1, 1];
    const sx = X * p[0], sy = Y * p[1], sz = Z * p[2] * this.opts.zScale, m = Math.max(sx, sy, sz);
    return [sx / m / 2, sy / m / 2, Math.max(sz / m / 2, 0.5 / Math.max(X, Y))];
  }

  // ------------------------------------------------------------------ overlays (scale bar, ruler, crosshair, axes)
  drawOverlay(ctx = this.overlay.getContext('2d'), W = this.overlay.width, H = this.overlay.height, k = this.dpr || 1, forExport = false) {
    if (!forExport) ctx.clearRect(0, 0, W, H);
    if (!this.info) return;
    const light = this.opts.bg === 'white';
    const ink = light ? '#0b0d12' : '#ffffff';
    ctx.save();
    // scale bar
    let umPerPx = null;
    if (this.mode === '2d') umPerPx = this.umPerPixel2D() / (this.view.scale * (forExport ? this.exportScale || 1 : 1));
    else if (this.mode === 'slices') umPerPx = 1 / (forExport ? this.sliceLayout(W, H) : this.sliceLayout()).scale;
    else if (this.mode === '3d' && this.vphys) {
      // the volume's longest side is 1 world unit; the screen shows 2·dist·tan(fov/2) units in height at the
      // distance of the volume's middle (exact in orthographic projection; with perspective, true at the middle)
      const i = this.info, m = Math.max(i.W * i.phys[0], i.H * i.phys[1], Math.max(1, i.Z) * i.phys[2] * this.opts.zScale);
      umPerPx = (m * 2 * this.cam.dist * Math.tan(this.cam.fov / 2)) / H;
    }
    if (this.opts.scalebar && umPerPx && this.info.calibrated) {
      // in 2D the bar sits in the bottom right corner of the image itself, not of the screen
      let R = forExport ? { x: 0, y: 0, w: W, h: H } : this.innerRect(), wide = W;
      if (this.mode === '2d') {
        if (forExport && this.exportClip) {
          const [cx, cy, cw, ch] = this.exportClip, x = Math.max(0, cx), y = Math.max(0, cy);
          R = { x, y, w: Math.min(W, cx + cw) - x, h: Math.min(H, cy + ch) - y }; wide = R.w;
        }
        else if (!forExport) { const { vis } = this.boxOnScreen(); if (vis && vis.w >= 150 * k && vis.h >= 70 * k) R = vis; wide = R.w * 1.3; }
      }
      const len = niceLength(umPerPx * wide * 0.14), px = len / umPerPx;
      const x1 = R.x + R.w - 28 * k, x0 = x1 - px, y = R.y + R.h - 26 * k;
      ctx.fillStyle = ink; ctx.shadowColor = light ? 'transparent' : 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 4 * k;
      ctx.fillRect(x0, y, px, Math.max(3, 4 * k));
      ctx.font = `600 ${Math.round(14 * k)}px ui-monospace, Menlo, Consolas, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(fmtUm(len), (x0 + x1) / 2, y - 6 * k);
      ctx.shadowBlur = 0;
    }
    // measurements (2D)
    if (this.mode === '2d') {
      const all = this.measureDraft ? [...this.measures, this.measureDraft] : this.measures;
      for (const m of all) {
        const vw = forExport ? { scale: this.view.scale * (this.exportScale || 1), offX: this.exportOff[0], offY: this.exportOff[1] } : this.view;
        const a = this.scrXY(m.a, vw), b = this.scrXY(m.b, vw);
        ctx.strokeStyle = '#3EE6E0'; ctx.lineWidth = 2 * k; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
        for (const p of [a, b]) { ctx.beginPath(); ctx.arc(p[0], p[1], 4 * k, 0, 7); ctx.fillStyle = '#3EE6E0'; ctx.fill(); }
        const d = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]);
        const label = this.info.calibrated ? fmtUm(d * this.umPerPixel2D()) : `${d.toFixed(1)} px`;
        ctx.font = `600 ${Math.round(13 * k)}px ui-monospace, Menlo, Consolas, monospace`;
        const tw = ctx.measureText(label).width, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - 12 * k;
        ctx.fillStyle = 'rgba(7,8,11,0.78)'; ctx.fillRect(mx - tw / 2 - 6 * k, my - 10 * k, tw + 12 * k, 20 * k);
        ctx.fillStyle = '#3EE6E0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, mx, my);
      }
    }
    // crosshair (slices)
    if (this.mode === 'slices' && !forExport) {
      const L = this.sliceLayout(), c = this.cursor;
      ctx.strokeStyle = 'rgba(62,230,224,0.55)'; ctx.lineWidth = 1 * k; ctx.setLineDash([5 * k, 4 * k]);
      const line = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
      const [ax, ay, aw, ah] = L.xy, [bx, by, bw, bh] = L.xz, [cx, cy, cw, ch] = L.yz;
      line(ax + c[0] * aw, ay, ax + c[0] * aw, ay + ah); line(ax, ay + c[1] * ah, ax + aw, ay + c[1] * ah);
      line(bx + c[0] * bw, by, bx + c[0] * bw, by + bh); line(bx, by + c[2] * bh, bx + bw, by + c[2] * bh);
      line(cx + c[2] * cw, cy, cx + c[2] * cw, cy + ch); line(cx, cy + c[1] * ch, cx + cw, cy + c[1] * ch);
      ctx.setLineDash([]);
      ctx.font = `600 ${Math.round(12 * k)}px ui-monospace, Menlo, Consolas, monospace`; ctx.fillStyle = 'rgba(230,232,238,0.75)'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
      ctx.fillText('XY', ax, ay - 4 * k); ctx.fillText('XZ', bx, by + bh + 16 * k); ctx.fillText('YZ', cx, cy - 4 * k);
    }
    // axis compass (3D)
    if (this.mode === '3d' && !forExport) {
      const R = this.innerRect(), v = this.cam.view(), o = [R.x + 60 * k, R.y + R.h - 50 * k], r = 30 * k;
      const axes = [['X', [1, 0, 0], '#ff5c7a'], ['Y', [0, -1, 0], '#7dff8a'], ['Z', [0, 0, -1], '#5aa8ff']];   // image axes: y down, z into the sample
      const proj = axes.map(([n, a, col]) => [n, [v[0] * a[0] + v[4] * a[1] + v[8] * a[2], v[1] * a[0] + v[5] * a[1] + v[9] * a[2], v[2] * a[0] + v[6] * a[1] + v[10] * a[2]], col]).sort((p, q) => p[1][2] - q[1][2]);
      ctx.lineWidth = 2 * k; ctx.font = `700 ${Math.round(11 * k)}px ui-monospace, Menlo, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [n, d, col] of proj) {
        const x = o[0] + d[0] * r, y = o[1] - d[1] * r;
        ctx.strokeStyle = col; ctx.globalAlpha = 0.55 + 0.45 * (d[2] + 1) / 2;
        ctx.beginPath(); ctx.moveTo(...o); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = col; ctx.fillText(n, o[0] + d[0] * (r + 10 * k), o[1] - d[1] * (r + 10 * k));
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // channel legend for snapshots and videos
  drawLegend(ctx, W, H, k) {
    const vis = this.chans.filter((c) => c.visible);
    if (!vis.length) return;
    ctx.save();
    ctx.font = `600 ${Math.round(20 * k)}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    let y = 26 * k;
    for (const c of vis) {
      ctx.fillStyle = c.lut ? '#ffffff' : c.color;
      ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 4 * k;
      ctx.fillText(c.name || `Channel ${c.index + 1}`, 26 * k, y);
      y += 28 * k;
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ snapshots and video frames
  // Renders the current view at W x H (any size up to 8K) and returns a canvas with overlays.
  renderImage(W, H, { scalebar = true, legend = false, cam = null, quality = 'best', native = false, box = null, shaped = false, own = false, frame = null, onProgress } = {}) {
    const o = this.glOpts();
    if (box !== null) o.box = box;   // the picture and video windows can leave out the outline box
    let rgba;
    let view2d = this.view, clip = null;   // clip: the picture inside a chosen shape, the rest is plain background
    if (this.mode === '2d') {
      if (frame) {   // a chosen part of the image: left, top and width in image pixels, measured from the (turned) image's corner
        const iw = this.pW, ih = this.pH, [bw, bh] = this.rotBox(iw, ih), k = W / frame.w;
        view2d = { scale: k, offX: (bw / 2 - frame.x - iw / 2) * k, offY: (bh / 2 - frame.y - ih / 2) * k };
        clip = [-frame.x * k, -frame.y * k, bw * k, bh * k];
      }
      else if (shaped) {
        const iw = this.pW, ih = this.pH, [bw, bh] = this.rotBox(iw, ih);
        let reg = null;
        if (!native) {
          const b = this.boxOnScreen();
          if (!own) reg = b.vis;   // a chosen shape: everything of the image that is on screen
          else if (!b.fits && b.vis) {   // image shape and zoomed in: the middle of what is on screen, in that shape
            const w = Math.min(b.vis.w, b.vis.h * W / H), h = w * H / W;
            reg = { x: b.vis.x + (b.vis.w - w) / 2, y: b.vis.y + (b.vis.h - h) / 2, w, h };
          }   // image shape with the whole image in view: save the whole image
        }
        if (reg) {
          const k = Math.min(W / reg.w, H / reg.h), px = (W - reg.w * k) / 2, py = (H - reg.h * k) / 2;
          view2d = { scale: this.view.scale * k, offX: (this.view.offX - reg.x) * k + px, offY: (this.view.offY - reg.y) * k + py };
          clip = [px, py, reg.w * k, reg.h * k];
        } else {   // the whole image; whole-pixel offsets keep one image pixel on one picture pixel
          const k = Math.min(W / bw, H / bh), offX = Math.round(W / 2 - iw * k / 2), offY = Math.round(H / 2 - ih * k / 2);
          view2d = { scale: k, offX, offY };
          clip = [offX + (iw - bw) * k / 2, offY + (ih - bh) * k / 2, bw * k, bh * k];
        }
      }
      else if (native) { const iw = this.pW, ih = this.pH, [bw] = this.rotBox(iw, ih), s = W / bw; view2d = { scale: s, offX: W / 2 - iw * s / 2, offY: H / 2 - ih * s / 2 }; }
      else { const r = this.innerRect(), s = W / r.w; view2d = { scale: this.view.scale * s, offX: (this.view.offX - r.x) * s, offY: (this.view.offY - r.y) * s }; }
      this.exportScale = view2d.scale / this.view.scale; this.exportOff = [view2d.offX, view2d.offY];
    }
    if (this.ctx) {
      const gl = this.ctx.gl, maxT = Math.min(this.ctx.caps.maxRB, 4096);
      if (this.mode === '2d') {
        if (view2d.scale > 0.999) this.v2.setExact(true);
        try { rgba = renderTiled(gl, W, H, maxT, (t) => this.v2.draw(view2d, this.chans, o, t), onProgress); }
        finally { this.v2.setExact(false); }
      }
      else if (this.mode === 'slices') { const L = this.sliceLayout(W, H); rgba = renderTiled(gl, W, H, maxT, (t) => this.sl.draw(L, this.cursor, this.chans, o, t), onProgress); }
      else {
        const c = (cam || this.cam).clone(); c.ortho = this.opts.ortho; c.shift = null;
        const n = Math.max(1, this.chans.length), d = this.vdims || [256, 256, 32];
        const samples = Math.max(d[0], d[1], d[2] * this.opts.zScale) * 1.7 * QUALITY[quality] * (this.opts.mode3d === 2 ? 4 : 1);
        const tile = Math.max(128, Math.min(maxT, Math.floor(Math.sqrt(4e8 / (samples * n)))));
        rgba = renderTiled(gl, W, H, tile, (t) => this.v3.draw(c, this.chans, { ...o, quality: QUALITY[quality], still: true, box: false }, t), onProgress);
        if (o.box) {   // box lines drawn once over the whole image
          const cv = makeCanvas(W, H), cx = cv.getContext('2d'); cx.putImageData(new ImageData(rgba, W, H), 0, 0);
          this.drawBox2D(cx, W, H, c, o);
          rgba = cx.getImageData(0, 0, W, H).data;
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.invalidate();
    } else {
      const img = new ImageData(W, H);
      if (this.mode === '2d') this.cpuR.draw2D(img, view2d, this.chans, o);
      else if (this.mode === 'slices') this.cpuR.drawSlices(img, this.sliceLayout(W, H), this.cursor, this.chans, o);
      else { const c = (cam || this.cam).clone(); c.shift = null; this.cpuR.draw3D(img, c, this.chans, o, this.boxHalfCPU()); }
      rgba = img.data;
    }
    const cv = makeCanvas(W, H), cx = cv.getContext('2d');
    cx.putImageData(new ImageData(rgba, W, H), 0, 0);
    if (clip) {
      const x0 = Math.max(0, Math.round(clip[0])), y0 = Math.max(0, Math.round(clip[1])), x1 = Math.min(W, Math.round(clip[0] + clip[2])), y1 = Math.min(H, Math.round(clip[1] + clip[3]));
      cx.fillStyle = `rgb(${o.bg.slice(0, 3).map((c) => Math.round(c * 255)).join(',')})`;
      cx.fillRect(0, 0, W, y0); cx.fillRect(0, y1, W, H - y1); cx.fillRect(0, y0, x0, y1 - y0); cx.fillRect(x1, y0, W - x1, y1 - y0);
    }
    const k = Math.max(frame ? 0.6 : 1, Math.min(W, H) / 900);   // small cut-outs get a smaller scale bar, so it does not cover the tissue
    const prevSB = this.opts.scalebar; this.opts.scalebar = scalebar;
    this.exportClip = clip;
    if (scalebar || this.mode === '2d') this.drawOverlay(cx, W, H, k, true);
    this.exportClip = null;
    this.opts.scalebar = prevSB;
    if (legend) this.drawLegend(cx, W, H, k);
    this.exportScale = null;
    return cv;
  }

  drawBox2D(cx, W, H, cam, o) {
    const half = this.v3.boxHalf(o.phys, o.zScale), vp = cam.viewProj(W / H);
    const [hx, hy, hz] = half, cmin = o.clipMin, cmax = o.clipMax;
    const xs = [(cmin[0] - 0.5) * 2 * hx, (cmax[0] - 0.5) * 2 * hx], ys = [(0.5 - cmax[1]) * 2 * hy, (0.5 - cmin[1]) * 2 * hy], zs = [(0.5 - cmax[2]) * 2 * hz, (0.5 - cmin[2]) * 2 * hz];
    const P = []; for (const z of zs) for (const y of ys) for (const x of xs) P.push([x, y, z]);
    const pr = (p) => { const v = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) v[r] = vp[r] * p[0] + vp[4 + r] * p[1] + vp[8 + r] * p[2] + vp[12 + r]; return [(v[0] / v[3] * 0.5 + 0.5) * W, (0.5 - v[1] / v[3] * 0.5) * H]; };
    const S = P.map(pr), E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    cx.strokeStyle = (o.bg[0] > 0.5) ? 'rgba(0,0,0,0.35)' : 'rgba(153,242,242,0.35)'; cx.lineWidth = Math.max(1, W / 1600);
    for (const [a, b] of E) { cx.beginPath(); cx.moveTo(...S[a]); cx.lineTo(...S[b]); cx.stroke(); }
  }

  // ------------------------------------------------------------------ interaction
  bindEvents() {
    const el = this.overlay;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('pointerleave', () => this.cb.onHover && this.cb.onHover(null));
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('dblclick', () => this.fit());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => { this.resize(); this.drawOverlay(); });
  }
  xy(e) { const r = this.overlay.getBoundingClientRect(); return [(e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr]; }
  // screen point (device pixels) to image pixel, and back, including the 2D turn and flips
  imgXY(p, v = this.view) {
    const iw = this.pW || 1, ih = this.pH || 1, { a, fx, fy } = this.rot2d, c = Math.cos(a), s = Math.sin(a);
    const dx = (p[0] - (v.offX + iw * v.scale / 2)) / v.scale, dy = (p[1] - (v.offY + ih * v.scale / 2)) / v.scale;
    return [(c * dx + s * dy) * fx + iw / 2, (-s * dx + c * dy) * fy + ih / 2];
  }
  scrXY(q, v = this.view) {
    const iw = this.pW || 1, ih = this.pH || 1, { a, fx, fy } = this.rot2d, c = Math.cos(a), s = Math.sin(a);
    const x = (q[0] - iw / 2) * fx, y = (q[1] - ih / 2) * fy;
    return [v.offX + iw * v.scale / 2 + (c * x - s * y) * v.scale, v.offY + ih * v.scale / 2 + (s * x + c * y) * v.scale];
  }
  // size of the image's bounding box once turned
  rotBox(iw, ih) { const c = Math.abs(Math.cos(this.rot2d.a)), s = Math.abs(Math.sin(this.rot2d.a)); return [iw * c + ih * s, iw * s + ih * c]; }
  // change the 2D turn / flips, keeping the point under 'pivot' (default: middle of the free screen area) in place
  setRot2D(r, pivot = null, refit = true) {
    const R = this.innerRect(), pc = pivot || [R.x + R.w / 2, R.y + R.h / 2], q = this.imgXY(pc);
    Object.assign(this.rot2d, r);
    let a = this.rot2d.a % (2 * Math.PI); if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI;
    if (Math.abs(a) < 1e-9) a = 0;
    this.rot2d.a = a;
    if (this.autoFit && refit) this.fit();
    else { const p2 = this.scrXY(q); this.view = { ...this.view, offX: this.view.offX + pc[0] - p2[0], offY: this.view.offY + pc[1] - p2[1] }; }
    this.invalidate(); this.drawOverlay();
    if (this.cb.onRot) this.cb.onRot({ ...this.rot2d });
  }
  rotate2D(deg) { this.setRot2D({ a: this.rot2d.a + deg * Math.PI / 180 }); }
  // mirror what is on screen left-right ('h') or up-down ('v')
  flip2D(axis) { const r = this.rot2d; this.setRot2D(axis === 'h' ? { a: -r.a, fx: -r.fx } : { a: -r.a, fy: -r.fy }); }
  resetRot2D() { this.setRot2D({ a: 0, fx: 1, fy: 1 }); }

  onDown(e) {
    this.overlay.setPointerCapture(e.pointerId);
    const p = this.xy(e);
    this.pointers.set(e.pointerId, p);
    this.dragStart = { p, button: e.button, shift: e.shiftKey || e.button === 2 || e.button === 1, turn: e.shiftKey && this.mode === '2d' && this.tool !== 'ruler', moved: false };
    if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ang: Math.atan2(b[1] - a[1], b[0] - a[0]) }; }
    if (this.mode === 'slices') this.sliceClick(p);
    this.interactUntil = performance.now() + 150; this.dirty = true;
  }
  onMove(e) {
    const p = this.xy(e);
    if (this.mode === '2d') this.hover2D(p);
    if (!this.pointers.has(e.pointerId)) { if (this.measureDraft && this.tool === 'ruler') { this.measureDraft.b = this.imgXY(p); this.drawOverlay(); } return; }
    const prev = this.pointers.get(e.pointerId);
    this.pointers.set(e.pointerId, p);
    const dx = p[0] - prev[0], dy = p[1] - prev[1];
    if (Math.abs(p[0] - this.dragStart.p[0]) + Math.abs(p[1] - this.dragStart.p[1]) > 4 * this.dpr) this.dragStart.moved = true;
    if (this.pointers.size === 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const f = d / Math.max(1, this.pinch.d);
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (this.mode === '2d') {
        this.zoomAt(c, f); this.view.offX += c[0] - this.pinch.c[0]; this.view.offY += c[1] - this.pinch.c[1];
        let da = ang - this.pinch.ang; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
        if (Math.abs(da) > 1e-4) this.setRot2D({ a: this.rot2d.a + da }, c, false);   // two-finger twist turns the image
      }
      else if (this.mode === '3d') { this.cam.zoom(1 / f); this.panCam(c[0] - this.pinch.c[0], c[1] - this.pinch.c[1]); }
      this.pinch = { d, c, ang };
    } else if (this.mode === '2d') {
      if (this.tool === 'ruler') { if (this.measureDraft) { this.measureDraft.b = this.imgXY(p); } }
      else if (this.dragStart.turn) {   // Shift + drag: turn the image around the middle of the view
        const R = this.innerRect(), pc = [R.x + R.w / 2, R.y + R.h / 2];
        let da = Math.atan2(p[1] - pc[1], p[0] - pc[0]) - Math.atan2(prev[1] - pc[1], prev[0] - pc[0]);
        if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
        this.autoFit = false; this.setRot2D({ a: this.rot2d.a + da }, pc, false);
      }
      else { this.view.offX += dx; this.view.offY += dy; this.autoFit = false; }
    } else if (this.mode === '3d') {
      if (this.dragStart.shift) this.panCam(dx, dy);
      else this.cam.orbit(dx / this.dpr, dy / this.dpr);
    } else if (this.mode === 'slices') this.sliceClick(p);
    this.interactUntil = performance.now() + 150; this.dirty = true;
    if (this.mode !== '3d') this.drawOverlay();
  }
  onUp(e) {
    const p = this.xy(e);
    if (this.mode === '2d' && this.tool === 'ruler' && this.dragStart && !this.dragStart.moved && this.pointers.size === 1) {
      const q = this.imgXY(p);
      if (!this.measureDraft) this.measureDraft = { a: q, b: q };
      else { this.measureDraft.b = q; this.measures = [...this.measures.slice(-7), this.measureDraft]; this.measureDraft = null; this.cb.onMeasure && this.cb.onMeasure(this.measures); }
      this.drawOverlay();
    }
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    this.interactUntil = performance.now() + 60; this.dirty = true;
  }
  onWheel(e) {
    e.preventDefault();
    const p = this.xy(e), f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    if (this.mode === '2d') this.zoomAt(p, f);
    else if (this.mode === '3d') this.cam.zoom(1 / f);
    else if (this.mode === 'slices') this.sliceWheel(p, e.deltaY);
    this.interactUntil = performance.now() + 180; this.dirty = true;
    this.drawOverlay();
  }
  zoomAt(p, f) {
    this.autoFit = false;
    const s = Math.min(64, Math.max(0.01, this.view.scale * f)), k = s / this.view.scale;
    this.view = { scale: s, offX: p[0] - (p[0] - this.view.offX) * k, offY: p[1] - (p[1] - this.view.offY) * k };
  }
  zoomBy(f) { this.zoomAt([this.canvas.width / 2, this.canvas.height / 2], f); this.dirty = true; this.drawOverlay(); }
  panCam(dx, dy) {
    const h = 2 * this.cam.dist * Math.tan(this.cam.fov / 2) / this.canvas.height;
    this.cam.pan = [this.cam.pan[0] + dx * h, this.cam.pan[1] - dy * h];
  }
  hover2D(p) {
    if (!this.cb.onHover || !this.planeData) return;
    if (this.planePreview) return this.cb.onHover(null);
    const [x, y] = this.imgXY(p), ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.pW || iy >= this.pH) return this.cb.onHover(null);
    this.cb.onHover({ x: ix, y: iy, values: this.planeData.map((pl) => pl[iy * this.pW + ix]) });
  }
  sliceClick(p) {
    const L = this.sliceLayout(), c = this.cursor;
    const inside = (r) => p[0] >= r[0] && p[1] >= r[1] && p[0] <= r[0] + r[2] && p[1] <= r[1] + r[3];
    const u = (r) => [(p[0] - r[0]) / r[2], (p[1] - r[1]) / r[3]];
    if (inside(L.xy)) { const [a, b] = u(L.xy); this.cursor = [a, b, c[2]]; }
    else if (inside(L.xz)) { const [a, b] = u(L.xz); this.cursor = [a, c[1], b]; }
    else if (inside(L.yz)) { const [a, b] = u(L.yz); this.cursor = [c[0], b, a]; }
    else return;
    this.cursor = this.cursor.map((v) => Math.min(1, Math.max(0, v)));
    this.cb.onCursor && this.cb.onCursor(this.cursor);
    this.dirty = true; this.drawOverlay();
  }
  sliceWheel(p, dy) {
    const L = this.sliceLayout(), [X, Y, Z] = this.vdims || [100, 100, 10];
    const inside = (r) => p[0] >= r[0] && p[1] >= r[1] && p[0] <= r[0] + r[2] && p[1] <= r[1] + r[3];
    const s = Math.sign(dy), c = [...this.cursor];
    if (inside(L.xy)) c[2] += s / Math.max(1, Z); else if (inside(L.xz)) c[1] += s / Y; else if (inside(L.yz)) c[0] += s / X;
    this.cursor = c.map((v) => Math.min(1, Math.max(0, v)));
    this.cb.onCursor && this.cb.onCursor(this.cursor);
  }
  setCursor(c) { this.cursor = c; this.dirty = true; this.drawOverlay(); }
}
