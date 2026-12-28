// SPDX-License-Identifier: GPL-3.0-or-later
// The "Licenses" window: what PixxCell may be used for, and the license of every open source part inside this page.
// The text is THIRD_PARTY_NOTICES.md, put into the page when it is built, so it is there without internet too.
import { useState, useEffect } from 'preact/hooks';
import { createPortal } from 'preact/compat';

const [INTRO, ...PARTS] = __NOTICES__.split(/\n## /);
const linked = (t) => t.split(/(https?:\/\/[^\s)]+?(?=[.,)]*(?:\s|$)))/).map((s, i) => (i % 2 ? <a key={i} href={s} target="_blank" rel="noopener">{s}</a> : s));
const plain = (t) => t.replace(/```\n?/g, '').replace(/`/g, '').trim();

export function LegalLink({ Modal }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!open) return undefined; const h = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }; window.addEventListener('keydown', h, true); return () => window.removeEventListener('keydown', h, true); }, [open]);
  return <>
    <a href="#licenses" title="What you may do with PixxCell, and the open source parts in it" onClick={(e) => { e.preventDefault(); setOpen(true); }}>Licenses</a>
    {open && createPortal(<Modal title="Licenses and credits" icon="info" onClose={() => setOpen(false)} wide>
      <div class="legal">
        {INTRO.split('\n\n').slice(1).filter((p) => p.trim()).map((p, i) => <p key={i}>{linked(plain(p))}</p>)}
        {PARTS.map((p) => { const k = p.indexOf('\n'); return <details key={k + p.slice(0, 20)}><summary>{p.slice(0, k)}</summary><pre>{linked(plain(p.slice(k)))}</pre></details>; })}
      </div>
    </Modal>, document.body)}
  </>;
}
