// SPDX-License-Identifier: GPL-3.0-or-later
// Video plans: which channels are shown at each moment, the user's own camera path (key views), and frame sizes.
// Pure functions, so they can be tested without a browser.
import { quat } from '../render/math.js';

export const CHANNEL_STYLES = [
  { id: 'all', name: 'All together', hint: 'The chosen channels merged for the whole video.' },
  { id: 'onebyone', name: 'One by one, then merged', hint: 'Each channel alone in turn, then all of them together.' },
  { id: 'buildup', name: 'Build up', hint: 'Adds one channel at a time: C1, then C1 + C2, and so on.' },
  { id: 'mergedfirst', name: 'Merged, then one by one', hint: 'Starts with all channels together, then shows each alone.' },
  { id: 'grid', name: 'Side by side', hint: 'Each channel in its own panel next to the merge, all turning together.' },
];

// The list of channel sets shown one after the other. `order` lists the chosen channel indices in order.
export function channelSteps(style, order) {
  const n = order.length;
  if (!n) return [[]];
  if (style === 'onebyone') return n > 1 ? [...order.map((c) => [c]), [...order]] : [[...order]];
  if (style === 'buildup') return order.map((_, i) => order.slice(0, i + 1));
  if (style === 'mergedfirst') return n > 1 ? [[...order], ...order.map((c) => [c])] : [[...order]];
  return [[...order]];   // 'all' and 'grid'
}

// What to show at time t (seconds): step `a`, and while a change is under way, the next step `b` faded in by `mix`.
// The fade happens at the start of each step after the first.
export function stepAt(t, stepDur, nSteps, fade = 0.5) {
  const i = Math.min(nSteps - 1, Math.max(0, Math.floor(t / stepDur)));
  const into = t - i * stepDur, f = Math.min(fade, stepDur * 0.5);
  if (i > 0 && f > 0 && into < f) { const x = into / f; return { a: i - 1, b: i, mix: x * x * (3 - 2 * x) }; }
  return { a: i, b: i, mix: 0 };
}

// Channel list with only the channels in `set` switched on (levels and colors kept).
export function chansWith(chans, set) {
  const on = new Set(set);
  return chans.map((c, i) => ({ ...c, visible: on.has(i) }));
}

// Panel layout for the side by side style. Panels fill the whole frame; the grid is chosen so that the
// shorter side of each panel is as long as possible (the sample stays as large as possible).
export function gridLayout(n, W, H) {
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const tw = 2 * Math.floor(W / cols / 2), th = 2 * Math.floor(H / rows / 2);
    const score = Math.min(tw, th), empty = cols * rows - n;
    if (!best || score > best.score || (score === best.score && empty < best.empty)) best = { cols, rows, tw, th, score, empty };
  }
  const { cols, rows, tw, th } = best;
  const ox = Math.floor((W - cols * tw) / 2), oy = Math.floor((H - rows * th) / 2);
  const cells = [];
  for (let k = 0; k < n; k++) {
    const r = Math.floor(k / cols), c = k % cols;
    const inRow = r === rows - 1 ? n - r * cols : cols;     // centre a shorter last row
    const rx = Math.floor((cols - inRow) * tw / 2);
    cells.push({ x: ox + rx + c * tw, y: oy + r * th, w: tw, h: th });
  }
  return { tw, th, cells };
}

// Frame size from the shape and the short side (even numbers, as video encoders need).
export const SHAPES = [['16:9', 'Wide 16:9'], ['1:1', 'Square'], ['9:16', 'Phone 9:16'], ['4:3', '4:3']];
export function frameSize(shape, short) {
  const [a, b] = shape.split(':').map(Number);
  const even = (x) => 2 * Math.round(x / 2);
  return a >= b ? [even(short * a / b), short] : [short, even(short * b / a)];
}

// The user's own camera path: smooth moves from one saved view to the next, each move taking the same time.
// With `back`, the path ends by returning to the first view (a loop).
export function keyCamera(keys, u, base, back = false) {
  const c = base.clone();
  if (!keys.length) return c;
  const pts = back && keys.length > 1 ? [...keys, keys[0]] : keys;
  if (pts.length === 1) { c.q = [...pts[0].q]; c.dist = pts[0].dist; c.pan = [...pts[0].pan]; return c; }
  const segs = pts.length - 1, x = Math.min(segs, Math.max(0, u * segs)), i = Math.min(segs - 1, Math.floor(x));
  let t = x - i; t = t * t * (3 - 2 * t);   // ease in and out of every view
  const A = pts[i], B = pts[i + 1];
  c.q = quat.norm(quat.slerp(A.q, B.q, t));
  c.dist = A.dist * Math.pow(B.dist / A.dist, t);
  c.pan = [A.pan[0] + (B.pan[0] - A.pan[0]) * t, A.pan[1] + (B.pan[1] - A.pan[1]) * t];
  return c;
}
