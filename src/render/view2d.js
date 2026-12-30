// SPDX-License-Identifier: GPL-3.0-or-later
// 2D renderer: all channels of one plane (or the maximum projection) in a mipmapped 16-bit texture array.
// Zoomed out: trilinear filtering over the mip pyramid (no grain or moire). Zoomed in: smooth or true pixels.
import { compile, FULLSCREEN_VS, GLSL_CHANNEL, MAX_CH, texFormat, forUpload, setChannelUniforms, lutIndex, lutTexture } from './gl.js';

const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec2 uSize;        // image size in pixels
uniform vec2 uOffset;      // screen position (pixels, top-left origin) of the image origin
uniform float uScale;      // screen pixels per image pixel
uniform vec2 uFrag0;       // tile origin in full-target pixels (GL convention, bottom-left)
uniform float uFullH;      // full target height
uniform vec3 uBg;
uniform float uMaxBlend;   // 0 = add channels, 1 = brightest channel wins
uniform vec2 uRot;         // cos and sin of the rotation (turns about the image center)
uniform vec2 uFlip;        // 1 or -1: mirror left-right (x) and up-down (y), before turning
${GLSL_CHANNEL}
out vec4 outColor;
void main() {
  vec2 fc = gl_FragCoord.xy + uFrag0;
  vec2 scr = vec2(fc.x, uFullH - fc.y);             // top-left origin
  vec2 d = (scr - (uOffset + uSize * uScale * 0.5)) / uScale;   // from the image center, in image pixels
  vec2 img = vec2(uRot.x * d.x + uRot.y * d.y, -uRot.y * d.x + uRot.x * d.y) * uFlip + uSize * 0.5;   // image pixel coordinates
  if (img.x < 0.0 || img.y < 0.0 || img.x > uSize.x || img.y > uSize.y) { outColor = vec4(uBg, 1.0); return; }
  vec2 uv = img / uSize;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < ${MAX_CH}; i++) {
    if (i >= uN) break;
    if (uLev[i].w < 0.5) continue;
    float x = texture(uTex, vec3(uv, float(i))).r;
    vec3 c = tint(i, levels(i, x));
    acc = mix(acc + c, max(acc, c), uMaxBlend);
  }
  outColor = vec4(clamp(acc, 0.0, 1.0), 1.0);
}`;

export class View2D {
  constructor(ctx) {
    this.ctx = ctx; const gl = ctx.gl;
    this.prog = compile(gl, FULLSCREEN_VS, FS);
    this.lut = lutTexture(gl);
    this.vao = gl.createVertexArray();
    this.tex = null; this.W = 0; this.H = 0; this.C = 0; this.smooth = true;
  }

  // planes: Uint16Array per channel (W x H, 0..65535)
  setPlanes(planes, W, H, dispW = W, dispH = H) {
    const { gl, caps } = this.ctx;
    this.dispW = dispW; this.dispH = dispH;
    const C = Math.min(MAX_CH, planes.length);
    const levels = Math.floor(Math.log2(Math.max(W, H))) + 1;
    if (!this.tex || this.W !== W || this.H !== H || this.C !== C) {
      if (this.tex) gl.deleteTexture(this.tex);
      this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
      this.fmt = texFormat(gl, caps);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, this.fmt.internal, W, H, C);
      this.W = W; this.H = H; this.C = C; this.levels = levels;
      this.applyFilter();
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    for (let c = 0; c < C; c++) {
      let src = planes[c], w = W, h = H;
      for (let l = 0; l < levels; l++) {
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, c, w, h, 1, this.fmt.format, this.fmt.type, forUpload(this.fmt, src));
        if (l < levels - 1) { const r = halve(src, w, h); src = r.d; w = r.w; h = r.h; }
      }
    }
  }

  applyFilter() {
    const { gl, ext } = this.ctx;
    if (!this.tex) return;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, this.smooth ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (ext.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  }

  setSmooth(on) { this.smooth = !!on; this.applyFilter(); }

  // For saved pictures at one screen pixel per image pixel or larger: read the image itself only. Some graphics
  // drivers otherwise mix in the half-size copy at exactly 1:1, which softens "Original pixels" pictures.
  setExact(on) {
    const { gl, ext } = this.ctx;
    if (!this.tex) return;
    if (!on) return this.applyFilter();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, this.smooth ? gl.LINEAR : gl.NEAREST);
    if (ext.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 1);
  }

  // view: { scale, offX, offY } in screen pixels of the target; tile from renderTiled or the whole canvas
  draw(view, chans, opts, tile) {
    const gl = this.ctx.gl, u = this.prog.uni;
    gl.useProgram(this.prog.p);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex); gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lut); gl.uniform1i(u.uLuts, 1);
    gl.uniform2f(u.uSize, this.dispW || this.W, this.dispH || this.H);
    gl.uniform2f(u.uOffset, view.offX, view.offY);
    gl.uniform1f(u.uScale, view.scale);
    gl.uniform2f(u.uFrag0, tile.x, tile.y);
    gl.uniform1f(u.uFullH, tile.fullH);
    gl.uniform3fv(u.uBg, opts.bg || [0, 0, 0]);
    gl.uniform1f(u.uMaxBlend, opts.blend === 'max' ? 1 : 0);
    const r = opts.rot || { a: 0, fx: 1, fy: 1 };
    gl.uniform2f(u.uRot, Math.cos(r.a), Math.sin(r.a)); gl.uniform2f(u.uFlip, r.fx, r.fy);
    setChannelUniforms(gl, u, chans.slice(0, this.C), lutIndex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() { const gl = this.ctx.gl; if (this.tex) gl.deleteTexture(this.tex); this.tex = null; }
}

// 2 x 2 average (handles odd sizes by repeating the last row / column)
export function halve(src, w, h) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), d = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1);
      d[y * W + x] = (src[y0 * w + x0] + src[y0 * w + x1] + src[y1 * w + x0] + src[y1 * w + x1] + 2) >> 2;
    }
  }
  return { d, w: W, h: H };
}
