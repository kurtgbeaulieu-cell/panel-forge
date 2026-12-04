/* Panel Forge - phone manga studio. Data lives on the phone (IndexedDB). */
{
'use strict';

/* ============ small helpers ============ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rseed = () => Math.floor(Math.random() * 2147483000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MAIN = $('#main'), BAR = $('#bar');

let toastTimer;
function toast(msg, ms = 2600) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.style.opacity = 1;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.style.opacity = 0; }, ms);
}
const ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  brush: '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-9 9H5v-6z"/><path d="M12 6l6 6"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z"/></svg>',
};

/* ============ settings ============ */
const DEFAULTS = {
  engine: 'pollinations',       // 'pollinations' | 'sd'
  pollModel: 'flux', pollKey: '',
  sdSteps: 24, sdCfg: 6, sdSampler: 'DPM++ 2M', sdScheduler: 'Karras', sdModel: '',
  base: 768, negExtra: '',
  textEngine: 'pollinations',   // 'pollinations' | 'ollama' | 'off'
  ollamaModel: 'llama3.1',
  adult: false,
  charRef: true, cnModel: '', cnModule: 'InsightFace+CLIP-H (IPAdapter)', cnWeight: 0.7, // character reference (laptop, ControlNet IP-Adapter)                 // Adult (18+) mode: adults-only safeguards are always on with it
};
let S = { ...DEFAULTS };
try { Object.assign(S, JSON.parse(localStorage.getItem('pf-settings') || '{}')); } catch (e) {}
const saveSettings = () => { try { localStorage.setItem('pf-settings', JSON.stringify(S)); } catch (e) {} };

/* ============ storage (IndexedDB, falls back to memory) ============ */
const DB = (() => {
  let dbp = null; const mem = { projects: new Map(), images: new Map() };
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(res => {
      try {
        const r = indexedDB.open('panel-forge', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('projects', { keyPath: 'id' }); r.result.createObjectStore('images'); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    if (!db) return fn(null, mem[store]);
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), os = t.objectStore(store);
      const req = fn(os); let out;
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  }
  return {
    allProjects: () => tx('projects', 'readonly', (os, m) => os ? os.getAll() : [...m.values()]).then(a => a || []),
    putProject: p => tx('projects', 'readwrite', (os, m) => os ? os.put(JSON.parse(JSON.stringify(p))) : void m.set(p.id, p)),
    delProject: id => tx('projects', 'readwrite', (os, m) => os ? os.delete(id) : void m.delete(id)),
    getImage: id => tx('images', 'readonly', (os, m) => os ? os.get(id) : m.get(id)),
    putImage: (id, blob) => tx('images', 'readwrite', (os, m) => os ? os.put(blob, id) : void m.set(id, blob)),
    delImage: id => tx('images', 'readwrite', (os, m) => os ? os.delete(id) : void m.delete(id)),
    imageKeys: () => tx('images', 'readonly', (os, m) => os ? os.getAllKeys() : [...m.keys()]).then(a => a || []),
  };
})();

const PROJ = new Map();     // id -> project (loaded copy)
const UNDO = {};             // project id -> [{ label, json }] (this session only)
function snap(p, label) {
  if (!p) return; const st = UNDO[p.id] = UNDO[p.id] || [];
  const json = JSON.stringify(p); if (st.length && st[st.length - 1].json === json) return;
  st.push({ label, json, at: Date.now() }); if (st.length > 25) st.shift(); updUndo();
}
function curProj() { const cur = stack[stack.length - 1]; return cur && cur.params && cur.params.id && PROJ.get(cur.params.id); }
function updUndo() { const p = curProj(); const b = $('#undobtn'); if (b) b.hidden = !(p && UNDO[p.id] && UNDO[p.id].length); }
async function undo() {
  const p = curProj(); const st = p && UNDO[p.id]; if (!st || !st.length) return toast('Nothing to undo');
  const { label, json } = st.pop(); const old = JSON.parse(json);
  Object.keys(p).forEach(k => delete p[k]); Object.assign(p, old);
  await save(p, true); updUndo(); show(); toast('Undone: ' + label);
}
// Typing: one undo step per editing burst.
let lastTypeSnap = 0;
document.addEventListener('focusin', e => { if (!e.target.matches || !e.target.matches('#main input[type=text], #main textarea')) return;
  const p = curProj(); if (p && Date.now() - lastTypeSnap > 4000) { lastTypeSnap = Date.now(); snap(p, 'text edit'); } });
const saveTimers = {};
function save(p, now) {
  p.updated = Date.now();
  clearTimeout(saveTimers[p.id]); delete saveTimers[p.id];
  const go = () => { delete saveTimers[p.id]; return DB.putProject(p).catch(() => toast('Could not save - phone storage may be full')); };
  if (now) return go();
  saveTimers[p.id] = setTimeout(go, 400);
}
// Write every project with unsaved changes right now (Save button, app going to background).
function flushSaves() { return Promise.all(Object.keys(saveTimers).map(id => { const p = PROJ.get(id); return p ? save(p, true) : null; })); }
addEventListener('pagehide', flushSaves);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });

const imgCache = new Map(); // image id -> Promise<HTMLImageElement>
function loadImg(id) {
  if (!id) return Promise.resolve(null);
  if (!imgCache.has(id)) {
    imgCache.set(id, DB.getImage(id).then(blob => blob ? new Promise(res => {
      const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = URL.createObjectURL(blob);
    }) : null));
  }
  return imgCache.get(id);
}
async function setImage(blob) { const id = 'img_' + uid(); await DB.putImage(id, blob); return id; }
// Art is never deleted right away (so Undo and art history can bring it back).
// Images no manga uses any more are cleaned up the next time the app starts.
async function dropImage(id) {}
async function gcImages() {
  try {
    const used = new Set(); for (const p of PROJ.values()) imagesIn(p).forEach(i => used.add(i));
    for (const k of await DB.imageKeys()) if (!used.has(k)) await DB.delImage(k);
  } catch (e) {}
}

/* ============ manga building blocks ============ */
const STYLES = [
  { id: 'classic', name: 'Classic manga', note: 'Black & white ink with screentones', bw: true,
    p: 'manga panel, black and white manga artwork, clean bold ink lineart, screentone shading, high contrast, detailed professional manga illustration' },
  { id: 'shonen', name: 'Shonen action', note: 'Dynamic, speed lines, big energy', bw: true,
    p: 'shonen manga panel, dynamic action composition, bold thick ink lines, speed lines, impact effects, black and white, screentone shading, detailed manga art' },
  { id: 'shojo', name: 'Shojo', note: 'Soft lines, sparkly eyes, flowers', bw: true,
    p: 'shojo manga panel, delicate fine lineart, large expressive sparkling eyes, soft screentones, floral sparkle background effects, black and white manga art' },
  { id: 'seinen', name: 'Seinen gritty', note: 'Realistic, heavy shadows, crosshatch', bw: true,
    p: 'seinen manga panel, gritty realistic detailed ink illustration, heavy black shadows, crosshatching, mature dark atmosphere, black and white manga art' },
  { id: 'chibi', name: 'Chibi comedy', note: 'Cute, super-deformed, gag manga', bw: true,
    p: 'chibi gag manga panel, super deformed cute characters, simple clean lines, comedic exaggerated expressions, black and white manga art' },
  { id: 'color', name: 'Full color', note: 'Anime-colored pages', bw: false,
    p: 'full color manga panel, anime style illustration, vibrant cel shading, clean lineart, detailed background' },
];
const GENRES = ['Action', 'Fantasy', 'Isekai', 'Romance', 'Comedy', 'Horror', 'Sci-fi', 'Mystery', 'Drama', 'Slice of life', 'Sports', 'Martial arts'];
const SHOTS = [
  ['auto', 'Auto', ''],
  ['xcu', 'Extreme close-up', 'extreme close-up on face and eyes'],
  ['cu', 'Close-up', 'close-up shot of face'],
  ['med', 'Medium shot', 'medium shot, waist up'],
  ['full', 'Full body', 'full body shot'],
  ['wide', 'Wide / establishing', 'wide establishing shot, detailed background, small figures'],
  ['ots', 'Over the shoulder', 'over the shoulder shot'],
  ['low', 'Low angle (heroic)', 'dramatic low angle shot looking up'],
  ['high', 'High angle', 'high angle shot looking down'],
  ['action', 'Action + speed lines', 'intense action pose, motion blur speed lines, impact frame'],
  ['react', 'Dramatic reaction', 'dramatic reaction shot, shocked expression, focus lines background'],
];
const BUBBLE_TYPES = [['speech', 'Speech'], ['thought', 'Thought'], ['shout', 'Shout'], ['narration', 'Narration box']];
const LAYOUTS = {
  1: [[1]], 2: [[1, 1], [2]], 3: [[1, 2], [2, 1], [1, 1, 1]], 4: [[1, 2, 1], [2, 2], [2, 1, 1]],
  5: [[2, 1, 2], [1, 2, 2], [2, 3]], 6: [[2, 2, 2], [1, 2, 3], [3, 3]], 7: [[2, 3, 2], [1, 2, 2, 2]],
  8: [[2, 2, 2, 2], [3, 2, 3]], 9: [[3, 3, 3]],
};
const LIMITS = { chapters: [1, 50], pages: [1, 60], panels: [1, 9] };
const styleOf = p => STYLES.find(s => s.id === p.style) || STYLES[0];

// Put new art on a panel; the old art goes into its history (last 5 kept).
function setPanelArt(pn, id) {
  if (pn.img) pn.hist = [pn.img, ...(pn.hist || []).filter(x => x !== pn.img)].slice(0, 5);
  pn.img = id;
}
const newPanel = () => ({ id: uid(), desc: '', shot: 'auto', chars: [], bubbles: [], img: null, seed: rseed(), lock: false, extra: '', others: '', outfit: '' });
const newPage = n => ({ id: uid(), layout: 0, panels: Array.from({ length: n }, newPanel) });
const newChapter = (i, pages, panels) => ({ id: uid(), title: `Chapter ${i + 1}`, summary: '', pages: Array.from({ length: pages }, () => newPage(panels)) });

function imagesIn(p) {
  const ids = [];
  p.chapters.forEach(c => c.pages.forEach(pg => pg.panels.forEach(x => { x.img && ids.push(x.img); (x.hist || []).forEach(h => ids.push(h)); })));
  p.characters.forEach(c => { c.portrait && ids.push(c.portrait); c.sheet && ids.push(c.sheet); });
  (p.places || []).forEach(pl => pl.img && ids.push(pl.img));
  return ids;
}
function stats(p) {
  let pages = 0, panels = 0, drawn = 0;
  p.chapters.forEach(c => { pages += c.pages.length; c.pages.forEach(pg => pg.panels.forEach(x => { panels++; if (x.img) drawn++; })); });
  return { pages, panels, drawn };
}
function setPanelCount(page, n) {
  const dropped = [];
  while (page.panels.length < n) page.panels.push(newPanel());
  while (page.panels.length > n) { const x = page.panels.pop(); if (x.img) dropped.push(x.img); }
  page.layout = 0;
  dropped.forEach(dropImage);
}

/* ============ page layout + drawing ============ */
const PW = 1000, PH = 1414;
function layoutBoxes(n, variant, rtl) {
  const opts = LAYOUTS[n] || LAYOUTS[1]; const rows = opts[(variant || 0) % opts.length];
  const M = 34, G = 16; const weights = rows.map(c => c === 1 ? 1.2 : 1);
  const tw = weights.reduce((a, b) => a + b, 0); const availH = PH - 2 * M - G * (rows.length - 1);
  const boxes = []; let y = M;
  rows.forEach((count, ri) => {
    const h = availH * weights[ri] / tw; const availW = PW - 2 * M - G * (count - 1);
    const ratios = count === 2 ? (ri % 2 ? [0.42, 0.58] : [0.58, 0.42]) : Array(count).fill(1 / count);
    let x = M; const row = [];
    ratios.forEach(r => { const w = availW * r; row.push({ x, y, w, h }); x += w + G; });
    if (rtl) row.reverse();
    boxes.push(...row); y += h + G;
  });
  return boxes;
}

function wrapText(ctx, text, maxW) {
  const out = [];
  String(text).split('\n').forEach(par => {
    let line = '';
    par.split(/\s+/).filter(Boolean).forEach(word => {
      while (ctx.measureText(word).width > maxW && word.length > 1) {
        let k = word.length; while (k > 1 && ctx.measureText(word.slice(0, k) + '-').width > maxW) k--;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, k) + '-'); word = word.slice(k);
      }
      const t = line ? line + ' ' + word : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    });
    if (line) out.push(line);
  });
  return out.length ? out : [''];
}

function drawBubble(ctx, b, box, slot) {
  if (!b.text || !b.text.trim()) return null;
  const fs = clamp(box.w / 15, 17, 26) * clamp(+b.size || 1, 0.5, 2.2), lh = fs * 1.18;
  const narr = b.kind === 'narration';
  ctx.font = `700 ${fs}px "Comic Neue", "Comic Sans MS", Arial, sans-serif`;
  const maxW = Math.max(120, box.w * (narr ? 0.6 : 0.46));
  const lines = wrapText(ctx, narr ? b.text : b.text.toUpperCase(), maxW);
  const tw = Math.max(...lines.map(l => ctx.measureText(l).width)), th = lines.length * lh;
  let top = slot[0] === 't'; const left = slot[1] === 'l';
  let rx, ry, cx, cy;
  if (narr) { rx = tw / 2 + 12; ry = th / 2 + 9; } else { rx = tw / 2 + fs * 1.05; ry = th / 2 + fs * 0.85; }
  rx = Math.min(rx, box.w / 2 - 8); ry = Math.min(ry, box.h / 2 - 8);
  cx = left ? box.x + 10 + rx : box.x + box.w - 10 - rx;
  cy = top ? box.y + 10 + ry : box.y + box.h - 10 - ry;
  if (b.px != null) { // moved by hand (stored as a fraction of the panel)
    const fx = (narr ? 1 : b.kind === 'shout' ? 1.24 : 1) * rx + 6, fy = (narr ? 1 : b.kind === 'shout' ? 1.24 : 1) * ry + 6;
    cx = fx * 2 >= box.w ? box.x + box.w / 2 : clamp(box.x + b.px * box.w, box.x + fx, box.x + box.w - fx);
    cy = fy * 2 >= box.h ? box.y + box.h / 2 : clamp(box.y + b.py * box.h, box.y + fy, box.y + box.h - fy);
    top = cy < box.y + box.h / 2;
  }
  ctx.save(); ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff'; ctx.lineJoin = 'round';
  let pcx = box.x + box.w / 2, pcy = box.y + box.h / 2;
  // tail tip: aimed by hand, or a default pointing into the panel
  let tipX = cx + (pcx - cx) * 0.35, tipY = top ? cy + ry + fs * 1.5 : cy - ry - fs * 1.5;
  if (b.tx != null) { tipX = box.x + clamp(b.tx, 0.02, 0.98) * box.w; tipY = box.y + clamp(b.ty, 0.02, 0.98) * box.h; pcx = tipX; pcy = tipY; }
  if (narr) {
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2); ctx.strokeRect(cx - rx, cy - ry, rx * 2, ry * 2);
  } else if (b.kind === 'shout') {
    ctx.beginPath(); const n = 22;
    for (let i = 0; i <= n * 2; i++) {
      const a = Math.PI * i / n, k = i % 2 ? 1.24 : 0.98;
      const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (b.kind === 'thought') {
    ctx.beginPath(); const n = 12;
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 2 * i / n;
      ctx.moveTo(cx + Math.cos(a) * rx * 1.02 + ry * 0.32, cy + Math.sin(a) * ry * 1.02);
      ctx.arc(cx + Math.cos(a) * rx * 0.98, cy + Math.sin(a) * ry * 0.98, ry * 0.32, 0, Math.PI * 2);
    }
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, rx * 1.02, ry * 1.02, 0, 0, Math.PI * 2); ctx.fill();
    const dx = pcx - cx, dy = pcy - cy, d = Math.hypot(dx, dy) || 1;
    [[1.25, .22], [1.55, .13]].forEach(([k, r]) => {
      ctx.beginPath(); ctx.arc(cx + dx / d * ry * k * 1.4, cy + dy / d * ry * k * 1.4 + (top ? ry * .2 : -ry * .2), fs * r * 1.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
  } else {
    const a = Math.atan2((tipY - cy) / ry, (tipX - cx) / rx); // where the tail leaves the ellipse
    const bx = cx + Math.cos(a) * rx * 0.8, by = cy + Math.sin(a) * ry * 0.8;
    const nx = -Math.sin(a), ny = Math.cos(a), hw = fs * 0.6;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx + nx * hw, by + ny * hw); ctx.lineTo(tipX, tipY); ctx.lineTo(bx - nx * hw, by - ny * hw); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, rx - 1.5, ry - 1.5, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, cx, cy - th / 2 + lh * (i + 0.5)));
  ctx.restore();
  const tail = b.kind === 'speech' || b.kind === 'thought' || !b.kind;
  return { cx, cy, rx: narr ? rx : rx * (b.kind === 'shout' ? 1.24 : 1), ry: narr ? ry : ry * (b.kind === 'shout' ? 1.24 : 1), tipX: tail ? tipX : null, tipY: tail ? tipY : null };
}

// Sound effects: big outlined manga lettering ("BAM!", "WHOOSH") on top of the art.
function drawSfx(ctx, fx, box) {
  const t = String(fx.text || '').trim().toUpperCase(); if (!t) return null;
  const fs = clamp(box.w / 6, 40, 130) * clamp(+fx.size || 1, 0.4, 3);
  const cx = box.x + clamp(fx.px == null ? 0.5 : +fx.px, 0, 1) * box.w, cy = box.y + clamp(fx.py == null ? 0.45 : +fx.py, 0, 1) * box.h;
  const rot = (fx.rot == null ? -10 : +fx.rot) * Math.PI / 180;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
  ctx.font = `400 ${fs}px "Dela Gothic One", Impact, Arial Black, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = fs * 0.22; ctx.strokeStyle = '#000'; ctx.strokeText(t, 0, 0);
  ctx.lineWidth = fs * 0.08; ctx.strokeStyle = '#fff'; ctx.strokeText(t, 0, 0);
  ctx.fillStyle = fx.red ? '#d7261e' : '#000'; ctx.fillText(t, 0, 0);
  const w = ctx.measureText(t).width; ctx.restore();
  const rx = (Math.abs(Math.cos(rot)) * w + Math.abs(Math.sin(rot)) * fs) / 2 + 8, ry = (Math.abs(Math.sin(rot)) * w + Math.abs(Math.cos(rot)) * fs) / 2 + 8;
  return { cx, cy, rx, ry, tipX: null, tipY: null };
}

let fontsReady = null;
async function renderPage(canvas, proj, page, scale = 1, placeholders = true) {
  if (!fontsReady) fontsReady = Promise.race([document.fonts.load('700 24px "Comic Neue"').catch(() => {}), sleep(1500)]);
  await fontsReady;
  const imgs = await Promise.all(page.panels.map(x => loadImg(x.img)));
  canvas.width = Math.round(PW * scale); canvas.height = Math.round(PH * scale);
  const ctx = canvas.getContext('2d'); ctx.direction = 'ltr'; ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, PH);
  const boxes = layoutBoxes(page.panels.length, page.layout, proj.rtl);
  const slots = proj.rtl ? ['tr', 'bl', 'tl', 'br'] : ['tl', 'br', 'tr', 'bl'];
  const hits = []; canvas._hits = hits; // bubble positions, for moving them by hand
  page.panels.forEach((pn, i) => {
    const b = boxes[i]; const im = imgs[i];
    ctx.save(); ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
    if (im) {
      const cr = pn.crop || {}, z = clamp(+cr.z || 1, 1, 3), ox = clamp(+cr.x || 0, -1, 1), oy = clamp(+cr.y || 0, -1, 1);
      const s = Math.max(b.w / im.width, b.h / im.height) * z, w = im.width * s, h = im.height * s;
      ctx.drawImage(im, b.x + (b.w - w) / 2 - ox * (w - b.w) / 2, b.y + (b.h - h) / 2 - oy * (h - b.h) / 2, w, h);
    } else if (placeholders) {
      ctx.fillStyle = '#efeee9'; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = '#b9b6ad'; ctx.font = '400 64px "Dela Gothic One", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), b.x + b.w / 2, b.y + b.h / 2);
    }
    (pn.sfx || []).forEach((fx, k) => { const g = drawSfx(ctx, fx, b); if (g) hits.push({ i, k, type: 'sfx', box: b, ...g }); });
    pn.bubbles.slice(0, 4).forEach((bb, k) => { const g = drawBubble(ctx, bb, b, slots[k]); if (g) hits.push({ i, k, type: 'bub', box: b, ...g }); });
    ctx.restore();
    ctx.lineWidth = 5; ctx.strokeStyle = '#000'; ctx.strokeRect(b.x, b.y, b.w, b.h);
  });
  return canvas;
}

/* ============ AI: images + text ============ */
let SERVER = false; // true when opened from the laptop server, false in phone-only mode
const API = () => SERVER ? { img: '/poll-img/', text: '/poll-text/', gen: '/poll-gen/' }
  : { img: 'https://image.pollinations.ai/', text: 'https://text.pollinations.ai/', gen: 'https://gen.pollinations.ai/' };
const offlineMsg = () => SERVER ? 'Laptop could not reach Pollinations (internet?)' : 'Could not reach Pollinations - check your internet';
function charLook(c) {
  if (c.desc && c.desc.trim()) return c.desc.trim().replace(/\s+/g, ' ').slice(0, 700);
  return [c.gender, c.build && c.build + ' build', c.hair && c.hair + ' hair', c.eyes && c.eyes + ' eyes',
    c.outfit && 'wearing ' + c.outfit, c.features, c.extra].filter(Boolean).join(', ');
}
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, pair: 2, few: 3, several: 4 };
// How many unnamed people "Others" adds: "2 thugs, a guard" -> 3. Crowds count as many.
function othersCount(t) {
  t = String(t || '').toLowerCase().trim(); if (!t) return 0;
  if (/\b(crowd|army|horde|swarm|mob|dozens|many)\b/.test(t)) return 99;
  let n = 0; const parts = t.split(/,|\band\b|\+|;/).map(x => x.trim()).filter(Boolean);
  for (const x of parts) { const m = x.match(/^(\d+)/) || x.match(/^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|couple|pair|few|several)\b/); n += m ? (+m[1] || NUMW[m[1]] || 1) : 1; }
  return n;
}
// Short version of a character's look so several characters fit in one prompt.
function lookShort(c, budget) {
  const t = charLook(c); if (t.length <= budget) return t;
  const cut = t.slice(0, budget); const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(', '));
  return (end > budget * 0.5 ? cut.slice(0, end) : cut).trim();
}
const chapterOf = (proj, pn) => proj.chapters.find(ch => ch.pages.some(pg => pg.panels.includes(pn)));
// What a character wears in a chapter (set in the chapter's "Outfits" box), or '' for their usual outfit.
const outfitOf = (ch, c) => String((ch && ch.outfits && ch.outfits[c.id]) || '').trim();
function panelPrompt(proj, pn) {
  const st = styleOf(proj); const shot = SHOTS.find(s => s[0] === pn.shot); const ch = chapterOf(proj, pn);
  const chars = pn.chars.map(id => proj.characters.find(c => c.id === id)).filter(Boolean);
  const others = String(pn.others || '').trim(); const on = othersCount(others);
  const total = chars.length + on;
  const who = [...chars.map(c => c.name), others].filter(Boolean).join(' and ');
  const count = !total ? '' : on >= 99 ? `${who}, a crowd scene` :
    total === 1 ? `exactly one person in the image: ${who}, solo` : `exactly ${total} people in the image, no more and no less: ${who}`;
  const budget = Math.max(140, Math.floor(520 / Math.max(1, chars.length)));
  // Order matters: art AIs pay most attention to the start, so composition and action come first, looks after.
  const outfitNow = String(pn.outfit || '').trim();
  const place = placeOf(proj, pn);
  return [st.p, shot && shot[2], count, pn.desc, place && `setting: ${place.name}, ${place.desc}`, outfitNow,
    ...chars.map(c => { const o = outfitOf(ch, c);
      return `${c.name}: ${lookShort(c, budget)}${o && !outfitNow.toLowerCase().includes(c.name.toLowerCase()) ? `, but in this scene wearing ${o} instead of the usual outfit` : ''}`; }),
    others && `${others} clearly visible in the scene`,
    proj.genre && proj.genre.toLowerCase() + ' story', pn.extra, 'no text, no speech bubbles']
    .filter(Boolean).join(', ');
}
/* ---- Adult mode: adults only, always ---- */
const MINOR_RX = /\b(child|children|childlike|child-like|kid|kids|kiddo|minor|minors|underage|under-age|teen|teens|teenage|teenager|teenagers|adolescent|adolescents|preteen|pre-teen|tween|loli|lolis|lolita|shota|shotacon|lolicon|toddler|infant|baby-faced|schoolgirl|schoolgirls|schoolboy|schoolboys|school uniform|high school|highschool|middle school|junior high|elementary school|grade school|young girl|young boy|little girl|little boy|1[0-7][ -]?(?:year|yr)s?[ -]?old|aged? 1[0-7])\b/i;
const ADULT_POS = 'all characters are adults, adult woman and adult man proportions, mature adult faces, aged 25 and over';
const ADULT_NEG = 'child, children, kid, minor, underage, teen, teenager, loli, shota, childlike, young-looking, baby face, petite childlike body, flat chested child, school uniform, schoolgirl, chibi';
function adultCheck(text) {
  if (!S.adult) return;
  const m = String(text || '').match(MINOR_RX);
  if (m) throw new Error(`Adult mode blocks anything involving minors or school settings ("${m[0]}"). Characters must be adults - change that wording and try again.`);
}
const ADULT_RULE = 'IMPORTANT: This is an adults-only story. Every character is an adult aged 25 or older. Never include, mention or imply minors, children, teenagers, schools or school uniforms, or childlike bodies or behaviour.\n';

function negPrompt(proj, pn) {
  const n = pn ? (pn.chars.length + othersCount(pn.others)) : 0;
  return [n && n < 4 ? 'extra people, extra person, duplicate character, background crowd' : '', 'text, words, letters, speech bubble, watermark, signature, logo, lowres, blurry, jpeg artifacts, bad anatomy, bad hands, extra fingers, missing fingers, deformed, disfigured',
    styleOf(proj).bw ? 'color, colorful' : '', S.adult ? ADULT_NEG : '', S.negExtra].filter(Boolean).join(', ');
}
const r64 = v => clamp(Math.round(v / 64) * 64, 320, 1536);
function sizeFor(aspect) { const A = S.base * S.base; return { w: r64(Math.sqrt(A * aspect)), h: r64(Math.sqrt(A / aspect)) }; }

async function readError(r) {
  let t = ''; try { t = await r.text(); } catch (e) {}
  try { const j = JSON.parse(t); t = j.error || j.detail || j.message || t; if (typeof t === 'object') t = JSON.stringify(t); } catch (e) {}
  return `${r.status}: ${String(t).slice(0, 160)}`;
}
let lastPoll = 0;
async function genImage({ prompt, negative, w, h, seed, refs }, onWait) {
  if (S.adult) { adultCheck(prompt); if (/\bchibi\b/i.test(prompt)) throw new Error('Adult mode does not allow the Chibi style - pick another art style for this manga.'); prompt = ADULT_POS + ', ' + prompt; }
  if (S.engine === 'sd' && SERVER) {
    const body = { prompt, negative_prompt: negative, steps: +S.sdSteps, cfg_scale: +S.sdCfg, width: w, height: h, seed,
      sampler_name: S.sdSampler || undefined, batch_size: 1, n_iter: 1 };
    if (S.sdScheduler) body.scheduler = S.sdScheduler;
    if (S.sdModel) { body.override_settings = { sd_model_checkpoint: S.sdModel }; body.override_settings_restore_afterwards = false; }
    // Character reference: each character's drawing guides their face/hair/look; pose, action and clothing follow the prompt.
    if (refs && refs.length && S.charRef && S.cnModel) {
      const wgt = clamp(+S.cnWeight || 0.7, 0.1, 1.5) * (refs.length > 1 ? 0.85 : 1);
      body.alwayson_scripts = { controlnet: { args: refs.slice(0, 3).map(img => ({ enabled: true, image: img, module: S.cnModule || 'InsightFace+CLIP-H (IPAdapter)',
        model: S.cnModel, weight: wgt, guidance_start: 0, guidance_end: 0.85, resize_mode: 'Crop and Resize', control_mode: 'Balanced', pixel_perfect: false, processor_res: 512 })) } };
    }
    const r = await fetch('/sd/sdapi/v1/txt2img', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status === 502 ? 'Stable Diffusion is not running on the laptop (start it with --api)'
      : (body.alwayson_scripts ? 'Character reference failed - check the ControlNet model in Settings, or turn Character reference off. ' : 'Stable Diffusion error ') + await readError(r));
    const j = await r.json(); if (!j.images || !j.images[0]) throw new Error('Stable Diffusion returned no image');
    return (await fetch('data:image/png;base64,' + j.images[0])).blob();
  }
  const gap = S.pollKey ? 2500 : 16000; const waitMs = lastPoll + gap - Date.now();
  if (waitMs > 0) { onWait && onWait(Math.ceil(waitMs / 1000)); await sleep(waitMs); }
  lastPoll = Date.now();
  const q = new URLSearchParams({ width: w, height: h, seed, model: S.pollModel || 'flux', nologo: 'true', safe: 'false', enhance: 'false', private: 'true' });
  if (negative) q.set('negative_prompt', negative);
  q.set('referrer', 'panelforge');
  let url;
  if (S.pollKey) { q.set('key', S.pollKey); url = API().gen + 'image/' + encodeURIComponent(prompt) + '?' + q; }
  else url = API().img + 'prompt/' + encodeURIComponent(prompt) + '?' + q;
  let r;
  try { r = await fetch(url); } catch (e) { lastPoll = Date.now(); throw new Error(offlineMsg()); }
  lastPoll = Date.now();
  if (!r.ok) throw new Error(r.status === 429 ? 'Pollinations is busy (rate limit) - wait a moment and retry' : r.status === 502 ? offlineMsg() : 'Pollinations error ' + await readError(r));
  const blob = await r.blob();
  if (!/^image\//.test(blob.type)) throw new Error('Pollinations did not send an image - try again');
  return blob;
}

async function genText(prompt) {
  if (S.adult) prompt = ADULT_RULE + prompt;
  if (S.textEngine === 'off') throw new Error('Story AI is off - turn it on in Settings');
  if (S.textEngine === 'ollama' && SERVER) {
    const r = await fetch('/ollama/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: S.ollamaModel || 'llama3.1', prompt, stream: false }) });
    if (!r.ok) throw new Error(r.status === 502 ? 'Ollama is not running on the laptop' : 'Ollama error ' + await readError(r));
    return (await r.json()).response || '';
  }
  // Pollinations moved text AI to gen.pollinations.ai with new model names (old ones answer 404).
  // `model` may list up to four fallbacks. Without a key we also try the old free endpoint.
  const MODEL = 'openai/gpt-5.4-nano,mistralai/mistral-small-4,deepseek/deepseek-v4-flash,google/gemini-3.5-flash-lite';
  const messages = [{ role: 'user', content: prompt }];
  const auth = S.pollKey ? { Authorization: 'Bearer ' + S.pollKey } : {};
  const tries = [
    async m => { const r = await fetch(API().gen + 'v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify(m ? { model: m, messages, temperature: 0.4 } : { messages, temperature: 0.4 }) }); return [r, r.ok ? ((await r.json()).choices?.[0]?.message?.content || '') : null]; },
    async m => { const r = await fetch(API().gen + 'text', { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify(m ? { model: m, messages, temperature: 0.4 } : { messages, temperature: 0.4 }) }); return [r, r.ok ? await r.text() : null]; },
  ];
  const plan = [[0, MODEL], [0, null], [1, MODEL]];
  if (!S.pollKey) plan.push([2, 'openai-fast'], [2, 'openai']);
  let r = null, last = '', needKey = false;
  for (const [k, m] of plan) {
    let out;
    try {
      if (k === 2) { r = await fetch(API().text + encodeURIComponent(prompt) + '?model=' + m + '&private=true&referrer=panelforge'); out = r.ok ? await r.text() : null; }
      else [r, out] = await tries[k](m);
    } catch (e) { last = offlineMsg(); continue; }
    if (out != null && out.trim()) return out;
    if (r.status === 401 || r.status === 402 || r.status === 403) needKey = true;
    if (r.status === 429) throw new Error('Story AI is busy (rate limit) - wait a moment and retry');
    last = await readError(r);
  }
  if (needKey) throw new Error(S.pollKey ? 'Pollinations did not accept your key - check it in Settings (it must start with sk_) and that it has credit'
    : 'The story AI now needs a free Pollinations key. Get one at enter.pollinations.ai (use a key starting with sk_) and paste it in Settings.');
  throw new Error('Story AI error ' + last);
}
function parseJSON(t) {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Story AI answered in the wrong format - try again');
  return JSON.parse(t.slice(a, b + 1));
}
const placeOf = (proj, pn) => pn.place && (proj.places || []).find(x => x.id === pn.place);
function placesText(proj) {
  const pl = (proj.places || []).filter(x => x.name);
  return pl.length ? 'Places (use these exact names when a scene happens there):\n' + pl.map(x => `- ${x.name}: ${x.desc || ''}`).join('\n') + '\n' : '';
}
const memoryText = proj => proj.memory && proj.memory.trim() ? `Story so far (keep everything consistent with this):\n${proj.memory.trim()}\n` : '';
function castText(proj) {
  return proj.characters.map(c => `- ${c.name || 'Unnamed'}${c.role ? ' (' + c.role + ')' : ''}: ${c.desc ? c.desc.trim() : [c.personality, charLook(c)].filter(Boolean).join('; ')}`).join('\n') || '- (no characters yet - invent fitting ones)';
}

/* jobs: panel id -> status text, so re-renders keep spinners */
const JOBS = new Map();
// Repaint part of a panel (laptop Stable Diffusion): paint over the bad spot, describe what should be there.
async function fixSpot(proj, pn, refresh) {
  const blob = await DB.getImage(pn.img); if (!blob) return toast('No art to fix');
  const im = await loadImg(pn.img); const W = im.naturalWidth, H = im.naturalHeight;
  const ov = document.createElement('div'); ov.className = 'pick';
  ov.innerHTML = `<div class="pick-in"><h2>Fix a spot</h2><p class="small">Paint over the part to redraw (a hand, a face…).</p>
    <div class="fix-wrap"><canvas id="fx-img"></canvas><canvas id="fx-mask"></canvas></div>
    <div class="row" style="margin-top:8px"><label class="small">Brush <input id="fx-size" type="range" min="10" max="120" value="40"></label><button class="btn" data-x="clear">Clear</button></div>
    <label class="f" for="fx-p">What should be there</label><input id="fx-p" type="text" value="${esc(pn.desc)}">
    <div class="row" style="margin-top:10px"><button class="btn" data-x="cancel">Cancel</button><button class="btn red" data-x="go">${ICON.brush} Redraw spot</button></div></div>`;
  document.body.appendChild(ov);
  const ci = ov.querySelector('#fx-img'), cm = ov.querySelector('#fx-mask');
  [ci, cm].forEach(c => { c.width = W; c.height = H; });
  ci.getContext('2d').drawImage(im, 0, 0);
  const mx = cm.getContext('2d'); mx.fillStyle = 'rgba(215,38,30,.55)'; mx.strokeStyle = 'rgba(215,38,30,.55)'; mx.lineCap = 'round'; mx.lineJoin = 'round';
  let down = false, last = null, painted = false;
  const pt = e => { const r = cm.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
  const size = () => +ov.querySelector('#fx-size').value * W / cm.getBoundingClientRect().width;
  cm.onpointerdown = e => { down = true; cm.setPointerCapture(e.pointerId); last = pt(e); mx.beginPath(); mx.arc(last[0], last[1], size() / 2, 0, 7); mx.fill(); painted = true; };
  cm.onpointermove = e => { if (!down) return; const q = pt(e); mx.lineWidth = size(); mx.beginPath(); mx.moveTo(last[0], last[1]); mx.lineTo(q[0], q[1]); mx.stroke(); last = q; };
  cm.onpointerup = cm.onpointercancel = () => { down = false; };
  const act = await new Promise(res => ov.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'clear') { mx.clearRect(0, 0, W, H); painted = false; } else if (b.dataset.x === 'go' && !painted) toast('Paint over the spot first'); else res(b.dataset.x); });
  const fixText = ov.querySelector('#fx-p').value.trim();
  // turn the painted overlay into a black/white mask
  const mk = document.createElement('canvas'); mk.width = W; mk.height = H; const k = mk.getContext('2d');
  k.fillStyle = '#000'; k.fillRect(0, 0, W, H); const md = mx.getImageData(0, 0, W, H), out = k.getImageData(0, 0, W, H);
  for (let i = 3; i < md.data.length; i += 4) if (md.data[i] > 10) { out.data[i - 3] = out.data[i - 2] = out.data[i - 1] = 255; }
  k.putImageData(out, 0, 0);
  ov.remove();
  if (act !== 'go') return;
  JOBS.set(pn.id, 'Fixing…'); refresh && refresh();
  try {
    const tmp = { ...pn, desc: fixText || pn.desc };
    let prompt = panelPrompt(proj, tmp); adultCheck(prompt); if (S.adult) prompt = ADULT_POS + ', ' + prompt;
    const body = { init_images: [(await blobToData(blob)).split(',')[1]], mask: mk.toDataURL('image/png').split(',')[1],
      prompt, negative_prompt: negPrompt(proj, pn), denoising_strength: 0.75, inpainting_fill: 1, inpaint_full_res: true, inpaint_full_res_padding: 48,
      mask_blur: 8, width: W, height: H, steps: +S.sdSteps, cfg_scale: +S.sdCfg, sampler_name: S.sdSampler || undefined, seed: rseed() };
    if (S.sdScheduler) body.scheduler = S.sdScheduler;
    if (S.sdModel) { body.override_settings = { sd_model_checkpoint: S.sdModel }; body.override_settings_restore_afterwards = false; }
    const r = await fetch('/sd/sdapi/v1/img2img', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status === 502 ? 'Stable Diffusion is not running on the laptop' : 'Stable Diffusion error ' + await readError(r));
    const j = await r.json(); if (!j.images || !j.images[0]) throw new Error('Stable Diffusion returned no image');
    const nb = await (await fetch('data:image/png;base64,' + j.images[0])).blob();
    snap(proj, 'fix a spot'); setPanelArt(pn, await setImage(nb)); await save(proj, true); toast('Spot fixed');
  } catch (e) { toast(e.message || 'Fix failed', 4500); }
  JOBS.delete(pn.id); refresh && refresh();
}

// Drawings of the characters in this panel, as base64 (laptop mode only).
async function charRefs(proj, pn) {
  if (!(SERVER && S.engine === 'sd' && S.charRef && S.cnModel)) return [];
  const out = [];
  for (const id of pn.chars) {
    const c = proj.characters.find(x => x.id === id); if (!c || !c.portrait) continue;
    const b = await DB.getImage(c.portrait); if (b) out.push((await blobToData(b)).split(',')[1]);
  }
  return out;
}
async function panelBlob(proj, page, pn, seed, onWait) {
  const box = layoutBoxes(page.panels.length, page.layout, proj.rtl)[page.panels.indexOf(pn)] || { w: 1, h: 1 };
  const { w, h } = sizeFor(box.w / box.h);
  const refs = await charRefs(proj, pn);
  return genImage({ prompt: panelPrompt(proj, pn), negative: negPrompt(proj, pn), w, h, seed, refs }, onWait);
}
// Draw 3 versions of a panel and let the user pick one.
async function drawVariants(proj, page, pn, refresh) {
  if (JOBS.has(pn.id)) return;
  if (!pn.desc.trim() && !pn.chars.length) { toast('Describe the panel first (what we see)'); return; }
  const out = [];
  try {
    for (let k = 1; k <= 3; k++) {
      JOBS.set(pn.id, `Version ${k} of 3…`); refresh && refresh();
      const seed = rseed();
      out.push({ seed, blob: await panelBlob(proj, page, pn, seed, s => { JOBS.set(pn.id, `Version ${k} of 3 - waiting ${s}s…`); refresh && refresh(); }) });
    }
  } catch (e) { toast(e.message || 'Drawing failed', 4500); }
  JOBS.delete(pn.id); refresh && refresh();
  if (!out.length) return;
  const urls = out.map(o => URL.createObjectURL(o.blob));
  const ov = document.createElement('div'); ov.className = 'pick';
  ov.innerHTML = `<div class="pick-in"><h2>Pick the best version</h2><div class="pick-grid">${urls.map((u, i) => `<button data-i="${i}"><img src="${u}" alt="Version ${i + 1}"></button>`).join('')}</div>
    <button class="btn wide" data-i="-1">Keep the current art</button></div>`;
  document.body.appendChild(ov);
  const i = await new Promise(res => ov.onclick = e => { const b = e.target.closest('[data-i]'); if (b) res(+b.dataset.i); });
  ov.remove(); urls.forEach(u => URL.revokeObjectURL(u));
  if (i < 0) return;
  snap(proj, 'pick version'); setPanelArt(pn, await setImage(out[i].blob)); pn.seed = out[i].seed; await save(proj, true);
  refresh && refresh(); toast('Version ' + (i + 1) + ' kept');
}
/* Drawing queue: panels draw one after another in the background, even while you move around the app. */
const QUEUE = []; let qRunning = false, wakeLock = null, VIEW_HOOK = null;
function queueBadge() { const b = $('#qbadge'); if (!b) return; const n = QUEUE.length + (qRunning ? 1 : 0); b.hidden = !n; b.textContent = n ? `Drawing · ${n} left` : ''; }
function enqueue(proj, page, pn) {
  if (JOBS.has(pn.id) || QUEUE.some(q => q.pn === pn)) return false;
  QUEUE.push({ proj, page, pn }); JOBS.set(pn.id, 'Queued'); queueBadge(); runQueue(); return true;
}
async function runQueue() {
  if (qRunning) return; qRunning = true;
  try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
  while (QUEUE.length) {
    const { proj, page, pn } = QUEUE.shift(); JOBS.delete(pn.id); queueBadge();
    await drawPanel(proj, page, pn, () => { VIEW_HOOK && VIEW_HOOK(pn, page); });
    VIEW_HOOK && VIEW_HOOK(pn, page);
  }
  qRunning = false; queueBadge(); try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null;
  toast('All queued panels are drawn');
}
function cancelQueue() { QUEUE.splice(0).forEach(q => JOBS.delete(q.pn.id)); queueBadge(); toast('Queue cleared - the panel being drawn now will finish'); }

async function drawPanel(proj, page, pn, refresh) {
  if (JOBS.has(pn.id)) return;
  if (!pn.desc.trim() && !pn.chars.length) { toast('Describe the panel first (what we see)'); return; }
  if (!pn.lock) pn.seed = rseed();
  const box = layoutBoxes(page.panels.length, page.layout, proj.rtl)[page.panels.indexOf(pn)] || { w: 1, h: 1 };
  const { w, h } = sizeFor(box.w / box.h);
  JOBS.set(pn.id, 'Drawing…'); refresh && refresh();
  try {
    const refs = await charRefs(proj, pn);
    const blob = await genImage({ prompt: panelPrompt(proj, pn), negative: negPrompt(proj, pn), w, h, seed: pn.seed, refs },
      s => { JOBS.set(pn.id, `Waiting ${s}s (free-tier limit)…`); refresh && refresh(); });
    const nid = await setImage(blob); snap(proj, 'redraw panel'); setPanelArt(pn, nid); save(proj, true);
  } catch (e) { toast(e.message || 'Drawing failed', 4500); }
  JOBS.delete(pn.id); refresh && refresh();
}

/* ============ navigation ============ */
const stack = [];
let viewToken = 0;
function nav(name, params = {}, replace) {
  if (replace) stack[stack.length - 1] = { name, params };
  else { stack.push({ name, params }); history.pushState({ d: stack.length }, ''); }
  show();
}
function back() { if (stack.length > 1) history.back(); }
window.addEventListener('popstate', () => { if (stack.length > 1) { stack.pop(); show(); } });
$('#back').onclick = back;
$('#undobtn').onclick = undo;
$('#qbadge').onclick = () => { if (QUEUE.length && confirm(`Stop the drawing queue? ${plural(QUEUE.length, 'panel')} waiting will not be drawn.`)) cancelQueue(); };
$('#savebtn').onclick = async () => {
  const cur = stack[stack.length - 1]; const p = cur && cur.params && cur.params.id && getProj(cur.params.id);
  const a = document.activeElement; if (a && a.blur && MAIN.contains(a)) a.blur(); // commit the field being typed in
  await flushSaves(); if (p) await save(p, true);
  toast(p ? `Saved "${p.title || 'manga'}"` : 'Everything is saved');
};
$('#gear').onclick = () => { const cur = stack[stack.length - 1]; if (cur && cur.name !== 'settings') nav('settings'); };

let ACT = {};
MAIN.addEventListener('click', e => { const t = e.target.closest('[data-act]'); if (t && ACT[t.dataset.act]) { e.preventDefault(); ACT[t.dataset.act](t, e); } });
BAR.addEventListener('click', e => { const t = e.target.closest('[data-act]'); if (t && ACT[t.dataset.act]) { e.preventDefault(); ACT[t.dataset.act](t, e); } });

function frame(title, html, bar = '') {
  $('#ttl').textContent = title; $('#back').hidden = stack.length < 2;
  MAIN.oninput = null; MAIN.onchange = null;
  MAIN.innerHTML = html; BAR.innerHTML = bar ? `<div class="bar">${bar}</div>` : '';
}
async function show() {
  const tok = ++viewToken; ACT = {}; VIEW_HOOK = null; setTimeout(updUndo, 0);
  const cur = stack[stack.length - 1]; window.scrollTo(0, 0);
  const V = VIEWS[cur.name] || VIEWS.home;
  try { await V(cur.params, tok); } catch (e) { console.error(e); frame('Oops', `<div class="card">Something went wrong: ${esc(e.message)}</div>`); }
}
const live = tok => tok === viewToken;
const getProj = id => PROJ.get(id);

function stepper(id, val, [lo, hi]) {
  return `<div class="step" data-step="${id}" data-lo="${lo}" data-hi="${hi}"><button type="button" data-act="dec" aria-label="Less">−</button><output id="${id}">${val}</output><button type="button" data-act="inc" aria-label="More">+</button></div>`;
}
function bindSteppers(onChange) {
  const go = (t, d) => { const s = t.closest('.step'), o = s.querySelector('output'); const v = clamp(+o.textContent + d, +s.dataset.lo, +s.dataset.hi); o.textContent = v; onChange(s.dataset.step, v); };
  ACT.dec = t => go(t, -1); ACT.inc = t => go(t, 1);
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
const fname = s => (String(s || 'manga').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'manga').slice(0, 40);
const canvasBlob = c => new Promise(r => c.toBlob(r, 'image/png'));

const EMPTY_ART = `<svg viewBox="0 0 160 120" aria-hidden="true"><rect x="8" y="6" width="144" height="108" fill="none" stroke="currentColor" stroke-width="4"/><rect x="18" y="16" width="60" height="44" fill="none" stroke="currentColor" stroke-width="3"/><rect x="84" y="16" width="58" height="44" fill="#d7261e" stroke="currentColor" stroke-width="3"/><rect x="18" y="66" width="124" height="38" fill="none" stroke="currentColor" stroke-width="3"/><ellipse cx="50" cy="85" rx="20" ry="11" fill="#fff" stroke="currentColor" stroke-width="3"/></svg>`;
const TONE = `<svg class="tone" viewBox="0 0 100 100" aria-hidden="true"><defs><pattern id="ht" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.4" fill="#fff"/></pattern></defs><circle cx="50" cy="50" r="50" fill="url(#ht)"/></svg>`;

/* ============ views ============ */
const VIEWS = {};

VIEWS.home = async (_, tok) => {
  const list = [...PROJ.values()].sort((a, b) => b.updated - a.updated);
  const cards = list.map(p => { const s = stats(p); return `<div class="card"><button class="proj" style="border:0;background:none;padding:0;color:inherit" data-act="open" data-id="${esc(p.id)}">
      <canvas data-cover="${esc(p.id)}" width="74" height="105"></canvas>
      <div class="meta"><h3>${esc(p.title || 'Untitled manga')}</h3>
      <div class="small muted">${esc(styleOf(p).name)}${p.genre ? ' · ' + esc(p.genre) : ''}</div>
      <div class="small">${plural(p.chapters.length, 'chapter')} · ${plural(s.pages, 'page')} · ${s.drawn}/${s.panels} panels drawn</div></div></button></div>`; }).join('');
  frame('Panel Forge', `
    <section class="hero">${TONE}<h1>Make your manga.</h1><p>Pick your chapters, pages and panels, create your cast, then let the AI ink each panel. Bubbles and layout are handled for you.</p></section>
    <div id="eng" class="small muted"></div>
    <div class="sec"><h2>Your manga</h2></div>
    ${list.length ? `<div class="plist">${cards}</div>` : `<div class="card empty">${EMPTY_ART}<h3>No manga yet</h3><p class="muted">Tap “New manga” to set one up in about a minute.</p></div>`}
    <div class="sec"><h2>Backups</h2></div>
    <div class="card"><p class="small muted" style="margin-top:0">Your manga is saved on this phone. Make a backup file from inside a manga (Save backup), and bring it back here.</p>
    <label class="btn wide" for="restore">${ICON.save} Restore a backup file</label><input id="restore" type="file" accept=".json,application/json" hidden></div>`,
    `<button class="btn red" data-act="new">${ICON.plus} New manga</button>`);
  ACT.new = () => nav('wizard', {});
  ACT.open = t => nav('project', { id: t.dataset.id, tab: 'chapters' });
  $('#restore').onchange = e => restoreBackup(e.target.files[0]);
  engineLine($('#eng'));
  for (const c of $$('canvas[data-cover]')) {
    const p = getProj(c.dataset.cover); const pg = p.chapters[0]?.pages[0]; if (!pg || !live(tok)) continue;
    await renderPage(c, p, pg, 0.15, true);
  }
};

async function engineLine(el) {
  if (!el) return;
  const name = S.engine === 'sd' && SERVER ? 'Stable Diffusion on your laptop' : 'Pollinations (free, online)';
  if (!SERVER) { el.innerHTML = `<span class="dot ${navigator.onLine ? 'ok' : 'bad'}"></span>Drawing with ${esc(name)}${navigator.onLine ? '' : ' - you are offline'}`; return; }
  el.innerHTML = `<span class="dot"></span>Drawing with ${esc(name)}`;
  try {
    const r = await fetch('/status'); const j = await r.json();
    const ok = S.engine === 'sd' ? j.sd : j.server;
    el.innerHTML = `<span class="dot ${ok ? 'ok' : 'bad'}"></span>Drawing with ${esc(name)}${ok ? '' : ' - not reachable, check Settings'}`;
  } catch (e) { el.innerHTML = `<span class="dot bad"></span>Can't reach the laptop server - is it running?`; }
}

VIEWS.wizard = async ({ id }) => {
  const editing = id && getProj(id);
  const src = editing || {};
  const d = {
    title: src.title || '', genre: src.genre || '', synopsis: src.synopsis || '', style: src.style || 'classic', rtl: src.rtl ?? true,
    chapters: editing ? editing.chapters.length : 3, pages: editing ? (editing.chapters[0]?.pages.length || 8) : 8, panels: src.panelsPerPage || 5,
  };
  const totals = () => `That's <b>${d.chapters * d.pages} pages</b> and <b>${d.chapters * d.pages * d.panels} panels</b> to draw.`;
  frame(editing ? 'Edit setup' : 'New manga', `
    <h2>${editing ? 'Manga setup' : 'Set up your manga'}</h2>
    <label class="f" for="w-title">Title</label><input id="w-title" type="text" placeholder="e.g. Blade of the Crimson Moon" value="${esc(d.title)}">
    <label class="f">Genre</label><div class="chips" id="w-genre">${GENRES.map(g => `<button type="button" class="chip" data-act="genre" data-g="${esc(g)}" aria-pressed="${d.genre === g}">${esc(g)}</button>`).join('')}</div>
    <label class="f" for="w-syn">Story idea <small>(the AI story helper uses this)</small></label>
    <textarea id="w-syn" placeholder="A disgraced swordsman protects a girl who can see demons…">${esc(d.synopsis)}</textarea>
    <label class="f">Art style</label>
    <div class="styles">${STYLES.map(s => `<button type="button" class="style" data-act="style" data-s="${s.id}" aria-pressed="${d.style === s.id}"><b>${esc(s.name)}</b><span>${esc(s.note)}</span></button>`).join('')}</div>
    <label class="f">Reading direction</label>
    <div class="chips"><button type="button" class="chip" data-act="dir" data-v="1" aria-pressed="${d.rtl}">Right to left (real manga)</button><button type="button" class="chip" data-act="dir" data-v="0" aria-pressed="${!d.rtl}">Left to right</button></div>
    <label class="f">Size of your manga</label>
    <div class="counts">
      <div><div class="lab">Chapters</div>${stepper('chapters', d.chapters, LIMITS.chapters)}</div>
      <div><div class="lab">Pages per chapter</div>${stepper('pages', d.pages, LIMITS.pages)}</div>
      <div><div class="lab">Panels (slides) per page</div>${stepper('panels', d.panels, LIMITS.panels)}</div>
    </div>
    <div class="total" id="w-total">${totals()}</div>
    ${editing ? `<p class="small muted">Changing pages or panels here updates every chapter. Pages and panels that would be removed are taken from the end. Panel changes only touch pages with no art yet. You can still change panels on any single page later.</p>
      <div class="sec"><h2>Danger zone</h2></div><button class="btn wide" data-act="del">${ICON.trash} Delete this manga</button>` : ''}`,
    `<button class="btn red" data-act="save">${editing ? 'Save changes' : 'Create manga'}</button>`);
  bindSteppers((k, v) => { d[k] = v; $('#w-total').innerHTML = totals(); });
  ACT.genre = t => { d.genre = d.genre === t.dataset.g ? '' : t.dataset.g; $$('#w-genre .chip').forEach(c => c.setAttribute('aria-pressed', c.dataset.g === d.genre)); };
  ACT.style = t => { d.style = t.dataset.s; $$('.style').forEach(c => c.setAttribute('aria-pressed', c.dataset.s === d.style)); };
  ACT.dir = t => { d.rtl = t.dataset.v === '1'; $$('[data-act=dir]').forEach(c => c.setAttribute('aria-pressed', (c.dataset.v === '1') === d.rtl)); };
  ACT.del = async () => {
    if (!confirm(`Delete "${editing.title || 'this manga'}" and all its art? This can't be undone.`)) return;
    imagesIn(editing).forEach(dropImage); await DB.delProject(editing.id); PROJ.delete(editing.id);
    stack.splice(1); show(); toast('Manga deleted');
  };
  ACT.save = async () => {
    d.title = $('#w-title').value.trim(); d.synopsis = $('#w-syn').value.trim();
    if (!d.title) { toast('Give your manga a title'); $('#w-title').focus(); return; }
    if (!editing) {
      const p = { id: 'p_' + uid(), created: Date.now(), updated: Date.now(), title: d.title, genre: d.genre, synopsis: d.synopsis, style: d.style, rtl: d.rtl,
        panelsPerPage: d.panels, characters: [], chapters: Array.from({ length: d.chapters }, (_, i) => newChapter(i, d.pages, d.panels)) };
      PROJ.set(p.id, p); await save(p, true);
      nav('project', { id: p.id, tab: 'characters', fresh: true }, true); toast('Manga created - now add your characters');
      return;
    }
    const p = editing; snap(p, 'edit setup'); let lostArt = 0;
    const cut = [];
    if (d.chapters < p.chapters.length) cut.push(...p.chapters.slice(d.chapters));
    cut.forEach(c => c.pages.forEach(pg => pg.panels.forEach(x => x.img && lostArt++)));
    p.chapters.slice(0, d.chapters).forEach(c => c.pages.slice(d.pages).forEach(pg => pg.panels.forEach(x => x.img && lostArt++)));
    if (lostArt && !confirm(`This removes ${plural(lostArt, 'drawn panel')}. Keep going?`)) return;
    Object.assign(p, { title: d.title, genre: d.genre, synopsis: d.synopsis, style: d.style, rtl: d.rtl, panelsPerPage: d.panels });
    while (p.chapters.length < d.chapters) p.chapters.push(newChapter(p.chapters.length, d.pages, d.panels));
    p.chapters.splice(d.chapters).forEach(c => c.pages.forEach(pg => pg.panels.forEach(x => dropImage(x.img))));
    p.chapters.forEach(c => {
      while (c.pages.length < d.pages) c.pages.push(newPage(d.panels));
      c.pages.splice(d.pages).forEach(pg => pg.panels.forEach(x => dropImage(x.img)));
      c.pages.forEach(pg => { if (!pg.panels.some(x => x.img)) setPanelCount(pg, d.panels); });
    });
    await save(p, true); back(); toast('Setup saved');
  };
};

VIEWS.project = async ({ id, tab = 'chapters', fresh }, tok) => {
  const p = getProj(id); if (!p) return nav('home', {}, true);
  const cur = stack[stack.length - 1];
  const s = stats(p);
  const chapters = p.chapters.map((c, i) => { let d = 0, n = 0; c.pages.forEach(pg => pg.panels.forEach(x => { n++; if (x.img) d++; }));
    return `<div class="card chap" data-act="chap" data-i="${i}" role="button" tabindex="0"><div class="num">${i + 1}</div><div class="meta"><h3>${esc(c.title)}</h3>
      <div class="small muted">${plural(c.pages.length, 'page')} · ${d}/${n} panels drawn</div>${c.summary ? `<div class="small">${esc(c.summary.slice(0, 110))}${c.summary.length > 110 ? '…' : ''}</div>` : ''}</div>${ICON.right.replace('<svg', '<svg width="22" height="22" style="stroke:currentColor;fill:none;stroke-width:2.2"')}</div>`; }).join('');
  const chars = p.characters.map(c => `<div class="card charrow" data-act="char" data-id="${esc(c.id)}" role="button" tabindex="0">
      ${c.portrait ? `<img data-img="${esc(c.portrait)}" alt="">` : '<div class="ph"></div>'}
      <div class="meta"><h3>${esc(c.name || 'Unnamed')}</h3><div class="tags">${esc(charLook(c))}</div></div></div>`).join('');
  frame(p.title || 'Manga', `
    <div class="row"><div class="grow small muted">${esc(styleOf(p).name)} · ${p.rtl ? 'right-to-left' : 'left-to-right'} · ${plural(p.chapters.length, 'chapter')} · ${plural(s.pages, 'page')} · ${s.drawn}/${s.panels} drawn</div></div>
    <div class="row" style="margin:12px 0"><button class="btn" data-act="edit">${ICON.pen} Edit setup</button><button class="btn" data-act="backup">${ICON.save} Save backup</button></div>
    <div class="row" style="margin:-4px 0 12px"><button class="btn" data-act="pdf">${ICON.book} Export PDF</button><button class="btn" data-act="cbz">${ICON.book} Export comic (CBZ)</button></div>
    <div id="exp" class="small muted"></div>
    ${s.drawn >= 4 && (!p.backupAt || p.updated - p.backupAt > 12 * 3600e3) ? `<div class="card" style="border-color:var(--red)"><b>Back up your work.</b> <span class="muted">${p.backupAt ? 'You\'ve made changes since your last backup.' : 'You haven\'t saved a backup of this manga yet.'} Everything lives only on this device - a backup file keeps it safe.</span>
      <button class="btn wide" data-act="backup" style="margin-top:8px">${ICON.save} Save backup now</button></div>` : ''}
    <div class="tabs" role="tablist"><button role="tab" data-act="tab" data-t="chapters" aria-selected="${tab === 'chapters'}">Chapters</button><button role="tab" data-act="tab" data-t="characters" aria-selected="${tab === 'characters'}">Cast (${p.characters.length})</button><button role="tab" data-act="tab" data-t="places" aria-selected="${tab === 'places'}">Places</button><button role="tab" data-act="tab" data-t="story" aria-selected="${tab === 'story'}">Story</button></div>
    ${tab === 'chapters' ? chapters + `<button class="btn wide" data-act="addchap" style="margin-top:8px">${ICON.plus} Add a chapter</button>`
      : tab === 'places' ? `<p class="small muted">Save the places your story keeps coming back to. Pick one on a panel (or let the AI pick) and its description goes into the art, so backgrounds stay the same.</p>
        ${(p.places || []).map(pl => `<div class="card charrow" data-act="place" data-id="${esc(pl.id)}" role="button" tabindex="0">${pl.img ? `<img data-img="${esc(pl.img)}" alt="">` : '<div class="ph"></div>'}<div class="meta"><h3>${esc(pl.name || 'Unnamed place')}</h3><div class="tags">${esc(pl.desc || '')}</div></div></div>`).join('') || `<div class="card empty">${EMPTY_ART}<h3>No places yet</h3><p class="muted">An apartment, a club, a rooftop, a hideout…</p></div>`}`
      : tab === 'story' ? `<label class="f" for="mem">Story memory <small>(the AI reads this before writing anything)</small></label>
        <textarea id="mem" style="min-height:260px" placeholder="Key events so far, relationships, where things stand now, open threads…">${esc(p.memory || '')}</textarea>
        <p class="small muted">Updated automatically after “Make whole chapter with AI”. You can edit it - fix anything the AI got wrong, or add things it must remember.</p>
        <button class="btn" data-act="memupd" id="memupd">${ICON.spark} Update from the story with AI</button>`
      : `${fresh && !p.characters.length ? '<div class="card"><b>Step 2: your cast.</b> <span class="muted">Create your main characters so the AI draws them the same way in every panel. You can skip this and add them later.</span></div>' : ''}
         ${chars || `<div class="card empty">${EMPTY_ART}<h3>No characters yet</h3><p class="muted">Hero, rival, love interest, villain… add whoever your story needs.</p></div>`}`}`,
    tab === 'chapters' ? `<button class="btn red" data-act="read">${ICON.book} Read from the start</button>` : tab === 'places' ? `<button class="btn red" data-act="newplace">${ICON.plus} Add a place</button>` : tab === 'story' ? '' : `<button class="btn red" data-act="newchar">${ICON.plus} Create a character</button>${fresh ? `<button class="btn" data-act="tab" data-t="chapters">Next: chapters</button>` : ''}`);
  ACT.tab = t => { cur.params = { id, tab: t.dataset.t }; show(); };
  ACT.chap = t => nav('chapter', { id, ci: +t.dataset.i });
  ACT.char = t => nav('character', { id, cid: t.dataset.id });
  ACT.newchar = () => nav('character', { id, cid: null });
  ACT.place = t => nav('place', { id, plid: t.dataset.id });
  ACT.newplace = () => nav('place', { id, plid: null });
  if ($('#mem')) $('#mem').oninput = e => { p.memory = e.target.value; save(p); };
  ACT.memupd = async t => {
    snap(p, 'story memory'); t.disabled = true; t.innerHTML = '<span class="spin"></span> Reading the story…';
    try { await updateMemory(p); save(p); show(); toast('Story memory updated'); }
    catch (e) { toast(e.message, 4500); t.disabled = false; t.innerHTML = ICON.spark + ' Update from the story with AI'; }
  };
  ACT.edit = () => nav('wizard', { id });
  ACT.read = () => openReader(p, 0);
  ACT.backup = async () => { await makeBackup(p); show(); };
  ACT.pdf = t => exportManga(p, 'pdf', t, m => { if (live(tok)) $('#exp').textContent = m; });
  ACT.cbz = t => exportManga(p, 'cbz', t, m => { if (live(tok)) $('#exp').textContent = m; });
  ACT.addchap = () => { p.chapters.push(newChapter(p.chapters.length, p.chapters[0]?.pages.length || 8, p.panelsPerPage || 5)); save(p); show(); };
  for (const im of $$('img[data-img]')) loadImg(im.dataset.img).then(x => { if (x && live(tok)) im.src = x.src; });
};

// Keeps a short running summary of the story (events, relationships, where things stand) for the AI.
async function updateMemory(p) {
  const done = p.chapters.map((ch, i) => {
    const pages = ch.pages.map((pg, k) => pg.panels.filter(x => x.desc.trim()).map(x => `${x.desc} ${x.bubbles.map(b => (b.who ? b.who + ': ' : '') + '"' + b.text + '"').join(' ')}`).join(' ')).filter(Boolean);
    return pages.length || ch.summary ? `Chapter ${i + 1} "${ch.title}":\n${ch.summary || ''}\n${pages.join('\n').slice(0, 3000)}` : '';
  }).filter(Boolean).join('\n\n');
  if (!done) throw new Error('Write some chapters or pages first');
  const txt = await genText(`You are the story editor of the manga "${p.title}". Characters:\n${castText(p)}\n${p.memory ? 'Previous story memory:\n' + p.memory + '\n' : ''}Story written so far:\n${done.slice(-12000)}
Write an updated STORY MEMORY: plain text, at most 200 words, as short lines under these headings:
Key events so far:
Relationships:
Where things stand now:
Open threads:
Only state facts from the story; do not invent anything.`);
  p.memory = txt.trim();
}
async function planChapter(p, ci) {
  const c = p.chapters[ci];
  const prev = p.chapters.slice(0, ci).map((x, i) => `Chapter ${i + 1}: ${x.summary || x.title}`).join('\n');
  const notes = c.summary.trim();
  const txt = await genText(`You are a manga writer. Manga: "${p.title}". Genre: ${p.genre || 'any'}. Story idea: ${p.synopsis || 'surprise me'}.
Characters:\n${castText(p)}\n${placesText(p)}${memoryText(p)}${prev ? 'Earlier chapters:\n' + prev + '\n' : ''}${notes ? `The author's notes for this chapter:\n${notes}\n` : ''}Write a page-by-page plan for chapter ${ci + 1} of ${p.chapters.length}, which has exactly ${c.pages.length} pages.
STRICT RULES:
- ${notes ? "Follow the author's notes exactly: keep every event, in the same order, and do not change what happens, who does it, or how it ends." : 'Continue the story idea and earlier chapters naturally.'}
- Do NOT add new major events, twists, deaths, romances, flashbacks, powers or reveals that are not in the notes. Only add small connecting moments (reactions, setting, quiet beats) to fill the pages.
- Only use the characters listed above. Do not invent new named characters; unnamed background people (guards, crowd) are fine.
- Keep each character's personality as described.
Format, plain text only:
Line 1: a short chapter title.
Then exactly ${c.pages.length} lines, one per page: "Page 1: ...", "Page 2: ..." - each 1-2 sentences saying what happens on that page.`);
  const lines = txt.trim().split('\n').filter(Boolean);
  if (lines.length > 1) { c.title = lines[0].replace(/^(chapter\s*\d+\s*[:\-–]\s*)|[*#"]/gi, '').trim().slice(0, 60) || c.title; c.summary = lines.slice(1).map(l => l.replace(/[*#]/g, '').trim()).join('\n').trim(); }
  else c.summary = txt.trim();
}
async function writePage(p, ci, pi) {
  const c = p.chapters[ci], pg = c.pages[pi];
  const bm = (c.summary || '').match(new RegExp('^\\s*page\\s*' + (pi + 1) + '\\s*[:.\\-–]\\s*(.+)$', 'im')); const beat = bm ? bm[1].trim() : '';
  const prevPg = c.pages[pi - 1];
  const prevTxt = prevPg ? prevPg.panels.map((x, i) => `Panel ${i + 1}: ${x.desc} ${x.bubbles.map(b => '"' + b.text + '"').join(' ')}`).join('\n') : '(this is the first page of the chapter)';
  const txt = await genText(`You are a manga writer. Write page ${pi + 1} of ${c.pages.length} of chapter ${ci + 1} ("${c.title}") of the manga "${p.title}".
Genre: ${p.genre || 'any'}. Story idea: ${p.synopsis || 'surprise me'}.
Chapter plan: ${c.summary || '(none - continue the story naturally)'}
${beat ? `THIS PAGE (page ${pi + 1}) must show exactly this and nothing more: ${beat}` : ''}
Characters:\n${castText(p)}
${placesText(p)}${memoryText(p)}${p.characters.some(ch => outfitOf(c, ch)) ? 'Outfits in this chapter (use these, not the usual outfits):\n' + p.characters.filter(ch => outfitOf(c, ch)).map(ch => `- ${ch.name}: ${outfitOf(c, ch)}`).join('\n') + '\n' : ''}Previous page:\n${prevTxt}
STRICT RULES:
- Show only what the plan says happens on this page. Do not jump ahead to events of later pages and do not add new events, twists or reveals.
- Only use the characters listed above, by their exact names. Do not invent new named characters; unnamed background people are fine.
- Never change a character's looks, outfit or personality from their description.
- Panel descriptions must be visual: what the camera sees (who, pose, action, expression, setting). No inner thoughts or backstory in descriptions.
- "characters" must list EVERY named character visible in that panel, and nobody who is not visible.
- "others" must list every unnamed person visible (enemies, guards, crowd) WITH a number, e.g. "3 armed gang thugs". If the plan mentions enemies or opponents on this page, they must appear in the panels where the action happens. Use "" if there is nobody else.
- The description must agree with "characters" and "others": do not mention people who are not listed there.
Write exactly ${pg.panels.length} panels. Keep dialogue short like real manga (max 15 words per bubble, 0-2 bubbles per panel).
Reply with ONLY this JSON and nothing else:
{"panels":[{"description":"what is visible in the panel, 1-2 sentences, describe action, setting and expressions","shot":"one of: ${SHOTS.slice(1).map(s => s[1]).join(', ')}","characters":["exact character names in the panel"],"others":"unnamed people visible, with a number, or empty","outfit":"only if someone's clothing changes in this panel (e.g. takes off a jacket), else empty","place":"exact place name from the Places list, or empty","dialogue":[{"speaker":"name or Narrator","text":"...","type":"speech|thought|shout|narration"}]}]}`);
  const j = parseJSON(txt); const arr = Array.isArray(j.panels) ? j.panels : [];
  if (!arr.length) throw new Error('Story AI gave no panels - try again');
  pg.panels.forEach((pn, i) => {
    const a = arr[i]; if (!a) return;
    pn.desc = String(a.description || '').trim();
    const sh = String(a.shot || '').toLowerCase(); const m = SHOTS.find(s => s[0] !== 'auto' && sh && (s[1].toLowerCase().startsWith(sh.slice(0, 6)) || sh.includes(s[1].toLowerCase().split(' ')[0])));
    pn.shot = m ? m[0] : 'auto';
    const names = (a.characters || []).map(n => String(n).toLowerCase());
    pn.chars = p.characters.filter(ch => ch.name && names.some(n => n.includes(ch.name.toLowerCase()) || ch.name.toLowerCase().includes(n))).map(ch => ch.id);
    pn.others = String(a.others || '').trim();
    pn.outfit = String(a.outfit || '').trim();
    { const pl = String(a.place || '').toLowerCase().trim(); const m = pl && (p.places || []).find(x => x.name && (pl.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(pl))); pn.place = m ? m.id : ''; }
    pn.bubbles = (a.dialogue || []).slice(0, 4).map(dl => ({ id: uid(), who: String(dl.speaker || ''), text: String(dl.text || '').trim(),
      kind: BUBBLE_TYPES.some(b => b[0] === dl.type) ? dl.type : (String(dl.speaker).toLowerCase() === 'narrator' ? 'narration' : 'speech') })).filter(b => b.text);
  });
}

VIEWS.chapter = async ({ id, ci }, tok) => {
  const p = getProj(id); const c = p?.chapters[ci]; if (!c) return back();
  frame(`Ch. ${ci + 1}: ${c.title}`, `
    <label class="f" for="c-title">Chapter title</label><input id="c-title" type="text" value="${esc(c.title)}">
    <label class="f" for="c-sum">What happens in this chapter <small>(rough notes are fine - the AI expands them)</small></label>
    <textarea id="c-sum" placeholder="Kai arrives in the cursed village and meets Rin…">${esc(c.summary)}</textarea>
    <div class="row"><button class="btn" data-act="plan" id="plan">${ICON.spark} Write chapter plan with AI</button>
    <button class="btn red" data-act="auto">${ICON.spark} Make whole chapter with AI</button></div>
    <p class="small muted">Make whole chapter: expands your notes into a page-by-page plan and writes every page's panels and dialogue. Then you check the pages and tap “Draw all empty panels”.</p>
    ${p.characters.length ? `<details class="adv" ${c.outfits && Object.values(c.outfits).some(Boolean) ? 'open' : ''}><summary>Outfits in this chapter</summary>
      <p class="small muted">Leave blank for a character's usual outfit. Whatever you write here is used in every panel of this chapter, so clothes stay the same from panel to panel.</p>
      ${p.characters.map(ch => `<label class="f" for="of-${esc(ch.id)}">${esc(ch.name || 'Unnamed')}</label><input id="of-${esc(ch.id)}" type="text" data-oc="${esc(ch.id)}" value="${esc((c.outfits || {})[ch.id] || '')}" placeholder="usual outfit">`).join('')}</details>` : ''}
    <div class="sec"><h2>Pages</h2><span class="small muted">Tap a page to edit it</span></div>
    <div class="grid">${c.pages.map((pg, i) => `<button class="pg" data-act="page" data-i="${i}"><canvas data-pg="${i}" width="100" height="141"></canvas>Page ${i + 1}</button>`).join('')}</div>
    <div class="row" style="margin-top:16px"><button class="btn" data-act="addpage">${ICON.plus} Add page</button><button class="btn" data-act="export">${ICON.save} Save chapter images</button><button class="btn" data-act="share">${ICON.book} Share chapter</button></div>
    <div id="bulk" class="small muted" style="margin-top:10px"></div>
    <details class="adv"><summary>More</summary><button class="btn wide" data-act="delchap">${ICON.trash} Delete this chapter</button></details>`,
    `<button class="btn" data-act="read">${ICON.book} Read</button><button class="btn red" data-act="drawall" id="drawall">${ICON.brush} Draw all empty panels</button>`);
  $('#c-title').oninput = e => { c.title = e.target.value; $('#ttl').textContent = `Ch. ${ci + 1}: ${c.title}`; save(p); };
  $('#c-sum').oninput = e => { c.summary = e.target.value; save(p); };
  for (const el of $$('[data-oc]')) el.oninput = e => { c.outfits = c.outfits || {}; c.outfits[e.target.dataset.oc] = e.target.value; save(p); };
  ACT.page = t => nav('page', { id, ci, pi: +t.dataset.i });
  ACT.read = () => openReader(p, ci);
  ACT.addpage = () => { snap(p, 'add page'); c.pages.push(newPage(p.panelsPerPage || 5)); save(p); show(); };
  ACT.delchap = async () => {
    if (p.chapters.length < 2) return toast('A manga needs at least one chapter');
    if (!confirm(`Delete ${c.title} and its art?`)) return;
    snap(p, 'delete chapter'); p.chapters.splice(ci, 1); await save(p, true); back(); toast('Chapter deleted - tap Undo to bring it back', 4000);
  };
  ACT.plan = async t => {
    snap(p, 'chapter plan'); t.disabled = true; t.innerHTML = '<span class="spin"></span> Writing…';
    try { await planChapter(p, ci); save(p); show(); }
    catch (e) { toast(e.message, 4500); t.disabled = false; t.innerHTML = ICON.spark + ' Write chapter plan with AI'; }
  };
  ACT.auto = async t => {
    if (!p.characters.length && !confirm('No characters yet - the AI will invent them in the text but they won\'t look consistent. Continue?')) return;
    const written = pg => pg.panels.some(x => x.desc.trim());
    const redo = c.pages.some(written) && confirm('Some pages already have panel descriptions. Rewrite them too?\n\nOK = rewrite every page\nCancel = only fill empty pages');
    snap(p, 'make whole chapter'); t.disabled = true; const st = m => { if (live(tok)) $('#bulk').textContent = m; };
    try {
      if (redo || !c.pages.some(written)) { st('Step 1/2: planning the chapter…'); await planChapter(p, ci); save(p); }
      if (live(tok)) { $('#c-title').value = c.title; $('#c-sum').value = c.summary; }
      for (let i = 0; i < c.pages.length; i++) {
        if (!redo && written(c.pages[i])) continue;
        st(`Step 2/2: writing page ${i + 1} of ${c.pages.length}…`); await writePage(p, ci, i); save(p);
        const cv = $(`canvas[data-pg="${i}"]`); if (cv && live(tok)) renderPage(cv, p, c.pages[i], 0.2);
      }
      await flushSaves();
      if (!live(tok)) return toast('Chapter written. Open it to check the pages, then draw.', 4500);
      try { st('Updating story memory…'); await updateMemory(p); save(p); } catch (e) {}
      st('Pages written. Check them first: tap a page to read and fix its panels. When it looks right, tap “Draw all empty panels”.');
      toast('Chapter written - check the pages, then tap Draw all empty panels', 5000);
    } catch (e) { toast(e.message, 5000); st('Stopped: ' + e.message + ' - tap the button again to continue.'); }
    if (live(tok)) t.disabled = false;
  };
  ACT.share = t => shareChapter(p, ci, t, m => { if (live(tok)) $('#bulk').textContent = m; });
  ACT.export = async t => {
    t.disabled = true; const cv = document.createElement('canvas');
    for (let i = 0; i < c.pages.length; i++) {
      t.textContent = `Saving ${i + 1}/${c.pages.length}…`;
      await renderPage(cv, p, c.pages[i], 1.5, false); download(await canvasBlob(cv), `${fname(p.title)}-ch${ci + 1}-p${String(i + 1).padStart(2, '0')}.png`); await sleep(700);
    }
    t.disabled = false; t.innerHTML = ICON.save + ' Save chapter images'; toast('Pages saved to Downloads');
  };
  ACT.drawall = async t => {
    const todo = []; c.pages.forEach(pg => pg.panels.forEach(x => { if (!x.img && (x.desc.trim() || x.chars.length)) todo.push([pg, x]); }));
    if (!todo.length) return toast('No empty panels with a description. Write panel descriptions first (or use “Write this page with AI”).', 4500);
    const n = todo.filter(([pg, x]) => enqueue(p, pg, x)).length;
    $('#bulk').innerHTML = `${plural(n, 'panel')} added to the drawing queue. You can keep working - they draw in the background. <button class="btn" data-act="qstop" style="margin-top:6px">Stop queue</button>`;
  };
  ACT.qstop = cancelQueue;
  VIEW_HOOK = (pn, page) => { if (!live(tok)) return; const i = c.pages.indexOf(page); const cv = i >= 0 && $(`canvas[data-pg="${i}"]`); if (cv) renderPage(cv, p, page, 0.2); };
  for (const cv of $$('canvas[data-pg]')) { if (!live(tok)) break; await renderPage(cv, p, c.pages[+cv.dataset.pg], 0.2); }
};

VIEWS.page = async ({ id, ci, pi }, tok) => {
  const p = getProj(id); const c = p?.chapters[ci]; const pg = c?.pages[pi]; if (!pg) return back();
  const opts = LAYOUTS[pg.panels.length] || [[1]];
  const charChips = pn => p.characters.length ? p.characters.map(ch => `<button type="button" class="chip" data-act="pchar" data-pid="${pn.id}" data-cid="${esc(ch.id)}" aria-pressed="${pn.chars.includes(ch.id)}">${esc(ch.name || 'Unnamed')}</button>`).join('')
    : '<span class="small muted">No characters yet - create them from the manga\'s Characters tab.</span>';
  const panelCard = (pn, i) => {
    const job = JOBS.get(pn.id);
    return `<div class="card pnl ${job ? 'busy' : ''}" id="pn-${pn.id}">
      <div class="head"><h3>Panel ${i + 1}</h3>${job ? `<span class="small"><span class="spin"></span> ${esc(job)}</span>` : pn.img ? '<span class="small muted">Drawn</span>' : ''}</div>
      <label class="f" for="d-${pn.id}" style="margin-top:4px">What we see</label>
      <textarea id="d-${pn.id}" data-pid="${pn.id}" data-k="desc" placeholder="Kai stands on the rooftop at night, sword drawn, rain falling">${esc(pn.desc)}</textarea>
      <label class="f">Who is in it</label><div class="chips">${charChips(pn)}</div>
      <label class="f" for="o-${pn.id}">Others in the panel <small>(enemies, crowd - with how many)</small></label>
      <input id="o-${pn.id}" type="text" data-pid="${pn.id}" data-k="others" value="${esc(pn.others || '')}" placeholder="3 masked gang thugs with pipes">
      ${(p.places || []).length ? `<label class="f" for="pl-${pn.id}">Where</label><select id="pl-${pn.id}" data-pid="${pn.id}" data-k="place"><option value="">(not a saved place)</option>${p.places.map(x => `<option value="${esc(x.id)}" ${pn.place === x.id ? 'selected' : ''}>${esc(x.name || 'Unnamed place')}</option>`).join('')}</select>` : ''}
      <label class="f" for="w-${pn.id}">Outfit change in this panel <small>(optional)</small></label>
      <input id="w-${pn.id}" type="text" data-pid="${pn.id}" data-k="outfit" value="${esc(pn.outfit || '')}" placeholder="Mira has taken her jacket off">
      <label class="f" for="s-${pn.id}">Camera shot</label>
      <select id="s-${pn.id}" data-pid="${pn.id}" data-k="shot">${SHOTS.map(s => `<option value="${s[0]}" ${pn.shot === s[0] ? 'selected' : ''}>${esc(s[1])}</option>`).join('')}</select>
      <label class="f">Speech bubbles <small>(up to 4 show per panel)</small></label>
      ${pn.bubbles.map((b, k) => `<div class="bub"><textarea data-pid="${pn.id}" data-b="${k}" placeholder="What they say">${esc(b.text)}</textarea>
        <select data-pid="${pn.id}" data-bk="${k}" aria-label="Bubble type">${BUBBLE_TYPES.map(t => `<option value="${t[0]}" ${b.kind === t[0] ? 'selected' : ''}>${t[1]}</option>`).join('')}</select>
        <button class="ib" data-act="delbub" data-pid="${pn.id}" data-k="${k}" aria-label="Remove bubble">${ICON.x}</button></div>`).join('')}
      <button class="btn" data-act="addbub" data-pid="${pn.id}" style="margin-top:8px">${ICON.plus} Add bubble</button>
      <label class="f">Sound effects <small>(drag them on the page)</small></label>
      ${(pn.sfx || []).map((fx, k) => `<div class="bub"><input type="text" data-pid="${pn.id}" data-fx="${k}" value="${esc(fx.text)}" placeholder="BAM!">
        <button class="ib" data-act="fxred" data-pid="${pn.id}" data-k="${k}" aria-label="Red or black" aria-pressed="${!!fx.red}" style="color:${fx.red ? '#d7261e' : 'inherit'}">●</button>
        <button class="ib" data-act="delfx" data-pid="${pn.id}" data-k="${k}" aria-label="Remove sound effect">${ICON.x}</button></div>`).join('')}
      <button class="btn" data-act="addfx" data-pid="${pn.id}" style="margin-top:8px">${ICON.plus} Add sound effect</button>
      <div id="im-${pn.id}">${pn.img ? `<img class="thumb" data-img="${pn.img}" alt="Panel ${i + 1} art">` : ''}</div>
      ${(pn.hist || []).length ? `<details class="adv"><summary>Earlier versions (${pn.hist.length})</summary><p class="small muted">Tap one to switch back to it. The current art is kept here too.</p>
        <div class="hist">${pn.hist.map((h, k) => `<button data-act="hist" data-pid="${pn.id}" data-k="${k}" aria-label="Use version ${k + 1}"><img data-img="${h}" alt=""></button>`).join('')}</div></details>` : ''}
      <div class="row" style="margin-top:10px">
        <button class="btn ${pn.img ? '' : 'red'}" data-act="draw" data-pid="${pn.id}" ${job ? 'disabled' : ''}>${ICON.brush} ${pn.img ? 'Redraw' : 'Draw panel'}</button>
        <button class="btn" data-act="try3" data-pid="${pn.id}" ${job ? 'disabled' : ''}>${ICON.spark} Try 3 versions</button>
        ${pn.img && SERVER && S.engine === 'sd' ? `<button class="btn" data-act="fix" data-pid="${pn.id}" ${job ? 'disabled' : ''}>${ICON.brush} Fix a spot</button>` : ''}
        ${pn.img ? `<button class="btn" data-act="rmimg" data-pid="${pn.id}">${ICON.trash} Remove art</button>` : ''}
      </div>
      <details class="adv"><summary>Fine-tune</summary>
        <label class="row small" style="min-height:44px"><input type="checkbox" data-pid="${pn.id}" data-k="lock" ${pn.lock ? 'checked' : ''} style="width:22px;height:22px"> Keep the same look when redrawing (lock seed ${pn.seed})</label>
        ${pn.img ? `<label class="f">Frame the art <small>(zoom and slide it inside the panel)</small></label>
        <div class="crop"><label class="small">Zoom<input type="range" min="1" max="3" step="0.05" data-pid="${pn.id}" data-crop="z" value="${(pn.crop && pn.crop.z) || 1}"></label>
        <label class="small">Left ↔ right<input type="range" min="-1" max="1" step="0.02" data-pid="${pn.id}" data-crop="x" value="${(pn.crop && pn.crop.x) || 0}"></label>
        <label class="small">Up ↕ down<input type="range" min="-1" max="1" step="0.02" data-pid="${pn.id}" data-crop="y" value="${(pn.crop && pn.crop.y) || 0}"></label>
        <button class="btn" data-act="cropreset" data-pid="${pn.id}">Reset framing</button></div>` : ''}
        <label class="f" for="x-${pn.id}">Extra art tags</label><input id="x-${pn.id}" type="text" data-pid="${pn.id}" data-k="extra" value="${esc(pn.extra)}" placeholder="rain, neon signs, dramatic lighting">
      </details></div>`;
  };
  frame(`Ch. ${ci + 1} · Page ${pi + 1}`, `
    <div class="row" style="margin-bottom:10px"><button class="btn" data-act="prev" ${pi === 0 ? 'disabled' : ''} aria-label="Previous page">${ICON.left}</button>
      <div class="grow small muted" style="text-align:center">Page ${pi + 1} of ${c.pages.length}</div>
      <button class="btn" data-act="next" ${pi >= c.pages.length - 1 ? 'disabled' : ''} aria-label="Next page">${ICON.right}</button></div>
    <div class="preview"><canvas id="pv" width="1000" height="1414" style="touch-action:none"></canvas></div>
    <div id="bubbar" class="bubbar small"><span id="bubhint">Tip: drag a speech bubble on the page to move it.</span></div>
    <div class="counts" style="margin-top:14px;grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
      <div><div class="lab">Panels on this page</div>${stepper('pcount', pg.panels.length, LIMITS.panels)}</div>
      <div><div class="lab">Layout</div><button class="btn wide" data-act="layout" ${opts.length < 2 ? 'disabled' : ''}>${ICON.grid} Layout ${pg.layout % opts.length + 1}/${opts.length}</button></div>
    </div>
    <button class="btn wide" data-act="write" style="margin-top:12px">${ICON.spark} Write this page with AI</button>
    <div id="panels">${pg.panels.map(panelCard).join('')}</div>
    <button class="btn wide" data-act="savepg" style="margin-top:6px">${ICON.save} Save page as image</button>`,
    `<button class="btn red" data-act="drawpage" id="drawpage">${ICON.brush} Draw all panels</button>`);

  const pv = $('#pv'); let pvT;
  let sel = null; // selected bubble { pn, k }
  const overlay = () => {
    const h = sel && (pv._hits || []).find(x => pg.panels[x.i] === sel.pn && x.k === sel.k && x.type === sel.type); if (!h) return;
    const g = pv.getContext('2d'); g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    g.setLineDash([10, 7]); g.lineWidth = 3; g.strokeStyle = '#d7261e'; g.strokeRect(h.cx - h.rx - 6, h.cy - h.ry - 6, (h.rx + 6) * 2, (h.ry + 6) * 2);
    if (h.tipX != null) { g.setLineDash([]); g.fillStyle = '#d7261e'; g.beginPath(); g.arc(h.tipX, h.tipY, 13, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.stroke(); }
    g.restore();
  };
  const redraw = (delay = 350) => { clearTimeout(pvT); pvT = setTimeout(async () => { if (!live(tok)) return; await renderPage(pv, p, pg, 1); overlay(); }, delay); };
  const bubBar = () => {
    $('#bubbar').innerHTML = sel ? `<span class="grow">${sel.type === 'sfx' ? 'Sound effect' : 'Bubble'} selected: drag to move${(pv._hits || []).some(x => pg.panels[x.i] === sel.pn && x.k === sel.k && x.type === sel.type && x.tipX != null) ? ', drag the red dot to aim the tail' : ''}.</span>
      <button class="btn" data-act="bsz" data-d="-1" aria-label="Smaller">A−</button><button class="btn" data-act="bsz" data-d="1" aria-label="Bigger">A+</button>
      ${sel.type === 'sfx' ? '<button class="btn" data-act="brot" aria-label="Tilt">⟳ Tilt</button>' : ''}
      <button class="btn" data-act="breset">Reset</button><button class="btn" data-act="bdone">Done</button>`
      : '<span id="bubhint">Tip: drag a speech bubble on the page to move it.</span>';
  };
  const selItem = () => sel && (sel.type === 'sfx' ? sel.pn.sfx[sel.k] : sel.pn.bubbles[sel.k]);
  ACT.brot = () => { const f = selItem(); if (!f) return; snap(p, 'tilt'); const r = f.rot == null ? -10 : +f.rot; f.rot = r >= 20 ? -20 : r + 10; save(p); redraw(0); };
  ACT.bsz = t => { if (!sel) return; snap(p, 'size'); const b = selItem(); b.size = clamp(Math.round(((+b.size || 1) + 0.15 * +t.dataset.d) * 100) / 100, 0.5, 2.2); save(p); redraw(0); };
  ACT.breset = () => { if (!sel) return; snap(p, 'reset'); const b = selItem(); delete b.px; delete b.py; delete b.tx; delete b.ty; delete b.size; delete b.rot; save(p); redraw(0); };
  ACT.bdone = () => { sel = null; bubBar(); redraw(0); };
  { // drag bubbles / tails on the page preview
    let drag = null;
    const pt = e => { const r = pv.getBoundingClientRect(); return [(e.clientX - r.left) * PW / r.width, (e.clientY - r.top) * PH / r.height]; };
    pv.addEventListener('pointerdown', e => {
      const [x, y] = pt(e); const hits = pv._hits || [];
      const tip = sel && hits.find(h => pg.panels[h.i] === sel.pn && h.k === sel.k && h.type === sel.type && h.tipX != null && Math.hypot(x - h.tipX, y - h.tipY) < 34);
      const h = tip || [...hits].reverse().find(h => ((x - h.cx) / (h.rx + 8)) ** 2 + ((y - h.cy) / (h.ry + 8)) ** 2 <= 1);
      if (!h) { if (sel) { sel = null; bubBar(); redraw(0); } return; }
      e.preventDefault(); pv.setPointerCapture(e.pointerId); snap(p, tip ? 'aim tail' : 'move');
      sel = { pn: pg.panels[h.i], k: h.k, type: h.type }; bubBar();
      drag = { tip: !!tip, box: h.box, dx: x - h.cx, dy: y - h.cy };
      redraw(0);
    });
    pv.addEventListener('pointermove', e => {
      if (!drag) return; const [x, y] = pt(e); const b = selItem(), bx = drag.box;
      if (drag.tip) { b.tx = clamp((x - bx.x) / bx.w, 0.02, 0.98); b.ty = clamp((y - bx.y) / bx.h, 0.02, 0.98); }
      else { b.px = clamp((x - drag.dx - bx.x) / bx.w, 0, 1); b.py = clamp((y - drag.dy - bx.y) / bx.h, 0, 1); }
      renderPage(pv, p, pg, 1).then(overlay);
    });
    const end = () => { if (drag) { drag = null; save(p); } };
    pv.addEventListener('pointerup', end); pv.addEventListener('pointercancel', end);
  }
  const findPn = idv => pg.panels.find(x => x.id === idv);
  const refreshCard = pn => {
    if (!live(tok)) return; const el = $('#pn-' + pn.id); if (!el) return;
    const open = el.querySelector('details')?.open;
    const tmp = document.createElement('div'); tmp.innerHTML = panelCard(pn, pg.panels.indexOf(pn)); el.replaceWith(tmp.firstElementChild);
    if (open) $('#pn-' + pn.id + ' details').open = true;
    hydrate(); redraw(50);
  };
  const hydrate = () => { for (const im of $$('img[data-img]')) if (!im.src) loadImg(im.dataset.img).then(x => { if (x && live(tok)) im.src = x.src; }); };

  $('#panels').addEventListener('input', e => {
    const t = e.target, pn = findPn(t.dataset.pid); if (!pn) return;
    if (t.dataset.k === 'lock') pn.lock = t.checked;
    else if (t.dataset.k) pn[t.dataset.k] = t.value;
    else if (t.dataset.b !== undefined) pn.bubbles[+t.dataset.b].text = t.value;
    else if (t.dataset.bk !== undefined) pn.bubbles[+t.dataset.bk].kind = t.value;
    else if (t.dataset.fx !== undefined) pn.sfx[+t.dataset.fx].text = t.value;
    else if (t.dataset.crop) { pn.crop = pn.crop || {}; pn.crop[t.dataset.crop] = +t.value; save(p); redraw(30); return; }
    save(p); redraw();
  });
  bindSteppers((k, v) => {
    const lost = pg.panels.slice(v).filter(x => x.img).length;
    if (lost && !confirm(`Removing panels deletes ${plural(lost, 'drawn panel')}. OK?`)) { $('#pcount').textContent = pg.panels.length; return; }
    snap(p, 'panel count'); setPanelCount(pg, v); save(p); show();
  });
  ACT.layout = () => { snap(p, 'layout'); pg.layout = (pg.layout + 1) % opts.length; save(p); show(); };
  ACT.prev = () => nav('page', { id, ci, pi: pi - 1 }, true);
  ACT.next = () => nav('page', { id, ci, pi: pi + 1 }, true);
  ACT.pchar = t => { const pn = findPn(t.dataset.pid); const cid = t.dataset.cid; pn.chars = pn.chars.includes(cid) ? pn.chars.filter(x => x !== cid) : [...pn.chars, cid]; t.setAttribute('aria-pressed', pn.chars.includes(cid)); save(p); };
  ACT.addbub = t => { const pn = findPn(t.dataset.pid); pn.bubbles.push({ id: uid(), text: '', kind: 'speech', who: '' }); save(p); refreshCard(pn); $(`#pn-${pn.id} textarea[data-b="${pn.bubbles.length - 1}"]`)?.focus(); };
  ACT.addfx = t => { const pn = findPn(t.dataset.pid); snap(p, 'add sound effect'); pn.sfx = pn.sfx || []; pn.sfx.push({ text: '', red: false }); save(p); refreshCard(pn); $(`#pn-${pn.id} input[data-fx="${pn.sfx.length - 1}"]`)?.focus(); };
  ACT.delfx = t => { const pn = findPn(t.dataset.pid); snap(p, 'delete sound effect'); pn.sfx.splice(+t.dataset.k, 1); if (sel && sel.type === 'sfx') sel = null; bubBar(); save(p); refreshCard(pn); };
  ACT.fxred = t => { const pn = findPn(t.dataset.pid); const fx = pn.sfx[+t.dataset.k]; fx.red = !fx.red; save(p); refreshCard(pn); };
  ACT.cropreset = t => { const pn = findPn(t.dataset.pid); snap(p, 'reset framing'); delete pn.crop; save(p); refreshCard(pn); };
  ACT.delbub = t => { snap(p, 'delete bubble'); const pn = findPn(t.dataset.pid); pn.bubbles.splice(+t.dataset.k, 1); save(p); refreshCard(pn); };
  ACT.rmimg = t => { const pn = findPn(t.dataset.pid); snap(p, 'remove art'); setPanelArt(pn, null); save(p); refreshCard(pn); };
  ACT.hist = t => { const pn = findPn(t.dataset.pid); const h = pn.hist[+t.dataset.k]; if (!h) return;
    snap(p, 'switch version'); pn.hist.splice(+t.dataset.k, 1); setPanelArt(pn, h); save(p); refreshCard(pn); toast('Switched to that version'); };
  ACT.draw = t => { const pn = findPn(t.dataset.pid); drawPanel(p, pg, pn, () => refreshCard(pn)); };
  ACT.try3 = t => { const pn = findPn(t.dataset.pid); drawVariants(p, pg, pn, () => { if (live(tok)) refreshCard(pn); }); };
  ACT.fix = t => { const pn = findPn(t.dataset.pid); fixSpot(p, pn, () => { if (live(tok)) refreshCard(pn); }); };
  ACT.drawpage = async t => {
    const todo = pg.panels.filter(x => x.desc.trim() || x.chars.length);
    if (!todo.length) return toast('Describe at least one panel first, or tap “Write this page with AI”.', 4000);
    const n = todo.filter(pn => enqueue(p, pg, pn)).length; todo.forEach(refreshCard);
    toast(n ? `${plural(n, 'panel')} queued - they draw in the background` : 'Those panels are already being drawn');
  };
  VIEW_HOOK = (pn, page) => { if (page === pg) refreshCard(pn); };
  ACT.savepg = async () => { const cv = document.createElement('canvas'); await renderPage(cv, p, pg, 1.5, false); download(await canvasBlob(cv), `${fname(p.title)}-ch${ci + 1}-p${String(pi + 1).padStart(2, '0')}.png`); toast('Page saved to Downloads'); };
  ACT.write = async t => {
    if (pg.panels.some(x => x.desc.trim() || x.bubbles.length) && !confirm('Replace this page\'s panel descriptions and bubbles with AI-written ones? (Art stays.)')) return;
    snap(p, 'write page'); t.disabled = true; t.innerHTML = '<span class="spin"></span> Writing page…';
    try {
      await writePage(p, ci, pi);
      save(p); show(); toast('Page written - check it, then tap Draw all panels');
    } catch (e) { toast(e.message, 4500); t.disabled = false; t.innerHTML = ICON.spark + ' Write this page with AI'; }
  };
  hydrate(); await renderPage(pv, p, pg, 1);
};

VIEWS.character = async ({ id, cid }, tok) => {
  const p = getProj(id); if (!p) return back();
  const existing = cid && p.characters.find(c => c.id === cid);
  const c = existing ? { ...existing } : { id: 'c_' + uid(), name: '', desc: '', seed: rseed(), portrait: null };
  if (c.desc == null) c.desc = [charLook(c), c.personality].filter(Boolean).join('. ');
  frame(existing ? (c.name || 'Character') : 'New character', `
    <div class="row" style="align-items:flex-start;flex-wrap:nowrap"><img class="portrait" id="por" alt="Portrait" ${c.portrait ? '' : 'hidden'}><div class="portrait" id="porph" ${c.portrait ? 'hidden' : ''} style="display:grid;place-items:center;font-size:13px;text-align:center;padding:8px" >No portrait yet</div>
      <div class="grow"><p class="small muted" style="margin-top:0">Your description is added to every panel this character is in, so they look the same through the whole manga. The drawing always shows them full body, head to toe, so you can check the whole outfit.</p>
      <button class="btn wide" data-act="portrait" id="pbtn">${ICON.brush} ${c.portrait ? 'Redraw portrait' : 'Draw portrait'}</button></div></div>
    ${existing ? `<details class="adv" ${c.sheet ? 'open' : ''}><summary>Expression sheet</summary>
      <p class="small muted">Six faces of this character (happy, angry, sad, surprised, embarrassed, determined) to check they stay on-model.</p>
      <img class="thumb" id="sheet" alt="Expression sheet" ${c.sheet ? '' : 'hidden'}>
      <button class="btn wide" data-act="sheet" style="margin-top:8px">${ICON.brush} ${c.sheet ? 'Redraw' : 'Draw'} expression sheet</button></details>` : ''}
    <label class="f" for="ch-name">Name</label><input id="ch-name" type="text" data-k="name" value="${esc(c.name)}" placeholder="Mira">
    <label class="f" for="ch-desc">Description <small>(looks first: hair, eyes, body, outfit - then personality)</small></label>
    <textarea id="ch-desc" data-k="desc" style="min-height:240px" placeholder="Young woman, slim. Messy shoulder-length teal hair, warm brown eyes, freckles. Oversized yellow raincoat over a black hoodie, ripped jeans, red sneakers. Cheerful, reckless and loyal; a street courier who knows every shortcut in the city.">${esc(c.desc)}</textarea>
    <p class="small muted" id="desc-count"></p>
    ${existing ? `<details class="adv"><summary>More</summary><button class="btn wide" data-act="delc">${ICON.trash} Delete character</button></details>` : ''}`,
    `<button class="btn red" data-act="savec">Save character</button>`);
  if (c.portrait) loadImg(c.portrait).then(x => { if (x && live(tok)) $('#por').src = x.src; });
  if (c.sheet) loadImg(c.sheet).then(x => { if (x && live(tok)) $('#sheet').src = x.src; });
  ACT.sheet = async t => {
    if (!charLook(c)) return toast('Write a description first');
    t.disabled = true; t.innerHTML = '<span class="spin"></span> Drawing…';
    try {
      const { w, h } = sizeFor(3 / 2);
      const refs = SERVER && S.engine === 'sd' && S.charRef && S.cnModel && c.portrait ? [(await blobToData(await DB.getImage(c.portrait))).split(',')[1]] : [];
      const blob = await genImage({ prompt: [styleOf(p).p, 'character expression sheet, the same character drawn 6 times as head and shoulders portraits in a 3 by 2 grid, expressions: happy smiling, angry shouting, sad crying, surprised, embarrassed blushing, determined, consistent face and hair in every portrait, plain background', charLook(c), 'no text, no labels'].join(', '),
        negative: negPrompt(p), w, h, seed: rseed(), refs }, s => { if (live(tok)) t.innerHTML = `<span class="spin"></span> Waiting ${s}s…`; });
      c.sheet = await setImage(blob); if (existing) commit();
      if (live(tok)) { const x = await loadImg(c.sheet); $('#sheet').src = x.src; $('#sheet').hidden = false; }
    } catch (e) { toast(e.message, 4500); }
    if (live(tok)) { t.disabled = false; t.innerHTML = ICON.brush + ' Redraw expression sheet'; }
  };
  const count = () => { const n = c.desc.trim().length; $('#desc-count').textContent = n > 700 ? `${n} characters - only the first 700 are sent to the art AI, so put the look first.` : ''; };
  MAIN.oninput = e => { const k = e.target.dataset.k; if (!k) return; c[k] = e.target.value; if (k === 'desc') count(); };
  count();
  const commit = () => { const rec = { ...c, name: c.name.trim(), desc: c.desc.trim() }; const i = p.characters.findIndex(x => x.id === c.id); if (i < 0) p.characters.push(rec); else p.characters[i] = rec; save(p, true); };
  ACT.portrait = async t => {
    if (!charLook(c)) return toast('Write a description first');
    t.disabled = true; t.innerHTML = '<span class="spin"></span> Drawing…';
    try {
      const st = styleOf(p); const { w, h } = sizeFor(2 / 3);
      const blob = await genImage({ prompt: [st.p, 'full body character design, entire figure visible from head to toe including feet and shoes, standing pose, facing viewer, centered, zoomed out, simple plain background', charLook(c), 'no text'].join(', '),
        negative: negPrompt(p), w, h, seed: c.seed }, s => { if (live(tok)) t.innerHTML = `<span class="spin"></span> Waiting ${s}s…`; });
      const old = c.portrait; c.portrait = await setImage(blob);
      if (existing) commit();
      if (old) dropImage(old);
      if (live(tok)) { const x = await loadImg(c.portrait); $('#por').src = x.src; $('#por').hidden = false; $('#porph').hidden = true; }
      c.seed = rseed();
    } catch (e) { toast(e.message, 4500); }
    if (live(tok)) { t.disabled = false; t.innerHTML = ICON.brush + ' Redraw portrait'; }
  };
  ACT.savec = () => { if (!c.name.trim()) { toast('Give the character a name'); $('#ch-name').focus(); return; } commit(); back(); toast(`${c.name} saved`); };
  ACT.delc = async () => {
    if (!confirm(`Delete ${c.name || 'this character'}?`)) return;
    snap(p, 'delete character'); p.characters = p.characters.filter(x => x.id !== c.id);
    p.chapters.forEach(ch => ch.pages.forEach(pg => pg.panels.forEach(x => { x.chars = x.chars.filter(i => i !== c.id); })));
    await save(p, true); back();
  };
};

VIEWS.place = async ({ id, plid }, tok) => {
  const p = getProj(id); if (!p) return back(); p.places = p.places || [];
  const existing = plid && p.places.find(x => x.id === plid);
  const pl = existing ? { ...existing } : { id: 'pl_' + uid(), name: '', desc: '', img: null };
  frame(existing ? (pl.name || 'Place') : 'New place', `
    <img class="thumb" id="plimg" alt="" ${pl.img ? '' : 'hidden'}>
    <label class="f" for="pl-name">Name</label><input id="pl-name" type="text" data-k="name" value="${esc(pl.name)}" placeholder="Mira's apartment">
    <label class="f" for="pl-desc">What it looks like</label>
    <textarea id="pl-desc" data-k="desc" style="min-height:160px" placeholder="Cramped top-floor studio, rain-streaked window with neon signs outside, unmade bed, cables and old monitors everywhere, warm desk lamp">${esc(pl.desc)}</textarea>
    <button class="btn wide" data-act="pldraw" style="margin-top:10px">${ICON.brush} ${pl.img ? 'Redraw' : 'Draw'} this place</button>
    ${existing ? `<details class="adv"><summary>More</summary><button class="btn wide" data-act="pldel">${ICON.trash} Delete place</button></details>` : ''}`,
    `<button class="btn red" data-act="plsave">Save place</button>`);
  if (pl.img) loadImg(pl.img).then(x => { if (x && live(tok)) $('#plimg').src = x.src; });
  MAIN.oninput = e => { const k = e.target.dataset.k; if (k) pl[k] = e.target.value; };
  const commit = () => { const i = p.places.findIndex(x => x.id === pl.id); if (i < 0) p.places.push({ ...pl }); else p.places[i] = { ...pl }; save(p, true); };
  ACT.pldraw = async t => {
    if (!pl.desc.trim()) return toast('Describe the place first');
    t.disabled = true; t.innerHTML = '<span class="spin"></span> Drawing…';
    try {
      const { w, h } = sizeFor(16 / 9);
      const blob = await genImage({ prompt: [styleOf(p).p, 'establishing shot background, no people, empty scene', pl.name, pl.desc, 'no text'].filter(Boolean).join(', '), negative: negPrompt(p), w, h, seed: rseed() });
      pl.img = await setImage(blob); if (existing) commit();
      if (live(tok)) { const x = await loadImg(pl.img); $('#plimg').src = x.src; $('#plimg').hidden = false; }
    } catch (e) { toast(e.message, 4500); }
    if (live(tok)) { t.disabled = false; t.innerHTML = ICON.brush + ' Redraw this place'; }
  };
  ACT.plsave = () => { if (!pl.name.trim()) { toast('Give the place a name'); $('#pl-name').focus(); return; } snap(p, 'save place'); commit(); back(); toast(`${pl.name} saved`); };
  ACT.pldel = async () => {
    if (!confirm(`Delete ${pl.name || 'this place'}?`)) return; snap(p, 'delete place');
    p.places = p.places.filter(x => x.id !== pl.id); p.chapters.forEach(ch => ch.pages.forEach(pg => pg.panels.forEach(x => { if (x.place === pl.id) x.place = ''; })));
    await save(p, true); back();
  };
};

VIEWS.settings = async () => {
  frame('Settings', `
    <div id="st" class="card small">Checking connection…</div>
    <h2 style="margin-top:20px">Drawing engine</h2>
    ${SERVER ? `<div class="chips" style="margin-top:10px"><button type="button" class="chip" data-act="eng" data-v="pollinations" aria-pressed="${S.engine === 'pollinations'}">Pollinations (free, online)</button>
      <button type="button" class="chip" data-act="eng" data-v="sd" aria-pressed="${S.engine === 'sd'}">Stable Diffusion on laptop</button></div>
    <p class="small muted">Pollinations works right away but free use is limited to about one picture every 15 seconds. Stable Diffusion (Forge or AUTOMATIC1111) runs on your own laptop: no limits and no filters, and the model you load decides the art.</p>` : '<p class="small muted">Phone mode draws with Pollinations, a free online AI. Free use is limited to about one picture every 15 seconds; a free key from enter.pollinations.ai removes the wait.</p>'}
    <div class="card"><h3>Pollinations</h3>
      <label class="f" for="s-pm">Model</label><input id="s-pm" type="text" data-s="pollModel" value="${esc(S.pollModel)}" list="pmodels"><datalist id="pmodels"><option value="flux"><option value="zimage"><option value="turbo"><option value="kontext"></datalist>
      <label class="f" for="s-pk">Free API key <small>(from enter.pollinations.ai, starts with sk_ - needed for the story AI, removes the 15s wait)</small></label><input id="s-pk" type="password" data-s="pollKey" value="${esc(S.pollKey)}" autocomplete="off"></div>
    ${SERVER ? `<div class="card"><h3>Stable Diffusion (laptop)</h3>
      <label class="f" for="s-model">Checkpoint model</label><select id="s-model" data-s="sdModel"><option value="">(whatever is loaded)</option>${S.sdModel ? `<option selected value="${esc(S.sdModel)}">${esc(S.sdModel)}</option>` : ''}</select>
      <button class="btn" data-act="models" style="margin-top:8px">Load model list from laptop</button>
      <div class="counts" style="margin-top:6px;grid-template-columns:repeat(2,minmax(0,1fr))">
        <div><label class="f" for="s-steps">Steps</label><input id="s-steps" type="number" min="4" max="80" data-s="sdSteps" value="${S.sdSteps}"></div>
        <div><label class="f" for="s-cfg">CFG</label><input id="s-cfg" type="number" min="1" max="20" step="0.5" data-s="sdCfg" value="${S.sdCfg}"></div></div>
      <label class="f" for="s-samp">Sampler</label><input id="s-samp" type="text" data-s="sdSampler" value="${esc(S.sdSampler)}">
      <label class="f" for="s-sch">Scheduler <small>(blank on old AUTOMATIC1111)</small></label><input id="s-sch" type="text" data-s="sdScheduler" value="${esc(S.sdScheduler)}"></div>
    <div class="card"><h3>Character reference</h3>
      <p class="small muted" style="margin-top:0">Uses each character's drawing in every panel they're in, so their face, hair and look stay the same. Pose, action and clothing still follow the scene. Needs ControlNet with an IP-Adapter model on the laptop (a "plus face" or "FaceID" model keeps the face but lets outfits change).</p>
      <label class="row small" style="min-height:44px"><input type="checkbox" id="s-cref" ${S.charRef ? 'checked' : ''} style="width:22px;height:22px"> Use character drawings in panels</label>
      <label class="f" for="s-cnm">IP-Adapter model</label><select id="s-cnm" data-s="cnModel"><option value="">(choose - tap Find)</option>${S.cnModel ? `<option selected value="${esc(S.cnModel)}">${esc(S.cnModel)}</option>` : ''}</select>
      <label class="f" for="s-cnp">Preprocessor</label><select id="s-cnp" data-s="cnModule"><option selected value="${esc(S.cnModule)}">${esc(S.cnModule)}</option></select>
      <button class="btn" data-act="cnfind" style="margin-top:8px">Find IP-Adapter models on laptop</button>
      <label class="f" for="s-cnw">Strength <small>(higher = closer to the drawing, lower = more freedom to change pose/outfit)</small></label>
      <input id="s-cnw" type="number" min="0.1" max="1.5" step="0.05" data-s="cnWeight" value="${S.cnWeight}"></div>` : ''}
    <div class="card"><h3>Picture size</h3>
      <label class="f" for="s-base">Detail level</label><select id="s-base" data-s="base">${[[512, 'Fast (512 - SD 1.5 models)'], [768, 'Balanced (768)'], [1024, 'High (1024 - SDXL / Flux)']].map(([v, l]) => `<option value="${v}" ${+S.base === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="f" for="s-neg">Always avoid <small>(added to negative prompt)</small></label><input id="s-neg" type="text" data-s="negExtra" value="${esc(S.negExtra)}" placeholder="e.g. extra limbs, cropped head"></div>
    <h2 style="margin-top:20px">Adult content</h2>
    <div class="card"><label class="row" style="min-height:44px"><input type="checkbox" id="s-adult" ${S.adult ? 'checked' : ''} style="width:22px;height:22px"> Adult mode (18+)</label>
      <p class="small muted" style="margin-bottom:0">For adult manga. Every character is drawn and written as an adult (25+). Anything involving minors, teens or school settings is blocked, and the Chibi style is off. Online Pollinations still applies its own rules - for fully uncensored art, use Stable Diffusion on your laptop with a model that allows it.</p></div>
    <h2 style="margin-top:20px">Story AI</h2>
    <div class="chips" style="margin-top:10px">${[['pollinations', 'Pollinations (online)'], ...(SERVER ? [['ollama', 'Ollama on laptop']] : []), ['off', 'Off']].map(([v, l]) => `<button type="button" class="chip" data-act="txt" data-v="${v}" aria-pressed="${S.textEngine === v}">${l}</button>`).join('')}</div>
    ${SERVER ? `<div class="card"><label class="f" for="s-om" style="margin-top:0">Ollama model</label><input id="s-om" type="text" data-s="ollamaModel" value="${esc(S.ollamaModel)}" placeholder="llama3.1"></div>` : ''}
    <p class="small muted">Everything you make is stored on this phone, in this app. Use “Save backup” inside a manga now and then, and before clearing Chrome's data.</p>`);
  MAIN.oninput = e => { const k = e.target.dataset.s; if (!k) return; S[k] = e.target.type === 'number' || k === 'base' ? +e.target.value : e.target.value; saveSettings(); };
  MAIN.onchange = e => { const k = e.target.dataset.s; if (k) { S[k] = k === 'base' ? +e.target.value : e.target.value; saveSettings(); } };
  $('#s-adult').onchange = e => {
    if (e.target.checked && !confirm('Turn on Adult mode?\n\nOnly for adults (18+). All characters must be adults - anything involving minors is blocked.')) { e.target.checked = false; return; }
    S.adult = e.target.checked; saveSettings(); toast(S.adult ? 'Adult mode on' : 'Adult mode off');
  };
  ACT.eng = t => { S.engine = t.dataset.v; S.engineSet = true; saveSettings(); $$('[data-act=eng]').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === S.engine)); };
  ACT.txt = t => { S.textEngine = t.dataset.v; S.textSet = true; saveSettings(); $$('[data-act=txt]').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === S.textEngine)); };
  if ($('#s-cref')) $('#s-cref').onchange = e => { S.charRef = e.target.checked; saveSettings(); };
  ACT.cnfind = async () => {
    try {
      const [mr, pr] = await Promise.all([fetch('/sd/controlnet/model_list'), fetch('/sd/controlnet/module_list')]);
      if (!mr.ok) throw 0;
      const models = ((await mr.json()).model_list || []).filter(m => m && m !== 'None');
      const ip = models.filter(m => /ip.?adapter/i.test(m));
      const mods = pr.ok ? ((await pr.json()).module_list || []).filter(m => /ip.?adapter/i.test(m)) : [];
      $('#s-cnm').innerHTML = '<option value="">(off)</option>' + (ip.length ? ip : models).map(m => `<option value="${esc(m)}" ${m === S.cnModel ? 'selected' : ''}>${esc(m)}</option>`).join('');
      if (mods.length) $('#s-cnp').innerHTML = mods.map(m => `<option value="${esc(m)}" ${m === S.cnModule ? 'selected' : ''}>${esc(m)}</option>`).join('');
      if (!S.cnModel && ip[0]) { S.cnModel = ip[0]; $('#s-cnm').value = ip[0]; }
      if (mods.length && !mods.includes(S.cnModule)) { S.cnModule = mods.find(m => /insightface|face/i.test(m)) || mods[0]; $('#s-cnp').value = S.cnModule; }
      saveSettings();
      toast(ip.length ? `${plural(ip.length, 'IP-Adapter model')} found` : 'No IP-Adapter models found - add one to the ControlNet models folder');
    } catch (e) { toast('Could not reach ControlNet on the laptop. Is Forge running with --api?', 4500); }
  };
  ACT.models = async () => {
    try {
      const r = await fetch('/sd/sdapi/v1/sd-models'); if (!r.ok) throw 0; const list = await r.json();
      $('#s-model').innerHTML = '<option value="">(whatever is loaded)</option>' + list.map(m => `<option value="${esc(m.title)}" ${m.title === S.sdModel ? 'selected' : ''}>${esc(m.model_name || m.title)}</option>`).join('');
      toast(`${plural(list.length, 'model')} found`);
    } catch (e) { toast('Could not reach Stable Diffusion. Start it with --api on the laptop.', 4500); }
  };
  if (!SERVER) { $('#st').innerHTML = `<span class="dot ${navigator.onLine ? 'ok' : 'bad'}"></span>Phone mode - ${navigator.onLine ? 'online and ready to draw' : 'offline: you can write and read, but drawing needs internet'}`; return; }
  try {
    const j = await (await fetch('/status')).json();
    $('#st').innerHTML = `<div><span class="dot ok"></span>Laptop server connected</div><div><span class="dot ${j.sd ? 'ok' : 'bad'}"></span>Stable Diffusion ${j.sd ? 'running' : 'not found (optional)'}</div><div><span class="dot ${j.ollama ? 'ok' : 'bad'}"></span>Ollama ${j.ollama ? 'running' : 'not found (optional)'}</div>`;
  } catch (e) { $('#st').innerHTML = '<span class="dot bad"></span>Can\'t reach the laptop server. Make sure it is running and your phone is on the same Wi-Fi.'; }
};

/* ============ reader ============ */
async function openReader(p, ci) {
  const c = p.chapters[ci]; if (!c) return;
  const ov = document.createElement('div'); ov.className = 'reader';
  ov.innerHTML = `<div class="rb"><button class="ib" data-r="close" aria-label="Close reader">${ICON.x}</button><span id="rt"></span><span style="flex:0 0 44px"></span></div>
    <div class="rs" ${p.rtl ? 'dir="rtl"' : ''}>${c.pages.map((_, i) => `<div class="rp" dir="ltr" data-i="${i}"><canvas width="10" height="14"></canvas></div>`).join('')}</div>
    <div class="rb"><button class="ib" data-r="${p.rtl ? 'next' : 'prev'}" aria-label="${p.rtl ? 'Next' : 'Previous'} page">${ICON.left}</button><span id="rn"></span><button class="ib" data-r="${p.rtl ? 'prev' : 'next'}" aria-label="${p.rtl ? 'Previous' : 'Next'} page">${ICON.right}</button></div>`;
  document.body.appendChild(ov); document.body.style.overflow = 'hidden';
  const rs = ov.querySelector('.rs'); const pages = [...ov.querySelectorAll('.rp')]; let cur = 0;
  ov.querySelector('#rt').textContent = `Ch. ${ci + 1}: ${c.title}`;
  const done = new Set();
  const paint = i => { if (i < 0 || i >= pages.length || done.has(i)) return; done.add(i); renderPage(pages[i].querySelector('canvas'), p, c.pages[i], 1, false); };
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { const i = +e.target.dataset.i; cur = i; paint(i); paint(i + 1);
    ov.querySelector('#rn').textContent = `${i + 1} / ${pages.length}`; } }), { root: rs, threshold: 0.55 });
  pages.forEach(pg => io.observe(pg));
  const go = i => { i = clamp(i, 0, pages.length - 1); pages[i].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); };
  const close = () => { io.disconnect(); ov.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', key); };
  const key = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(cur + (p.rtl ? 1 : -1)); if (e.key === 'ArrowRight') go(cur + (p.rtl ? -1 : 1)); };
  document.addEventListener('keydown', key);
  ov.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (!b) return; const r = b.dataset.r; if (r === 'close') close(); if (r === 'next') go(cur + 1); if (r === 'prev') go(cur - 1); });
  paint(0);
}

/* ============ export: PDF and CBZ (comic archive) ============ */
const enc = new TextEncoder();
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) { // [{ name, data: Uint8Array }] stored (no compression) - fine for images
  const parts = [], central = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + f.data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.comicbook+zip' });
}
function makePdf(pages, title) { // [{ jpg: Uint8Array, w, h }] one image per page
  const chunks = [], offs = []; let len = 0;
  const add = x => { const u = typeof x === 'string' ? enc.encode(x) : x; chunks.push(u); len += u.length; };
  const obj = (n, body) => { offs[n] = len; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
  add('%PDF-1.4\n%\xff\xff\n');
  const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add(`<< /Type /Pages /Count ${n} /Kids [${kids}] >>`));
  pages.forEach((pg, i) => {
    const P = 3 + i * 3, W = (pg.w * 0.75).toFixed(2), H = (pg.h * 0.75).toFixed(2), cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(P, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${P + 2} 0 R >> >> /Contents ${P + 1} 0 R >>`));
    obj(P + 1, () => add(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(P + 2, () => { add(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpg.length} >>\nstream\n`); add(pg.jpg); add('\nendstream'); });
  });
  const total = 3 + n * 3, info = total; obj(info, () => add(`<< /Title (${String(title).replace(/[()\\]/g, '')}) /Producer (Panel Forge) >>`));
  const x = len; add(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= total; i++) add(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  add(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}
async function exportManga(p, kind, btn, status) {
  const all = []; p.chapters.forEach((c, ci) => c.pages.forEach((pg, pi) => all.push([ci, pi, pg])));
  if (!all.length) return toast('Nothing to export yet');
  btn.disabled = true; const cv = document.createElement('canvas'); const out = [];
  try {
    for (let k = 0; k < all.length; k++) {
      const [ci, pi, pg] = all[k]; status(`Preparing page ${k + 1} of ${all.length}…`);
      await renderPage(cv, p, pg, 1.5, false);
      const b = await new Promise(r => cv.toBlob(r, kind === 'pdf' ? 'image/jpeg' : 'image/png', 0.9));
      out.push({ name: `ch${String(ci + 1).padStart(2, '0')}-p${String(pi + 1).padStart(3, '0')}.${kind === 'pdf' ? 'jpg' : 'png'}`, data: new Uint8Array(await b.arrayBuffer()), w: cv.width, h: cv.height });
      await sleep(0);
    }
    const blob = kind === 'pdf' ? makePdf(out.map(o => ({ jpg: o.data, w: o.w, h: o.h })), p.title || 'Manga') : makeZip(out);
    download(blob, `${fname(p.title)}.${kind}`); status(''); toast(kind === 'pdf' ? 'PDF saved to Downloads' : 'Comic file saved to Downloads');
  } catch (e) { status(''); toast('Export failed: ' + e.message, 4500); }
  btn.disabled = false;
}

/* ============ share: one self-contained reader file per chapter ============ */
async function shareChapter(p, ci, btn, status) {
  const c = p.chapters[ci]; btn.disabled = true; const cv = document.createElement('canvas'); const pages = [];
  try {
    for (let i = 0; i < c.pages.length; i++) {
      status(`Preparing page ${i + 1} of ${c.pages.length}…`);
      await renderPage(cv, p, c.pages[i], 1.2, false); pages.push(cv.toDataURL('image/jpeg', 0.85)); await sleep(0);
    }
    const title = `${p.title || 'Manga'} - Ch. ${ci + 1}: ${c.title}`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>html,body{margin:0;background:#0d0d0d;color:#eee;font:600 15px system-ui,sans-serif;height:100%}
.s{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;height:calc(100% - 44px)${p.rtl ? ';direction:rtl' : ''}}.s::-webkit-scrollbar{display:none}
.p{flex:0 0 100%;scroll-snap-align:center;display:grid;place-items:center;padding:6px;box-sizing:border-box}
img{max-width:100%;max-height:100%;background:#fff}.b{height:44px;display:flex;align-items:center;justify-content:center}</style></head>
<body><div class="s" id="s">${pages.map((u, i) => `<div class="p"><img src="${u}" alt="Page ${i + 1}"></div>`).join('')}</div>
<div class="b" id="b">${esc(title)} · swipe to read</div>
<script>const s=document.getElementById('s'),b=document.getElementById('b');s.addEventListener('scroll',()=>{const i=Math.round(Math.abs(s.scrollLeft)/s.clientWidth);b.textContent=(i+1)+' / ${pages.length}'});<\/script></body></html>`;
    const file = new File([html], `${fname(p.title)}-ch${ci + 1}.html`, { type: 'text/html' });
    status('');
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); } catch (e) { if (e.name !== 'AbortError') download(file, file.name); }
    } else { download(file, file.name); toast('Reader file saved to Downloads - send it to anyone, it opens in any browser', 5000); }
  } catch (e) { status(''); toast('Share failed: ' + e.message, 4500); }
  btn.disabled = false;
}

/* ============ backup / restore ============ */
const blobToData = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
async function makeBackup(p) {
  toast('Packing backup…');
  const images = {};
  for (const idv of imagesIn(p)) { const b = await DB.getImage(idv); if (b) images[idv] = await blobToData(b); }
  p.backupAt = Date.now(); await save(p, true); p.updated = p.backupAt;
  download(new Blob([JSON.stringify({ app: 'panel-forge', v: 1, project: p, images })], { type: 'application/json' }), `${fname(p.title)}-backup.json`);
  toast('Backup saved to Downloads');
}
async function restoreBackup(file) {
  if (!file) return;
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'panel-forge' || !j.project) throw new Error('Not a Panel Forge backup');
    const p = j.project; if (PROJ.has(p.id)) { p.id = 'p_' + uid(); p.title += ' (restored)'; }
    for (const [idv, data] of Object.entries(j.images || {})) await DB.putImage(idv, await (await fetch(data)).blob());
    PROJ.set(p.id, p); await save(p, true); toast(`Restored "${p.title}"`); show();
  } catch (e) { toast('Restore failed: ' + e.message, 4500); }
}

/* Laptop mode: switch to the laptop's own AI as soon as it is running (unless the user picked something else). */
async function autoLaptopAI() {
  try {
    const j = await (await fetch('/status', { cache: 'no-store' })).json();
    let changed = false;
    if (j.sd && !S.engineSet && S.engine !== 'sd') { S.engine = 'sd'; changed = true; }
    if (j.ollama) {
      const tags = await (await fetch('/ollama/api/tags')).json().catch(() => ({}));
      const names = (tags.models || []).map(m => m.name);
      if (names.length && !names.some(n => n === S.ollamaModel || n === S.ollamaModel + ':latest')) { S.ollamaModel = names[0].replace(/:latest$/, ''); changed = true; }
      if (names.length && !S.textSet && S.textEngine !== 'ollama') { S.textEngine = 'ollama'; changed = true; }
    }
    if (changed) { saveSettings(); toast('Using the AI on this laptop' + (S.engine === 'sd' ? ' for art' : '') + (S.textEngine === 'ollama' ? (S.engine === 'sd' ? ' and story' : ' for the story') : '')); }
    if (!j.sd && !S.engineSet) setTimeout(autoLaptopAI, 30000); // Stable Diffusion takes a while to start
  } catch (e) {}
}

/* ============ start ============ */
(async () => {
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('status', { signal: ctl.signal, cache: 'no-store' }); clearTimeout(tm);
    SERVER = r.ok && (await r.json()).server === true;
  } catch (e) { SERVER = false; }
  if (!SERVER) { if (S.engine === 'sd') S.engine = 'pollinations'; if (S.textEngine === 'ollama') S.textEngine = 'pollinations'; }
  else autoLaptopAI();
  if ('serviceWorker' in navigator && window.isSecureContext && !SERVER) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  try { (await DB.allProjects()).forEach(p => PROJ.set(p.id, p)); } catch (e) {}
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  setTimeout(gcImages, 4000); // ask the phone not to clear our data
  stack.push({ name: 'home', params: {} }); history.replaceState({ d: 1 }, '');
  show();
})();
}
