// SPDX-License-Identifier: GPL-3.0-or-later
// Small UI building blocks: icons, ? tips, sliders, segmented controls, histogram with handles, color picker.
import { useState, useRef, useEffect, useLayoutEffect } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { TIPS } from './help.js';
import { LUTS, lutColor } from '../render/gl.js';

const P = {
  open: 'M3.5 18.5v-13h6l1.8 2.7h9.2v10.3zM3.5 11.4h17',
  help: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM9.2 9.8c.2-3.5 5.6-3.3 5.6-.1 0 2-2.8 2-2.8 4.2M12 16.8v.01',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  panel: 'M4 4h16v16H4zM15 4v16',
  eye: 'M2.5 12Q12 2.5 21.5 12 12 21.5 2.5 12zM12 14.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z',
  eyeOff: 'M2.5 12Q12 2.5 21.5 12 12 21.5 2.5 12zM5 19.5 19 4.5',
  fit: 'M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5M9 9h6v6H9z',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  scalebar: 'M3 17h18M3 13v8M21 13v8M8 17v-2M13 17v-2',
  save: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  video: 'M3 9h11.5v9.5H3zM14.5 12.5l6-3v8.5l-6-3M5.5 6H12',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  auto: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  layers: 'M12 3 2 8l10 5 10-5zM2 13l10 5 10-5M2 18l10 5 10-5',
  chevron: 'M6 9l6 6 6-6',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
  play: 'M8 5.5v13l10.5-6.5z',
  export: 'M12 15V3.5M7.5 8 12 3.5 16.5 8M4.5 14v6.5h15V14',
  reset: 'M6 7.5a7.5 7.5 0 1 1-1.4 5.5M5.5 3.5v4.4h4.4',
  rotl: 'M6 7.5a7.5 7.5 0 1 1-1.4 5.5M5.5 3.5v4.4h4.4',
  rotr: 'M18 7.5a7.5 7.5 0 1 0 1.4 5.5M18.5 3.5v4.4h-4.4',
  fliph: 'M12 3v18M9 7 3 12l6 5zM15 7l6 5-6 5z',
  flipv: 'M3 12h18M7 9l5-6 5 6zM7 15l5 6 5-6z',
  spark: 'M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z',
  info: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 11.4v5.2M12 7.7v.01',
  sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4',
};
export function Icon({ n, size = 18, stroke = 1.7 }) {
  return <svg class="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={P[n]} /></svg>;
}

export function Logo({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs><linearGradient id="pxg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3EE6E0" /><stop offset="1" stop-color="#7C8CFF" /></linearGradient></defs>
      {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={3 + c * 9} y={3 + r * 9} width="7" height="7" rx="1.6" fill="url(#pxg)" opacity={0.25 + 0.25 * ((r + c) % 3)} />))}
      <circle cx="16" cy="16" r="8.2" fill="none" stroke="url(#pxg)" stroke-width="2.4" />
      <circle cx="16" cy="16" r="3" fill="#3EE6E0" />
    </svg>
  );
}

// "?" with a plain-language explanation on hover, focus or tap
export function Q({ k, text, side = 'left' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null), tipRef = useRef(null);
  const [pos, setPos] = useState(null);
  const msg = text || TIPS[k] || '';
  useLayoutEffect(() => {
    if (!open || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect(), w = 280;
    let x = side === 'left' ? r.left - w - 10 : r.right + 10;
    if (x < 8) x = Math.min(window.innerWidth - w - 8, r.right + 10);
    if (x + w > window.innerWidth - 8) x = Math.max(8, r.left - w - 10);
    const h = tipRef.current ? tipRef.current.offsetHeight : 80;
    const y = Math.min(window.innerHeight - h - 8, Math.max(8, r.top + r.height / 2 - h / 2));
    setPos({ x, y });
    // re-measure once the tip has its real height
    requestAnimationFrame(() => { if (tipRef.current) { const hh = tipRef.current.offsetHeight; setPos({ x, y: Math.min(window.innerHeight - hh - 8, Math.max(8, r.top + r.height / 2 - hh / 2)) }); } });
  }, [open]);
  if (!msg) return null;
  return (
    <span class="q" ref={ref} tabIndex={0} role="button" aria-label="What is this?"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
      ?
      {open && createPortal(<span class="tip" ref={tipRef} style={pos ? { left: `${pos.x}px`, top: `${pos.y}px` } : { visibility: 'hidden', left: '0px', top: '0px' }}>{msg}</span>, document.body)}
    </span>
  );
}

export function Row({ label, k, children, wide }) {
  return <div class={'row' + (wide ? ' wide' : '')}><div class="rowl"><span>{label}</span>{k && <Q k={k} />}</div><div class="rowc">{children}</div></div>;
}

export function Seg({ value, options, onChange, small }) {
  return (
    <div class={'seg' + (small ? ' small' : '')} role="radiogroup">
      {options.map(([v, l, title]) => <button key={v} role="radio" aria-checked={value === v} class={value === v ? 'on' : ''} title={title || ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

export function Toggle({ on, onChange, label }) {
  return <button class={'tog' + (on ? ' on' : '')} role="switch" aria-checked={!!on} onClick={() => onChange(!on)}><span class="knob" />{label && <span class="togl">{label}</span>}</button>;
}

export function Slider({ value, min, max, step = 0.01, onChange, fmt, width }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div class="sl" style={width ? { width: `${width}px` } : null}>
      <input type="range" min={min} max={max} step={step} value={value} style={{ '--p': `${pct}%` }} onInput={(e) => onChange(+e.currentTarget.value)} />
      {fmt !== false && <span class="num">{fmt ? fmt(value) : value}</span>}
    </div>
  );
}

// two-handle range (0..1)
export function Range2({ lo, hi, onChange, label }) {
  const ref = useRef(null);
  const drag = (which) => (e) => {
    e.preventDefault();
    const el = ref.current, move = (ev) => {
      const r = el.getBoundingClientRect(), v = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      if (which === 0) onChange(Math.min(v, hi - 0.01), hi); else onChange(lo, Math.max(v, lo + 0.01));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return (
    <div class="r2"><span class="r2l">{label}</span>
      <div class="r2t" ref={ref}>
        <div class="r2f" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
        <span class="r2h" style={{ left: `${lo * 100}%` }} onPointerDown={drag(0)} />
        <span class="r2h" style={{ left: `${hi * 100}%` }} onPointerDown={drag(1)} />
      </div>
    </div>
  );
}

// Histogram (log counts) with draggable black / white points and the gamma curve
export function Histogram({ ch, max, onLevels }) {
  const cv = useRef(null), W = 268, H = 70;
  useEffect(() => {
    const c = cv.current; if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const x = c.getContext('2d'); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
    const nb = Math.max(2, Math.round(max * 4096)), bins = new Float32Array(W);
    if (nb >= W) { for (let i = 0; i < nb; i++) bins[Math.min(W - 1, Math.floor(i / nb * W))] += ch.hist[i]; }
    else {
      // fewer bins than pixels (e.g. 8- or 12-bit data): spread each bin over its pixels; empty bins between
      // used values (from scaling) are skipped so the outline stays smooth
      let last = 0;
      for (let x = 0; x < W; x++) { const b = ch.hist[Math.min(nb - 1, Math.floor(x / W * nb))]; if (b) last = b; bins[x] = b || last; }
    }
    let m = 0; for (const b of bins) m = Math.max(m, Math.log1p(b));
    const col = ch.lut ? '#c9ced8' : ch.color;
    x.beginPath(); x.moveTo(0, H);
    for (let i = 0; i < W; i++) x.lineTo(i, H - 2 - (Math.log1p(bins[i]) / (m || 1)) * (H - 8));
    x.lineTo(W, H); x.closePath();
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, col + 'cc'); g.addColorStop(1, col + '22');
    x.fillStyle = g; x.fill();
    // gamma curve between the handles
    const bx = ch.black / max * W, wx = ch.white / max * W;
    x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 1.2; x.beginPath();
    for (let i = 0; i <= 40; i++) { const t = i / 40, px = bx + (wx - bx) * t, py = H - 2 - Math.pow(t, ch.gamma) * (H - 8); i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
  }, [ch.hist, ch.black, ch.white, ch.gamma, ch.color, ch.lut, max]);
  const wrap = useRef(null);
  const drag = (which) => (e) => {
    e.preventDefault(); e.stopPropagation();
    const move = (ev) => {
      const r = wrap.current.getBoundingClientRect(), v = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * max;
      if (which === 0) onLevels(Math.min(v, ch.white - max * 0.002), ch.white); else onLevels(ch.black, Math.max(v, ch.black + max * 0.002));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); move(e);
  };
  return (
    <div class="hist" ref={wrap}>
      <canvas ref={cv} style={{ width: `${W}px`, height: `${H}px` }} />
      <span class="hh b" style={{ left: `${Math.min(100, ch.black / max * 100)}%` }} onPointerDown={drag(0)} title="Black point" />
      <span class="hh w" style={{ left: `${Math.min(100, ch.white / max * 100)}%` }} onPointerDown={drag(1)} title="White point" />
    </div>
  );
}

const SWATCHES = ['#4F7BFF', '#3EE6E0', '#3DFF7A', '#C8FF3D', '#FFD23D', '#FF9A3D', '#FF5A3D', '#FF3D7A', '#FF3DF0', '#C77DFF', '#FFFFFF', '#9AA3B5'];
export function ColorPicker({ ch, onPick, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    setTimeout(() => window.addEventListener('pointerdown', h), 0);
    return () => window.removeEventListener('pointerdown', h);
  }, []);
  return (
    <div class="cpop glass" ref={ref}>
      <div class="cpt">Color</div>
      <div class="sw">{SWATCHES.map((c) => <button key={c} class={!ch.lut && ch.color === c ? 'on' : ''} style={{ background: c }} title={c} onClick={() => onPick({ color: c, lut: null })} />)}
        <label class="swc" title="Any color"><input type="color" value={ch.color} onInput={(e) => onPick({ color: e.currentTarget.value.toUpperCase(), lut: null })} />+</label>
      </div>
      <div class="cpt">Lookup table <Q k="color" /></div>
      <div class="luts">{LUTS.map((l) => (
        <button key={l} class={ch.lut === l ? 'on' : ''} onClick={() => onPick({ lut: l })}>
          <span class="lg" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${lutColor(l, t).map(Math.round).join(',')})`).join(',')})` }} />{l[0].toUpperCase() + l.slice(1)}
        </button>))}
      </div>
    </div>
  );
}

export function Progress({ frac, text, onCancel }) {
  return (
    <div class="prog glass">
      <div class="pt"><span>{text}</span><span class="num">{Math.round((frac || 0) * 100)}%</span></div>
      <div class="pb"><div style={{ width: `${(frac || 0) * 100}%` }} /></div>
      {onCancel && <button class="btn ghost sm" onClick={onCancel}>Cancel</button>}
    </div>
  );
}

// **bold** in plain strings
export function Rich({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p))}</>;
}
