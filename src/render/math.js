// SPDX-License-Identifier: GPL-3.0-or-later
// Small matrix / quaternion helpers and the orbit camera (column-major 4 x 4 matrices, like WebGL).
export const mat4 = {
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  },
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far);
    return o;
  },
  ortho(l, r, b, t, n, f) {
    const o = new Float32Array(16);
    o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
    o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1;
    return o;
  },
  translate(x, y, z) { const o = mat4.identity(); o[12] = x; o[13] = y; o[14] = z; return o; },
  identity() { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; },
  fromQuat(q) {
    const [x, y, z, w] = q, o = new Float32Array(16);
    o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y + z * w); o[2] = 2 * (x * z - y * w);
    o[4] = 2 * (x * y - z * w); o[5] = 1 - 2 * (x * x + z * z); o[6] = 2 * (y * z + x * w);
    o[8] = 2 * (x * z + y * w); o[9] = 2 * (y * z - x * w); o[10] = 1 - 2 * (x * x + y * y); o[15] = 1;
    return o;
  },
  invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    det = det ? 1 / det : 0;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  },
};

export const quat = {
  axisAngle(ax, a) { const s = Math.sin(a / 2), l = Math.hypot(...ax) || 1; return [ax[0] / l * s, ax[1] / l * s, ax[2] / l * s, Math.cos(a / 2)]; },
  mul(a, b) {
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  },
  norm(q) { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); },
  rotate(q, v) {   // rotate vector v by q
    const p = quat.mul(quat.mul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]);
    return [p[0], p[1], p[2]];
  },
  conj(q) { return [-q[0], -q[1], -q[2], q[3]]; },
  slerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    if (d < 0) { b = b.map((v) => -v); d = -d; }
    if (d > 0.9995) return quat.norm(a.map((v, i) => v + (b[i] - v) * t));
    const th = Math.acos(d), s = Math.sin(th);
    return a.map((v, i) => (v * Math.sin((1 - t) * th) + b[i] * Math.sin(t * th)) / s);
  },
};

// Orbit camera: the volume turns (q) in front of a camera at distance dist; pan moves the view.
export class Camera {
  constructor() { this.reset(); this.fov = 30 * Math.PI / 180; this.ortho = false; }
  reset() { this.q = [0, 0, 0, 1]; this.dist = 2.9; this.pan = [0, 0]; }
  clone() { const c = new Camera(); c.q = [...this.q]; c.dist = this.dist; c.pan = [...this.pan]; c.fov = this.fov; c.ortho = this.ortho; c.shift = this.shift ? [...this.shift] : null; return c; }
  set(o) { this.q = [...o.q]; this.dist = o.dist; this.pan = [...o.pan]; this.ortho = o.ortho; }
  view() { return mat4.mul(mat4.translate(this.pan[0], this.pan[1], -this.dist), mat4.fromQuat(this.q)); }
  proj(aspect) {
    let P;
    if (this.ortho) {
      const h = this.dist * Math.tan(this.fov / 2);
      P = mat4.ortho(-h * aspect, h * aspect, -h, h, 0.01, this.dist + 10);
    } else P = mat4.perspective(this.fov, aspect, Math.max(0.01, this.dist - 2), this.dist + 2);
    // lens shift: centre the volume in the free part of the screen (not under the panels)
    return this.shift ? mat4.mul(mat4.translate(this.shift[0], this.shift[1], 0), P) : P;
  }
  viewProj(aspect) { return mat4.mul(this.proj(aspect), this.view()); }
  // turn by screen-space drag (pixels) around the screen axes
  orbit(dx, dy, speed = 0.008) {
    if (dx) this.q = quat.norm(quat.mul(quat.axisAngle([0, 1, 0], dx * speed), this.q));
    if (dy) this.q = quat.norm(quat.mul(quat.axisAngle([1, 0, 0], dy * speed), this.q));
  }
  roll(a) { this.q = quat.norm(quat.mul(quat.axisAngle([0, 0, 1], a), this.q)); }
  zoom(f) { this.dist = Math.min(20, Math.max(0.25, this.dist * f)); }
  // a light slightly above and to the left of the viewer, in volume (world) coordinates
  lightDir() {
    const v = quat.rotate(quat.conj(this.q), [-0.35, 0.45, 1]);
    const l = Math.hypot(...v); return v.map((x) => x / l);
  }
  // preset orientations: top (XY), front (XZ), side (YZ), and a 3/4 view
  preset(name) {
    this.pan = [0, 0];
    const R = (ax, a) => quat.axisAngle(ax, a);
    if (name === 'xy') this.q = [0, 0, 0, 1];
    else if (name === 'xz') this.q = R([1, 0, 0], -Math.PI / 2);
    else if (name === 'yz') this.q = quat.mul(R([0, 1, 0], -Math.PI / 2), R([1, 0, 0], -Math.PI / 2));
    else this.q = quat.norm(quat.mul(R([1, 0, 0], -0.55), R([0, 0, 1], -0.5)));
  }
}
