// SPDX-License-Identifier: GPL-3.0-or-later
// Orthogonal slices (XY, XZ, YZ) cut from the 3D textures of View3D, with a shared crosshair.
import { compile, FULLSCREEN_VS, GLSL_CHANNEL, MAX_CH, setChannelUniforms, lutIndex } from './gl.js';

function fragSource(n) {
  const samplers = Array.from({ length: n }, (_, i) => `uniform highp sampler3D uVol${i};`).join('\n');
  const fetch = Array.from({ length: n }, (_, i) => `v[${i}] = texture(uVol${i}, tc).r;`).join(' ');
  return `#version 300 es
precision highp float;
precision highp sampler3D;
${samplers}
uniform int uPlane;         // 0 XY, 1 XZ, 2 YZ
uniform vec3 uCursor;       // crosshair in texture coordinates
uniform vec4 uRect;         // panel x, y, w, h in full-target GL pixels
uniform vec2 uFrag0;
uniform vec3 uBg;
${GLSL_CHANNEL}
out vec4 outColor;
void main() {
  vec2 p = (gl_FragCoord.xy + uFrag0 - uRect.xy) / uRect.zw;   // 0..1 inside the panel, bottom-up
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) { outColor = vec4(uBg, 1.0); return; }
  vec3 tc;
  if (uPlane == 0) tc = vec3(p.x, 1.0 - p.y, uCursor.z);
  else if (uPlane == 1) tc = vec3(p.x, uCursor.y, 1.0 - p.y);
  else tc = vec3(uCursor.x, 1.0 - p.y, p.x);
  float v[${n}];
  ${fetch}
  vec3 acc = vec3(0.0);
  for (int i = 0; i < ${n}; i++) { if (uLev[i].w < 0.5) continue; acc += tint(i, levels(i, v[i])); }
  outColor = vec4(clamp(acc, 0.0, 1.0), 1.0);
}`;
}

export class SliceView {
  constructor(ctx, view3d) { this.ctx = ctx; this.v3 = view3d; this.progs = {}; this.vao = ctx.gl.createVertexArray(); }
  program(n) { if (!this.progs[n]) this.progs[n] = compile(this.ctx.gl, FULLSCREEN_VS, fragSource(n)); return this.progs[n]; }

  // Panel rectangles (top-left origin, target pixels) for a W x H target. size = physical [x, y, z] in µm.
  static layout(W, H, size, pad = 24, gap = 12) {
    const [sx, sy, sz] = size;
    const s = Math.min((W - 2 * pad - gap) / (sx + sz), (H - 2 * pad - gap) / (sy + sz));
    const w = sx * s, h = sy * s, d = Math.max(sz * s, 8);
    const ox = (W - (w + gap + d)) / 2, oy = (H - (h + gap + d)) / 2;
    return { xy: [ox, oy, w, h], xz: [ox, oy + h + gap, w, d], yz: [ox + w + gap, oy, d, h], scale: s };
  }

  draw(L, cursor, chans, opts, tile) {
    const gl = this.ctx.gl, n = Math.min(this.v3.vols.length, MAX_CH);
    if (!n) return;
    const pr = this.program(n), u = pr.uni;
    gl.useProgram(pr.p); gl.bindVertexArray(this.vao);
    for (let i = 0; i < n; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_3D, this.v3.vols[i]); gl.uniform1i(u['uVol' + i], i); }
    gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, this.v3.lut); gl.uniform1i(u.uLuts, n);
    gl.uniform3fv(u.uCursor, cursor);
    gl.uniform2f(u.uFrag0, tile.x, tile.y);
    gl.uniform3fv(u.uBg, opts.bg || [0, 0, 0]);
    setChannelUniforms(gl, u, chans.slice(0, n), lutIndex);
    gl.clearColor(...(opts.bg || [0, 0, 0]), 1); gl.clear(gl.COLOR_BUFFER_BIT);
    const panels = [['xy', 0], ['xz', 1], ['yz', 2]];
    for (const [k, plane] of panels) {
      const [x, y, w, h] = L[k];
      gl.uniform1i(u.uPlane, plane);
      const gy = tile.fullH - y - h;                          // to GL bottom-left origin
      gl.uniform4f(u.uRect, x, gy, w, h);
      gl.enable(gl.SCISSOR_TEST);                             // draw only inside this panel
      gl.scissor(Math.floor(x - tile.x), Math.floor(gy - tile.y), Math.ceil(w) + 1, Math.ceil(h) + 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    }
  }
}
