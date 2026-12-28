// SPDX-License-Identifier: GPL-3.0-or-later
// 3D volume renderer: ray casting through one 16-bit 3D texture per channel (trilinear filtering).
// Modes: 0 maximum intensity projection, 1 translucent blend (front to back), 2 shaded (blend + lighting).
// Rays start at a per-pixel random offset (jitter) so there are no wood-grain stripes.
import { compile, FULLSCREEN_VS, GLSL_CHANNEL, MAX_CH, texFormat, forUpload, setChannelUniforms, lutIndex, lutTexture } from './gl.js';
import { mat4 } from './math.js';

function fragSource(n) {
  const samplers = Array.from({ length: n }, (_, i) => `uniform highp sampler3D uVol${i};`).join('\n');
  const fetchAll = (p, out) => Array.from({ length: n }, (_, i) => `${out}[${i}] = textureLod(uVol${i}, ${p}, 0.0).r;`).join(' ');
  return `#version 300 es
precision highp float;
precision highp sampler3D;
${samplers}
uniform mat4 uInvVP;
uniform vec3 uHalf;          // half extents of the volume box (world units)
uniform vec3 uClipMin, uClipMax;  // crop box in texture coordinates
uniform float uStep;         // sample spacing (world units)
uniform int uMode;
uniform float uOpacity[${MAX_CH}];
uniform float uBright;
uniform vec3 uBg;
uniform vec4 uTile;          // tile origin (x, y) and full size (w, h), GL pixel convention
uniform float uSeed;
uniform vec3 uTexel;         // one voxel in texture coordinates (for gradients)
uniform vec3 uLight;         // light direction (world)
uniform float uCut;          // Blend / Shaded: display values below this are fully transparent
${GLSL_CHANNEL}
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }

vec3 toTex(vec3 w) { return vec3(w.x / (2.0 * uHalf.x) + 0.5, 0.5 - w.y / (2.0 * uHalf.y), 0.5 - w.z / (2.0 * uHalf.z)); }

void main() {
  vec2 ndc = (gl_FragCoord.xy + uTile.xy) / uTile.zw * 2.0 - 1.0;
  vec4 a = uInvVP * vec4(ndc, -1.0, 1.0); a /= a.w;
  vec4 b = uInvVP * vec4(ndc, 1.0, 1.0); b /= b.w;
  vec3 ro = a.xyz, rd = normalize(b.xyz - a.xyz);
  // crop box in world coordinates (texture y and z run opposite to world y and z)
  vec3 bmin = vec3((uClipMin.x - 0.5) * 2.0 * uHalf.x, (0.5 - uClipMax.y) * 2.0 * uHalf.y, (0.5 - uClipMax.z) * 2.0 * uHalf.z);
  vec3 bmax = vec3((uClipMax.x - 0.5) * 2.0 * uHalf.x, (0.5 - uClipMin.y) * 2.0 * uHalf.y, (0.5 - uClipMin.z) * 2.0 * uHalf.z);
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), max(tmin.z, 0.0));
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tn >= tf) { outColor = vec4(uBg, 1.0); return; }
  float t = tn + hash(gl_FragCoord.xy + uTile.xy) * uStep;
  float v[${n}];
  float mx[${n}];
  for (int i = 0; i < ${n}; i++) mx[i] = 0.0;
  vec3 C = vec3(0.0); float A = 0.0;
  for (int s = 0; s < 8192; s++) {
    if (t > tf) break;
    vec3 tc = toTex(ro + rd * t);
    ${fetchAll('tc', 'v')}
    if (uMode == 0) {
      for (int i = 0; i < ${n}; i++) mx[i] = max(mx[i], v[i]);
    } else {
      vec3 cs = vec3(0.0); float keep = 1.0; float dens = 0.0;
      for (int i = 0; i < ${n}; i++) {
        if (uLev[i].w < 0.5) continue;
        float l = levels(i, v[i]);
        float la = clamp((l - uCut) / (1.0 - uCut), 0.0, 1.0);
        float ai = clamp(la * la * uOpacity[i] * 2.0, 0.0, 1.0);
        cs += tint(i, l) * ai; keep *= 1.0 - ai; dens += la * uOpacity[i];
      }
      float as = 1.0 - keep;
      if (as > 0.002) {
        // opacity correction: the same look at any sample spacing (reference: 1 / 256 of the box)
        float ac = 1.0 - pow(1.0 - min(as, 0.999), uStep * 256.0 / (2.0 * max(uHalf.x, max(uHalf.y, uHalf.z))));
        vec3 col = cs / max(as, 1e-4);
        if (uMode == 2) {
          vec3 g = vec3(0.0);
          float vp[${n}]; float vm[${n}];
          for (int k = 0; k < 3; k++) {
            vec3 d = vec3(k == 0 ? uTexel.x : 0.0, k == 1 ? uTexel.y : 0.0, k == 2 ? uTexel.z : 0.0);
            ${fetchAll('tc + d', 'vp')} ${fetchAll('tc - d', 'vm')}
            float sp = 0.0, sm = 0.0;
            for (int i = 0; i < ${n}; i++) { if (uLev[i].w < 0.5) continue; sp += clamp((levels(i, vp[i]) - uCut) / (1.0 - uCut), 0.0, 1.0) * uOpacity[i]; sm += clamp((levels(i, vm[i]) - uCut) / (1.0 - uCut), 0.0, 1.0) * uOpacity[i]; }
            g[k] = sp - sm;
          }
          g.y = -g.y; g.z = -g.z;   // texture axes to world axes
          float glen = length(g);
          if (glen > 1e-5) {
            vec3 nrm = -g / glen;
            float diff = abs(dot(nrm, uLight));
            vec3 h = normalize(uLight - rd);
            float spec = pow(abs(dot(nrm, h)), 32.0);
            col = col * (0.30 + 0.75 * diff) + vec3(0.30 * spec);
          } else col *= 0.6;
        }
        C += (1.0 - A) * col * ac; A += (1.0 - A) * ac;
        if (A > 0.995) break;
      }
    }
    t += uStep;
  }
  vec3 outc;
  if (uMode == 0) {
    outc = vec3(0.0);
    for (int i = 0; i < ${n}; i++) { if (uLev[i].w < 0.5) continue; outc += tint(i, levels(i, mx[i])); }
    outc *= uBright;
    outc = clamp(outc, 0.0, 1.0) + uBg * (1.0 - clamp(max(outc.r, max(outc.g, outc.b)), 0.0, 1.0));
  } else {
    outc = C * uBright + uBg * (1.0 - A);
  }
  outColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
}`;
}

const LINE_VS = `#version 300 es
in vec3 aPos; uniform mat4 uVP;
void main() { gl_Position = uVP * vec4(aPos, 1.0); }`;
const LINE_FS = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 o; void main() { o = uColor; }`;

export class View3D {
  constructor(ctx) {
    this.ctx = ctx; const gl = ctx.gl;
    this.vao = gl.createVertexArray();
    this.lut = lutTexture(gl);
    this.progs = {};
    this.vols = []; this.dims = [1, 1, 1];
    this.line = compile(gl, LINE_VS, LINE_FS);
    this.lineBuf = gl.createBuffer(); this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.seed = 0;
  }

  program(n) {
    if (!this.progs[n]) this.progs[n] = compile(this.ctx.gl, FULLSCREEN_VS, fragSource(n));
    return this.progs[n];
  }

  // vols: Uint16Array per channel, dims [X, Y, Z]
  // returns false if the graphics card could not hold the volume (then nothing is kept)
  setVolumes(vols, dims) {
    const { gl, caps } = this.ctx;
    for (const t of this.vols) gl.deleteTexture(t);
    this.vols = [];
    while (gl.getError() !== gl.NO_ERROR) { /* clear old errors */ }
    const fmt = texFormat(gl, caps);
    const [X, Y, Z] = dims;
    for (const data of vols.slice(0, MAX_CH)) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, 1, fmt.internal, X, Y, Z);
      const slab = Math.max(1, Math.floor(8e6 / (X * Y)));   // upload in slabs to keep memory low
      for (let z = 0; z < Z; z += slab) {
        const nz = Math.min(slab, Z - z);
        gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, z, X, Y, nz, fmt.format, fmt.type, forUpload(fmt, data, z * X * Y, (z + nz) * X * Y));
      }
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
      this.vols.push(t);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) {   // out of graphics memory, or the block was refused
        for (const v of this.vols) gl.deleteTexture(v);
        this.vols = []; this.dims = dims; return false;
      }
    }
    this.dims = dims;
    return true;
  }

  // box half extents in world units from physical size; the longest side is 1
  boxHalf(phys, zScale) {
    const [X, Y, Z] = this.dims;
    const sx = X * phys[0], sy = Y * phys[1], sz = Math.max(Z, 1) * phys[2] * zScale;
    const m = Math.max(sx, sy, sz);
    return [sx / m / 2, sy / m / 2, Math.max(sz / m / 2, 0.5 / Math.max(X, Y))];
  }

  // samples per ray at a given quality, used to keep each draw call short
  stepFor(half, quality) {
    const [X, Y, Z] = this.dims;
    const vox = Math.min(2 * half[0] / X, 2 * half[1] / Y, 2 * half[2] / Math.max(Z, 1));
    const voxMean = (2 * half[0] / X + 2 * half[1] / Y) / 2;
    const base = Math.max(vox, voxMean * 0.5);
    return base / quality;    // quality = samples per voxel
  }

  draw(cam, chans, opts, tile) {
    const gl = this.ctx.gl;
    const n = Math.min(this.vols.length, MAX_CH);
    if (!n) return;
    const pr = this.program(n), u = pr.uni;
    gl.useProgram(pr.p);
    gl.bindVertexArray(this.vao);
    for (let i = 0; i < n; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_3D, this.vols[i]); gl.uniform1i(u['uVol' + i], i); }
    gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, this.lut); gl.uniform1i(u.uLuts, n);
    const half = this.boxHalf(opts.phys, opts.zScale);
    const vp = cam.viewProj(tile.fullW / tile.fullH, half);
    gl.uniformMatrix4fv(u.uInvVP, false, mat4.invert(vp));
    gl.uniform3fv(u.uHalf, half);
    gl.uniform3fv(u.uClipMin, opts.clipMin || [0, 0, 0]);
    gl.uniform3fv(u.uClipMax, opts.clipMax || [1, 1, 1]);
    gl.uniform1f(u.uStep, this.stepFor(half, opts.quality || 1.5));
    gl.uniform1i(u.uMode, opts.mode | 0);
    const op = new Float32Array(MAX_CH); chans.forEach((c, i) => { if (i < MAX_CH) op[i] = c.opacity ?? 0.5; });
    gl.uniform1fv(u.uOpacity, op);
    gl.uniform1f(u.uBright, opts.brightness ?? 1);
    gl.uniform1f(u.uCut, Math.min(0.95, opts.cut ?? 0.2));
    gl.uniform3fv(u.uBg, opts.bg || [0, 0, 0]);
    gl.uniform4f(u.uTile, tile.x, tile.y, tile.fullW, tile.fullH);
    gl.uniform1f(u.uSeed, opts.still ? 0.0 : (this.seed = (this.seed + 1) % 97));
    const [X, Y, Z] = this.dims;
    gl.uniform3f(u.uTexel, 1 / X, 1 / Y, 1 / Math.max(Z, 1));
    gl.uniform3fv(u.uLight, cam.lightDir());
    setChannelUniforms(gl, u, chans.slice(0, n), lutIndex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (opts.box) this.drawBox(vp, half, opts);
  }

  drawBox(vp, half, opts) {
    const gl = this.ctx.gl;
    const [hx, hy, hz] = half;
    const cmin = opts.clipMin || [0, 0, 0], cmax = opts.clipMax || [1, 1, 1];
    const x0 = (cmin[0] - 0.5) * 2 * hx, x1 = (cmax[0] - 0.5) * 2 * hx;
    const y0 = (0.5 - cmax[1]) * 2 * hy, y1 = (0.5 - cmin[1]) * 2 * hy;
    const z0 = (0.5 - cmax[2]) * 2 * hz, z1 = (0.5 - cmin[2]) * 2 * hz;
    const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
    const arr = new Float32Array(E.flatMap((i) => P[i]));
    gl.useProgram(this.line.p);
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
    gl.uniformMatrix4fv(this.line.uni.uVP, false, vp);
    const light = (opts.bg || [0, 0, 0])[0] > 0.5;
    gl.uniform4fv(this.line.uni.uColor, light ? [0, 0, 0, 0.35] : [0.6, 0.95, 0.95, 0.35]);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.LINES, 0, arr.length / 3);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  dispose() { const gl = this.ctx.gl; for (const t of this.vols) gl.deleteTexture(t); this.vols = []; }
}
