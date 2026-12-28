// SPDX-License-Identifier: GPL-3.0-or-later
// One-click video: every frame is rendered off screen at full quality and encoded with WebCodecs (MP4 / H.264,
// or WebM / VP9 when H.264 is not available). Old browsers without WebCodecs fall back to MediaRecorder (WebM).
import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4Target } from 'mp4-muxer';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmTarget } from 'webm-muxer';
import { quat } from '../render/math.js';
import { GIFEncoder, quantize, applyPalette } from 'gifenc/dist/gifenc.esm.js';
import { Zip, ZipPassThrough } from 'fflate';

// Some encoders (Firefox on Windows) send frames without the decoder setup the MP4 file needs. These helpers
// rebuild it from the H.264 parameter sets (SPS/PPS) inside the first key frame.
function nalUnits(b) {
  // length-prefixed form, when the lengths tile the whole buffer exactly
  const lp = []; let i = 0;
  while (i + 4 <= b.length) { const n = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0; if (!n || i + 4 + n > b.length) break; lp.push(b.subarray(i + 4, i + 4 + n)); i += 4 + n; }
  if (i === b.length && lp.length) return { annexb: false, units: lp };
  const out = []; let start = -1; i = 0;   // otherwise start-code form
  while (i + 2 < b.length) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) {
      if (start >= 0) { let e = i; while (e > start && b[e - 1] === 0) e--; out.push(b.subarray(start, e)); }
      i += 3; start = i;
    } else i++;
  }
  if (start >= 0 && start < b.length) out.push(b.subarray(start));
  return { annexb: true, units: out };
}
function lengthPrefixed(units) {
  const out = new Uint8Array(units.reduce((a, u) => a + 4 + u.length, 0));
  let o = 0;
  for (const u of units) { out[o] = u.length >>> 24; out[o + 1] = (u.length >> 16) & 255; out[o + 2] = (u.length >> 8) & 255; out[o + 3] = u.length & 255; out.set(u, o + 4); o += 4 + u.length; }
  return out;
}
function avcConfig(sps, pps) {
  const b = new Uint8Array(11 + sps.length + pps.length);
  b.set([1, sps[1], sps[2], sps[3], 0xff, 0xe1, sps.length >> 8, sps.length & 255]); b.set(sps, 8);
  const o = 8 + sps.length; b.set([1, pps.length >> 8, pps.length & 255], o); b.set(pps, o + 3);
  return b;
}

async function pickCodec(W, H, fps, bitrate, webmOnly = false) {
  if (typeof VideoEncoder === 'undefined') return null;
  const tries = webmOnly ? [['vp09.00.51.08', 'webm'], ['vp09.00.41.08', 'webm'], ['vp8', 'webm']] : [
    ['avc1.640034', 'mp4'], ['avc1.640033', 'mp4'], ['avc1.640028', 'mp4'], ['avc1.4d0034', 'mp4'], ['avc1.42003e', 'mp4'],
    ['vp09.00.51.08', 'webm'], ['vp09.00.41.08', 'webm'], ['vp8', 'webm'],
  ];
  for (const [codec, container] of tries) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference', 'prefer-software']) {
      const config = { codec, width: W, height: H, bitrate, framerate: fps, hardwareAcceleration, ...(container === 'mp4' ? { avc: { format: 'avc' } } : {}) };
      try { const r = await VideoEncoder.isConfigSupported(config); if (r.supported) return { config: r.config || config, container }; } catch { /* next */ }
    }
  }
  return null;
}

// frame(i) must return a canvas (OffscreenCanvas or HTMLCanvasElement) of size W x H holding frame i
export async function recordVideo(args) {
  if (args.output === 'gif') return recordGIF(args);
  if (args.output === 'png') return recordPNGs(args);
  try { return await encodeVideo(args); }
  catch (e) {
    if (!e.noSetup) throw e;
    return await encodeVideo({ ...args, webmOnly: true });   // H.264 without a usable setup: make WebM instead
  }
}

async function encodeVideo({ W, H, fps, frames, frame, onProgress, isCancelled, quality = 'high', webmOnly = false }) {
  W -= W % 2; H -= H % 2;   // encoders need even sizes
  const bitrate = Math.round(W * H * fps * (quality === 'high' ? 0.22 : 0.12));
  const pick = await pickCodec(W, H, fps, bitrate, webmOnly);
  if (!pick) return recordWithMediaRecorder({ W, H, fps, frames, frame, onProgress, isCancelled });
  const target = pick.container === 'mp4' ? new Mp4Target() : new WebmTarget();
  const muxer = pick.container === 'mp4'
    ? new Mp4Muxer({ target, video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory' })
    : new WebmMuxer({ target, video: { codec: pick.config.codec.startsWith('vp8') ? 'V_VP8' : 'V_VP9', width: W, height: H, frameRate: fps } });
  let failure = null;
  const dur = Math.round(1e6 / fps);
  const isMp4 = pick.container === 'mp4';
  // The MP4 decoder setup is built from the parameter sets (SPS/PPS) in the first key frame, because some
  // browsers send none (Firefox on Windows) or a damaged one (Firefox on Linux adds a stray byte).
  let setup = null, encCfg = null;
  const output = (chunk, meta) => {
    if (!isMp4) { muxer.addVideoChunk(chunk, meta); return; }
    if (meta && meta.decoderConfig && !encCfg) encCfg = meta.decoderConfig;
    const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
    const { annexb, units } = nalUnits(data);
    let m;
    if (!setup) {
      const sps = units.find((u) => (u[0] & 31) === 7), pps = units.find((u) => (u[0] & 31) === 8);
      if (sps && pps) setup = { ...(encCfg || {}), codec: 'avc1.' + [...sps.subarray(1, 4)].map((x) => x.toString(16).padStart(2, '0')).join(''), codedWidth: W, codedHeight: H, description: avcConfig(sps, pps) };
      else if (encCfg) setup = encCfg;
      else { const e = new Error('The video encoder gave no setup data.'); e.noSetup = true; throw e; }
      m = { decoderConfig: setup };
    }
    held.push({ data: annexb ? lengthPrefixed(units) : data, type: chunk.type, pts: chunk.timestamp, meta: m });
  };
  // MP4 samples are written at the end, so frames the encoder sent out of order (Firefox uses B-frames) get
  // correct decode times: decode slot n is shifted by the largest reorder delay so no frame decodes after it shows.
  const held = [];
  const writeHeld = () => {
    let D = 0;
    held.forEach((h, n) => { D = Math.max(D, Math.ceil(n - h.pts / dur - 1e-6)); });
    held.forEach((h, n) => {
      const dts = n * dur, pts = h.pts + D * dur;
      muxer.addVideoChunkRaw(h.data, h.type, pts, dur, h.meta, pts - dts);
    });
  };
  const enc = new VideoEncoder({ output: (chunk, meta) => { try { output(chunk, meta); } catch (e) { failure = failure || e; } }, error: (e) => { failure = e; } });
  enc.configure(pick.config);
  for (let i = 0; i < frames; i++) {
    if (isCancelled && isCancelled()) { try { enc.close(); } catch { /* closed */ } return null; }
    if (failure) { try { enc.close(); } catch { /* closed */ } throw failure; }
    const cv = await frame(i);
    const vf = new VideoFrame(cv, { timestamp: i * dur, duration: dur });
    enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
    vf.close();
    while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (onProgress) onProgress((i + 1) / frames);
  }
  await enc.flush();
  if (failure) throw failure;
  if (isMp4) writeHeld();
  muxer.finalize();
  const mime = pick.container === 'mp4' ? 'video/mp4' : 'video/webm';
  return { blob: new Blob([target.buffer], { type: mime }), ext: pick.container, codec: pick.config.codec };
}

async function recordWithMediaRecorder({ W, H, fps, frames, frame, onProgress, isCancelled }) {
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d');
  if (!out.captureStream || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video. Please use a recent Chrome, Edge, Firefox or Safari.');
  const stream = out.captureStream(0), track = stream.getVideoTracks()[0];
  const mime = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(W * H * fps * 0.2) });
  const parts = []; rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.start();
  for (let i = 0; i < frames; i++) {
    if (isCancelled && isCancelled()) { rec.stop(); return null; }
    const t0 = performance.now();
    ctx.drawImage(await frame(i), 0, 0);
    if (track.requestFrame) track.requestFrame();
    const wait = 1000 / fps - (performance.now() - t0);
    await new Promise((r) => setTimeout(r, Math.max(0, wait)));
    if (onProgress) onProgress((i + 1) / frames);
  }
  rec.stop(); await stopped;
  const type = rec.mimeType || 'video/webm';
  return { blob: new Blob(parts, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', codec: type };
}

// Animated GIF (plays in slides and chats without a video player). One color table per frame.
async function recordGIF({ W, H, fps, frames, frame, onProgress, isCancelled, loop = true }) {
  const gif = GIFEncoder(), delay = Math.round(1000 / fps);
  for (let i = 0; i < frames; i++) {
    if (isCancelled && isCancelled()) return null;
    const cv = await frame(i), px = cv.getContext('2d').getImageData(0, 0, W, H).data;
    const pal = quantize(px, 256), idx = applyPalette(px, pal);
    gif.writeFrame(idx, W, H, { palette: pal, delay, repeat: loop ? 0 : -1 });
    if (onProgress) onProgress((i + 1) / frames);
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }
  gif.finish();
  return { blob: new Blob([gif.bytes()], { type: 'image/gif' }), ext: 'gif', codec: 'gif' };
}

// Every frame as a PNG picture, packed in one ZIP file, for video editors.
async function recordPNGs({ W, H, frames, frame, onProgress, isCancelled, stem = 'frame' }) {
  const parts = []; let err = null;
  const zip = new Zip((e, chunk) => { if (e) err = e; else parts.push(chunk); });
  const digits = Math.max(4, String(frames).length);
  for (let i = 0; i < frames; i++) {
    if (isCancelled && isCancelled()) return null;
    const cv = await frame(i);
    const blob = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/png' }) : await new Promise((r) => cv.toBlob(r, 'image/png'));
    const f = new ZipPassThrough(`${stem}_${String(i + 1).padStart(digits, '0')}.png`);   // PNG is already compressed
    zip.add(f); f.push(new Uint8Array(await blob.arrayBuffer()), true);
    if (err) throw err;
    if (onProgress) onProgress((i + 1) / frames);
  }
  zip.end();
  return { blob: new Blob(parts, { type: 'application/zip' }), ext: 'zip', codec: 'png' };
}

// Camera paths. Each returns the camera state for progress u in [0, 1], starting from the current view `base`.
export const VIDEO_PRESETS = [
  { id: 'turntable', name: 'Turntable 360°', hint: 'One full turn around the vertical axis of the screen.' },
  { id: 'tumble', name: 'Tumble 360°', hint: 'One full turn around the horizontal axis: shows top and bottom.' },
  { id: 'rock', name: 'Rock ±30°', hint: 'Swings gently left and right, then back. Good for showing depth without losing orientation.' },
  { id: 'orbit', name: 'Tilted orbit', hint: 'A full turn while tilting up and down, like a drone flying around the sample.' },
  { id: 'zoomspin', name: 'Zoom in and turn', hint: 'Moves closer while turning half way round. Ends on a close-up.' },
  { id: 'reveal', name: 'Top view to 3D', hint: 'Starts looking straight down (like the microscope), then tilts to reveal depth and turns.' },
];
// `turns` (number of full turns or swings) and `dir` (1 or -1, the direction) default to the original paths.
export function presetCamera(id, base, u, { turns = 1, dir = 1 } = {}) {
  const c = base.clone();
  const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);
  const spin = (ax, a) => quat.norm(quat.mul(quat.axisAngle(ax, a), base.q));
  const T = 2 * Math.PI * turns * dir;
  if (id === 'still') return c;
  if (id === 'turntable') c.q = spin([0, 1, 0], T * u);
  else if (id === 'tumble') c.q = spin([1, 0, 0], T * u);
  else if (id === 'rock') c.q = spin([0, 1, 0], dir * (30 * Math.PI / 180) * Math.sin(2 * Math.PI * turns * u));
  else if (id === 'orbit') {
    const q1 = quat.axisAngle([0, 1, 0], T * u), q2 = quat.axisAngle([1, 0, 0], 0.35 * Math.sin(2 * Math.PI * turns * u));
    c.q = quat.norm(quat.mul(q2, quat.mul(q1, base.q)));
  } else if (id === 'zoomspin') { c.q = spin([0, 1, 0], dir * Math.PI * turns * ease(u)); c.dist = base.dist * (1 - 0.45 * ease(u)); }
  else if (id === 'reveal') {
    const top = [0, 0, 0, 1];
    const tilt = quat.axisAngle([1, 0, 0], -0.9 * ease(Math.min(1, u * 2)));
    const turn = quat.axisAngle([0, 1, 0], u < 0.5 ? 0 : dir * Math.PI * turns * ease((u - 0.5) * 2));
    c.q = quat.norm(quat.mul(turn, quat.mul(tilt, top)));
  }
  return c;
}
