// Builds dist/manual.html: the full illustrated PixxCell manual (same text as the Help inside the app, plus
// screenshots). One self-contained page: pictures are embedded, so it works on GitHub Pages and offline.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { MANUAL, ILLUSTRATIONS } from './src/app/help.js';
import { SHOTS, SCREEN_LEGEND, QUICK_START } from './docs/manual_extras.js';

const img = (name) => {
  const p = `docs/jpg/${name}.jpg`;
  return existsSync(p) ? `data:image/jpeg;base64,${readFileSync(p).toString('base64')}` : '';
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rich = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const logo = `<svg width="34" height="34" viewBox="0 0 32 32"><defs><linearGradient id="pxg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3EE6E0"/><stop offset="1" stop-color="#7C8CFF"/></linearGradient></defs>${[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => `<rect x="${3 + c * 9}" y="${3 + r * 9}" width="7" height="7" rx="1.6" fill="url(#pxg)" opacity="${0.25 + 0.25 * ((r + c) % 3)}"/>`)).join('')}<circle cx="16" cy="16" r="8.2" fill="none" stroke="url(#pxg)" stroke-width="2.4"/><circle cx="16" cy="16" r="3" fill="#3EE6E0"/></svg>`;

const figure = (s, n) => `<figure><img loading="lazy" src="${img(s.img)}" alt="${esc(s.caption)}"><figcaption>Figure ${n}. ${rich(s.caption)}</figcaption></figure>`;
let fig = 0;
const sections = MANUAL.map((sec) => {
  const parts = sec.blocks.filter((b) => !(sec.id === 'screen' && b.list)).map((b) => b.p ? `<p>${rich(b.p)}</p>`
    : b.list ? `<ul>${b.list.map((li) => `<li>${rich(li)}</li>`).join('')}</ul>`
    : b.tip ? `<div class="tip"><span>i</span><div>${rich(b.tip)}</div></div>`
    : b.ill ? `<div class="ill">${ILLUSTRATIONS[b.ill]}</div>`
    : b.code ? `<pre class="code">${esc(b.code)}</pre>`
    : b.table ? `<div class="tbl"><table><thead><tr>${b.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.table.rows.map((r) => `<tr>${r.map((c) => `<td>${rich(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '');
  const shots = (SHOTS[sec.id] || []).map((s) => figure(s, ++fig));
  const legend = sec.id === 'screen' ? `<ol class="legend">${SCREEN_LEGEND.map((t) => `<li>${rich(t)}</li>`).join('')}</ol>` : '';
  const body = sec.id === 'screen' ? [...shots, legend, ...parts] : [...parts, ...shots];
  return `<section id="${sec.id}"><h2>${esc(sec.title)}</h2>${body.join('\n')}</section>`;
});

const NOTICES = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').replace(/```\n?/g, '').replace(/`/g, ''), LEGAL_CUT = NOTICES.indexOf('\n## ');
const LEGAL_INTRO = NOTICES.slice(0, LEGAL_CUT).split('\n\n').slice(1).filter((p) => p.trim()), LEGAL_PARTS = NOTICES.slice(LEGAL_CUT).replace(/^## /gm, '\n').trim();
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>PixxCell Viewer manual · view microscope images in your browser</title>
<meta name="description" content="The illustrated PixxCell Viewer manual, written for people new to microscopy. Designed by Tirtha Das Banerjee.">
<style>
:root{--bg:#07080B;--card:#0f1217;--line:rgba(255,255,255,.08);--text:#e6e8ee;--mute:#9aa1b0;--cyan:#3EE6E0}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.7 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--cyan)}
header{padding:56px 24px 40px;text-align:center;background:radial-gradient(ellipse at 50% 0,rgba(62,230,224,.13),transparent 60%)}
header .brand{display:inline-flex;align-items:center;gap:12px;font-size:40px;font-weight:700}
header .brand b{color:var(--cyan)}
header p{color:var(--mute);max-width:640px;margin:10px auto 0;font-size:17px}
.cta{display:inline-block;margin-top:22px;background:var(--cyan);color:#032423;font-weight:700;padding:11px 22px;border-radius:11px;text-decoration:none;box-shadow:0 0 30px rgba(62,230,224,.3)}
.wrap{display:grid;grid-template-columns:250px minmax(0,820px);gap:44px;justify-content:center;padding:0 24px 80px}
nav{position:sticky;top:20px;align-self:start;max-height:calc(100vh - 40px);overflow:auto;border:1px solid var(--line);border-radius:14px;padding:12px;background:var(--card)}
nav a{display:block;color:var(--mute);text-decoration:none;padding:6px 10px;border-radius:8px;font-size:14px}
nav a:hover{color:var(--text);background:rgba(255,255,255,.04)}
h2{font-size:26px;margin:54px 0 12px;padding-top:6px;border-top:1px solid var(--line)}
section:first-of-type h2{border-top:0;margin-top:10px}
p,li{color:#c8cdd8}b{color:#fff}
ul,ol{padding-left:22px}li{margin:6px 0}
.tip{display:flex;gap:12px;border:1px solid rgba(62,230,224,.35);background:rgba(62,230,224,.08);border-radius:12px;padding:12px 16px;margin:18px 0}
.tip span{flex:none;width:22px;height:22px;border-radius:50%;background:var(--cyan);color:#032423;font-weight:800;display:grid;place-items:center;font-size:13px;margin-top:3px}
.tip div{color:var(--text)}
.ill svg{width:100%;height:auto;display:block;margin:18px 0}
figure{margin:22px 0}figure img{width:100%;border-radius:12px;border:1px solid var(--line);display:block}
figcaption{color:var(--mute);font-size:14px;margin-top:8px}
.quick{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:8px 0 10px}
.quick div{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
.quick i{font-style:normal;display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--cyan);color:#032423;font-weight:800;margin-bottom:6px}
.quick > div > b{display:block;margin-bottom:4px}.quick small{color:var(--mute);font-size:13.5px;line-height:1.5;display:block}
ol.legend li::marker{color:var(--cyan);font-weight:800}
pre.code{background:var(--card);border:1px solid rgba(62,230,224,.35);border-radius:12px;padding:14px 16px;overflow-x:auto;font:15px/1.5 ui-monospace,Consolas,monospace;color:#fff;white-space:pre-wrap;word-break:break-all}
.tbl{overflow-x:auto;margin:16px 0}.tbl table{width:100%;border-collapse:collapse;font-size:14.5px}
.tbl th{text-align:left;color:var(--cyan);font-weight:700;border-bottom:1px solid rgba(62,230,224,.35);padding:8px 10px}
.tbl td{color:#c8cdd8;border-bottom:1px solid var(--line);padding:7px 10px;vertical-align:top}
footer{text-align:center;color:var(--mute);padding:30px;border-top:1px solid var(--line);font-size:14px}
@media(max-width:900px){.wrap{grid-template-columns:minmax(0,1fr);gap:24px;padding:0 14px 60px}main,nav,section{min-width:0}header{padding:36px 16px 28px}header .brand{flex-direction:column;gap:8px;font-size:30px;line-height:1.15}header p{font-size:16px}p,li,td,b,code{overflow-wrap:anywhere}img,svg,video{max-width:100%;height:auto}nav{position:static;max-height:none}.quick{grid-template-columns:1fr 1fr}}
.lic summary{cursor:pointer;font-weight:600}.lic pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.5 ui-monospace,Consolas,monospace;color:var(--mute);border:1px solid var(--line);border-radius:8px;padding:14px 16px;max-height:520px;overflow:auto}
@media print{nav,.cta{display:none}.wrap{grid-template-columns:1fr}body{background:#fff;color:#111}p,li{color:#222}b{color:#000}}
</style></head><body>
<header><div class="brand">${logo}<span>Pixx<b>Cell</b> Viewer manual</span></div>
<p>A simple, illustrated guide to looking at microscope images in 2D and 3D in your web browser. No microscopy or computer experience needed.</p>
<a class="cta" href="index.html">Open PixxCell Viewer</a></header>
<div class="wrap"><nav><a href="#quick">Quick start</a>${MANUAL.map((s) => `<a href="#${s.id}">${esc(s.title)}</a>`).join('')}<a href="#license">License and credits</a></nav>
<main>
<section id="quick"><h2>Quick start in four steps</h2><div class="quick">${QUICK_START.map((q, i) => `<div><i>${i + 1}</i><b>${esc(q[0])}</b><small>${rich(q[1])}</small></div>`).join('')}</div></section>
${sections.join('\n')}
<section id="license"><h2>License and credits</h2>${LEGAL_INTRO.map((p) => `<p>${esc(p)}</p>`).join('')}<details class="lic"><summary>Open source parts and their licenses, in full</summary><pre>${esc(LEGAL_PARTS)}</pre></details></section>
</main></div>
<footer>PixxCell Viewer · Designed by <a href="https://tirthadasbanerjee.com" target="_blank" rel="noopener">Tirtha Das Banerjee</a> · Free and open source (<a href="https://github.com/tdblab/pixxcell/blob/main/LICENSE" target="_blank" rel="noopener">GPL v3 or later</a>) · Runs entirely in your browser<br>For research and teaching only, not for diagnosis or treatment</footer>
</body></html>`;
writeFileSync('dist/manual.html', html);
console.log(`built dist/manual.html  ${(html.length / 1024 / 1024).toFixed(1)} MB, ${fig} figures`);
