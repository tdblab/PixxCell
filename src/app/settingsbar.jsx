// SPDX-License-Identifier: GPL-3.0-or-later
// The Save settings and Load settings buttons above the channels, and the note that says what was matched.
import { useState, useRef, useEffect } from 'preact/hooks';
import { download } from '../export/encode.js';
import { Icon, Q } from './ui.jsx';
import { COMPARE, saveChannels, readSettings, pickZoom, zoomOf, viewKind, useChannels, swapLevels } from './settings.js';

const list = (a) => a.join(', ');
// chans and setChans: the channels of the open image; show(): opens the Channels tab; stem: file name without its ending
export function useSettings({ chans, setChans, info, active, mode, mip, say, show, stem }) {
  const [note, setNote] = useState(null), both = useRef(null), waiting = useRef(null), key = active && info ? `${active.id}:${active.si}` : '';
  const apply = (S, pick = null) => {
    show(); let set = S.channels, extra = [];
    if (S.from === 'aligner') {
      const p = pick ? { set: pick } : pickZoom(S, info);
      if (!p) { const z = zoomOf(info), names = S.zooms.map((q) => q.zoom); setNote({ ask: S, text: z?.clash ? `The image file says it was taken with ${z.clash[0]}x, but its name says ${z.clash[1]}x. Which settings should be used?` : z ? `This image was taken with ${z.x}x, but the file only has settings for ${list(names)}. Which ones should be used?` : `The file has settings for ${list(names)}, and this image does not say which objective was used. Which ones fit?` }); return; }
      set = p.set.channels; extra.push(pick ? `Used the ${p.set.zoom} settings, which you picked.` : `Used the ${p.set.zoom} settings: ${p.z.x}x is ${p.z.how}.`); if (info.Z > 1) extra.push('Single planes and max projection or 3D each get their own black and white.');
    }
    const r = useChannels(set, chans, viewKind(mode, mip, info.Z)); both.current = r.both.length ? { key, list: r.both } : null; if (r.matched.length) setChans(r.chans);
    setNote({ bad: !r.matched.length, lines: [r.matched.length ? `Matched: ${list(r.matched)}.` : 'No channel has the same name as one in the settings file, so nothing was changed. Rename the channels here, then load the file again.', r.missing.length && r.matched.length ? `Not found in the settings file, left as before: ${list(r.missing)}.` : '', r.broken.length ? `No usable black and white in the file for: ${list(r.broken)}.` : '', r.unused.length ? `In the settings file but not in this image: ${list(r.unused)}.` : '', ...(r.matched.length ? extra : [])].filter(Boolean) });
  };
  const load = async (file) => { try { const S = readSettings(await file.text()); if (!S) throw new Error('This is not a channel settings file from PixxCell or Embryo Aligner.'); apply(S); } catch (e) { setNote({ bad: true, lines: [e.message] }); } };
  const save = () => { download(new Blob([JSON.stringify(saveChannels(chans, info), null, 1)], { type: 'application/json' }), `${stem(info.name)}_channel_settings.json`); setNote({ lines: ['Saved. Load this file with another image to get the same colors and brightness.'] }); };
  // settings files among files that were dropped on the page: returns the other files
  const take = async (files) => {
    const rest = []; for (const f of files) { let S = null; if (/\.json$/i.test(f.name) && f.size < 5e6) { try { S = readSettings(await f.text()); } catch (e) { say(e.message, 'error'); continue; } } if (S) waiting.current = S; else rest.push(f); }
    if (waiting.current && !rest.length) { if (info) { const S = waiting.current; waiting.current = null; apply(S); } else say('Now open the image. These settings will be used for it.'); } return rest;
  };
  useEffect(() => { setNote(null); if (both.current && both.current.key !== key) both.current = null; if (key && waiting.current) { const S = waiting.current; waiting.current = null; apply(S); } }, [key]);
  useEffect(() => { if (!key || !both.current || both.current.key !== key) return; const n = swapLevels(both.current.list, chans, viewKind(mode, mip, info.Z)); if (n) setChans(n); }, [mode, mip, key]);
  return { note, setNote, apply, load, save, take };
}

export function SettingsBar({ S }) {
  const input = useRef(null), n = S.note;
  return <div class="setbar">
    <div class="setbtns"><button class="btn sm" onClick={S.save}><Icon n="save" size={14} /> Save settings</button><button class="btn sm" onClick={() => input.current.click()}><Icon n="open" size={14} /> Load settings</button><Q k="settings" /><input ref={input} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) S.load(f); }} /></div>
    <p class="note">{COMPARE}</p>
    {n && <div class={'setnote' + (n.bad ? ' bad' : '')} role="status"><button class="ib sm" title="Close" onClick={() => S.setNote(null)}><Icon n="close" size={13} /></button>
      {n.ask ? <><p>{n.text}</p><div class="setbtns">{n.ask.zooms.map((z) => <button key={z.zoom} class="btn sm" onClick={() => S.apply(n.ask, z)}>{z.zoom}</button>)}<button class="btn ghost sm" onClick={() => S.setNote(null)}>Cancel</button></div></> : n.lines.map((l, i) => <p key={i}>{l}</p>)}
    </div>}
  </div>;
}
