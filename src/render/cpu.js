// SPDX-License-Identifier: GPL-3.0-or-later
// Processor-only renderer, used when the browser offers no WebGL2 (rare: very old or locked-down computers).
// Same display rules as the graphics card path: levels, gamma, colors or lookup tables, added channel by channel.
import { lutColor } from './gl.js';
import { halve } from './view2d.js';
import { mat4 } from './math.js';

// per-channel 4096-entry color table: input 0..65535 (>> 4) -> r, g, b (0..1)
function channelTables(chans) {
  return chans.map((c) => {
    if (!c.visible) return null;
    const t = new Float32Array(4096 * 3);
    for (let i = 0; i < 4096; i++) {
      const x = i / 4095;
      const v = Math.pow(Math.min(1, Math.max(0, (x - c.black) / Math.max(1e-6, c.white - c.black))), c.gamma);
      const rgb = c.lut ? lutColor(c.lut, v).map((k) => k / 255) : c.rgb.map((k) => k * v);
      t[i * 3] = rgb[0]; t[i * 3 + 1] = rgb[1]; t[i * 3 + 2] = rgb[2];
    }
    return t;
  });
}

export class CpuRenderer {
  constructor() { this.pyr = null; }

  setPlanes(planes, W, H, dispW = W, dispH = H) {
    // mip pyramid per channel, like the graphics card path
    this.pyr = planes.map((p) => { const lv = [{ d: p, w: W, h: H }]; while (lv[lv.length - 1].w > 1 || lv[lv.length - 1].h > 1) { const l = lv[lv.length - 1]; lv.push(halve(l.d, l.w, l.h)); if (lv.length > 16) break; } return lv; });
    this.W = dispW; this.H = dispH;
  }
  setVolumes(vols, dims) { this.vols = vols; this.dims = dims; }

  draw2D(img, view, chans, opts) {
    const { width: OW, height: OH, data } = img;
    const tabs = channelTables(chans.slice(0, this.pyr.length));
    const level = Math.max(0, Math.min(this.pyr[0].length - 1, Math.floor(Math.log2(1 / view.scale))));
    const bg = (opts.bg || [0, 0, 0]).map((v) => v * 255);
    const nearest = !opts.smooth && view.scale > 1;
    const R = opts.rot || { a: 0, fx: 1, fy: 1 }, cs = Math.cos(R.a), sn = Math.sin(R.a);
    const cx = view.offX + this.W * view.scale / 2, cy = view.offY + this.H * view.scale / 2;
    for (let y = 0; y < OH; y++) {
      const dy = (y + 0.5 - cy) / view.scale;
      for (let x = 0; x < OW; x++) {
        const dx = (x + 0.5 - cx) / view.scale, o = (y * OW + x) * 4;
        const ix = (cs * dx + sn * dy) * R.fx + this.W / 2, iy = (-sn * dx + cs * dy) * R.fy + this.H / 2;
        if (ix < 0 || iy < 0 || ix >= this.W || iy >= this.H) { data[o] = bg[0]; data[o + 1] = bg[1]; data[o + 2] = bg[2]; data[o + 3] = 255; continue; }
        let r = 0, g = 0, b = 0;
        for (let c = 0; c < tabs.length; c++) {
          const t = tabs[c]; if (!t) continue;
          const L = this.pyr[c][level], f = L.w / this.W;
          let v;
          if (nearest) v = L.d[Math.min(L.h - 1, iy * f | 0) * L.w + Math.min(L.w - 1, ix * f | 0)];
          else {
            const fx = Math.max(0, ix * f - 0.5), fy = Math.max(0, iy * f - 0.5);
            const x0 = Math.min(L.w - 1, fx | 0), y0 = Math.min(L.h - 1, fy | 0), x1 = Math.min(L.w - 1, x0 + 1), y1 = Math.min(L.h - 1, y0 + 1);
            const ax = fx - x0, ay = fy - y0, d = L.d, w = L.w;
            v = (d[y0 * w + x0] * (1 - ax) + d[y0 * w + x1] * ax) * (1 - ay) + (d[y1 * w + x0] * (1 - ax) + d[y1 * w + x1] * ax) * ay;
          }
          const k = (v >> 4) * 3;
          r += t[k]; g += t[k + 1]; b += t[k + 2];
        }
        data[o] = Math.min(255, r * 255); data[o + 1] = Math.min(255, g * 255); data[o + 2] = Math.min(255, b * 255); data[o + 3] = 255;
      }
    }
  }

  // maximum intensity projection only (the graphics card path adds blend and shaded modes)
  draw3D(img, cam, chans, opts, half) {
    const { width: OW, height: OH, data } = img;
    const [X, Y, Z] = this.dims, vols = this.vols, tabs = channelTables(chans.slice(0, vols.length));
    const inv = mat4.invert(cam.viewProj(OW / OH));
    const bg = (opts.bg || [0, 0, 0]);
    const steps = Math.max(X, Y, Z) * 1.2;
    const unp = (x, y, z) => { const v = [x, y, z, 1], o = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[r] += inv[k * 4 + r] * v[k]; return [o[0] / o[3], o[1] / o[3], o[2] / o[3]]; };
    const mx = new Float32Array(vols.length);
    for (let py = 0; py < OH; py++) for (let px = 0; px < OW; px++) {
      const nx = (px + 0.5) / OW * 2 - 1, ny = 1 - (py + 0.5) / OH * 2;
      const a = unp(nx, ny, -1), b = unp(nx, ny, 1);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d); d[0] /= L; d[1] /= L; d[2] /= L;
      let tn = 0, tf = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = (-half[k] - a[k]) / d[k], t1 = (half[k] - a[k]) / d[k];
        tn = Math.max(tn, Math.min(t0, t1)); tf = Math.min(tf, Math.max(t0, t1));
      }
      const o = (py * OW + px) * 4;
      mx.fill(0);
      if (tn < tf) {
        const dt = (tf - tn) / Math.max(8, Math.min(steps, ((tf - tn) / (2 * Math.max(...half))) * steps));
        for (let t = tn; t < tf; t += dt) {
          const wx = a[0] + d[0] * t, wy = a[1] + d[1] * t, wz = a[2] + d[2] * t;
          const ix = Math.min(X - 1, ((wx / (2 * half[0]) + 0.5) * X) | 0), iy = Math.min(Y - 1, ((0.5 - wy / (2 * half[1])) * Y) | 0), iz = Math.min(Z - 1, ((0.5 - wz / (2 * half[2])) * Z) | 0);
          if (ix < 0 || iy < 0 || iz < 0) continue;
          const j = (iz * Y + iy) * X + ix;
          for (let c = 0; c < vols.length; c++) { const v = vols[c][j]; if (v > mx[c]) mx[c] = v; }
        }
      }
      let r = 0, g = 0, bl = 0;
      for (let c = 0; c < tabs.length; c++) { const t = tabs[c]; if (!t) continue; const k = (mx[c] >> 4) * 3; r += t[k]; g += t[k + 1]; bl += t[k + 2]; }
      const m = Math.min(1, Math.max(r, g, bl));
      data[o] = Math.min(255, (r + bg[0] * (1 - m)) * 255); data[o + 1] = Math.min(255, (g + bg[1] * (1 - m)) * 255); data[o + 2] = Math.min(255, (bl + bg[2] * (1 - m)) * 255); data[o + 3] = 255;
    }
  }

  drawSlices(img, L, cursor, chans, opts) {
    const { width: OW, height: OH, data } = img;
    const [X, Y, Z] = this.dims, vols = this.vols, tabs = channelTables(chans.slice(0, vols.length));
    const bg = (opts.bg || [0, 0, 0]).map((v) => v * 255);
    for (let i = 0; i < data.length; i += 4) { data[i] = bg[0]; data[i + 1] = bg[1]; data[i + 2] = bg[2]; data[i + 3] = 255; }
    const panel = (rect, f) => {
      const [x0, y0, w, h] = rect;
      for (let y = Math.max(0, y0 | 0); y < Math.min(OH, y0 + h); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(OW, x0 + w); x++) {
        const u = (x + 0.5 - x0) / w, v = (y + 0.5 - y0) / h, [tx, ty, tz] = f(u, v);
        const j = (Math.min(Z - 1, tz * Z | 0) * Y + Math.min(Y - 1, ty * Y | 0)) * X + Math.min(X - 1, tx * X | 0);
        let r = 0, g = 0, b = 0;
        for (let c = 0; c < tabs.length; c++) { const t = tabs[c]; if (!t) continue; const k = (vols[c][j] >> 4) * 3; r += t[k]; g += t[k + 1]; b += t[k + 2]; }
        const o = (y * OW + x) * 4; data[o] = Math.min(255, r * 255); data[o + 1] = Math.min(255, g * 255); data[o + 2] = Math.min(255, b * 255);
      }
    };
    panel(L.xy, (u, v) => [u, v, cursor[2]]);
    panel(L.xz, (u, v) => [u, cursor[1], v]);
    panel(L.yz, (u, v) => [cursor[0], v, u]);
  }
}
