// Draw War: one shared drawing with a normal pen. Press and draw; the four seconds start on the first touch.
import { t, LOC } from './i18n.js';
import { $, html, put, S, api, needMe, share, oops, toast, strip } from './core.js';
const T = 1000, LIM = 1e8 - 200, SIZES = [6, 14, 30, 60], ZOOM = [1, 5, 25], LOW = .012;
export const PAL = ['#ffffff', '#10181c', '#5b666b', '#b9c3c7', '#c5202e', '#ff6b3d', '#ffb347', '#ffd93b', '#2f9e58', '#8fe388', '#1f5fd0', '#59d8ff', '#7a4fd0', '#ff8fc0', '#8a5a34', '#f3c9a5'];
const pts100 = n => new Intl.NumberFormat(LOC(), n >= 1e7 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(Math.max(1, Math.round(n / 100)));
const HAND = 'M8 12V6.500a1.500 1.500 0 0 1 3 0V11V4.500a1.500 1.500 0 0 1 3 0V11V6a1.500 1.500 0 0 1 3 0v8c0 4-2 6.500-5.500 6.500-3 0-4.500-1.500-6-4L3.800 13.500c-.8-1.500 1-2.800 2.200-1.500z', RUB = 'M4 15l9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-7 7H8zM9 10l7 7M8 20h12';

// Ready-made shapes. Each returns its lines inside the box from (a, b) to (c, d) as lists of x, y.
const curve = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n * Math.PI * 2)).flat();
const SHAPES = {
  line: (a, b, c, d) => [[a, b, c, d]],
  round: (a, b, c, d) => [curve(48, q => [(a + c) / 2 + Math.cos(q) * (c - a) / 2, (b + d) / 2 + Math.sin(q) * (d - b) / 2])],
  box: (a, b, c, d) => [[a, b, c, b, c, d, a, d, a, b]],
  tri: (a, b, c, d) => [[(a + c) / 2, b, c, d, a, d, (a + c) / 2, b]],
  star: (a, b, c, d) => [curve(10, q => { const r = Math.round(q / Math.PI * 5) % 2 ? .4 : 1; return [(a + c) / 2 + Math.sin(q) * r * (c - a) / 2, (b + d) / 2 - Math.cos(q) * r * (d - b) / 2]; })],
  heart: (a, b, c, d) => [curve(48, q => [(a + c) / 2 + 16 * Math.sin(q) ** 3 / 32 * (c - a), b + (12 - 13 * Math.cos(q) + 5 * Math.cos(2 * q) + 2 * Math.cos(3 * q) + Math.cos(4 * q)) / 29 * (d - b)])],
  tree: (a, b, c, d) => { const x = u => a + (c - a) * u, y = u => b + (d - b) * u; return [[.5, 0, .75, .3, .62, .3, .88, .58, .7, .58, 1, .86, 0, .86, .3, .58, .12, .58, .38, .3, .25, .3, .5, 0], [.42, .86, .42, 1, .58, 1, .58, .86]].map(l => l.map((v, i) => (i % 2 ? y(v) : x(v)))); },
  flake: (a, b, c, d) => { const X = (a + c) / 2, Y = (b + d) / 2, at = (q, r) => [X + Math.sin(q) * r * (c - a) / 2, Y - Math.cos(q) * r * (d - b) / 2], l = []; for (let i = 0; i < 6; i++) { const q = i * Math.PI / 3; if (i < 3) l.push([...at(q, 1), ...at(q + Math.PI, 1)]); l.push([...at(q - .28, .92), ...at(q, .6), ...at(q + .28, .92)]); } return l; },
};
const ICON = k => 'M' + SHAPES[k](4, 4, 20, 20).map(l => l.reduce((o, v, i) => o + (i % 2 ? ',' : i ? 'L' : '') + v.toFixed(1), '')).join('M');
const SHP = 'M4 4h8v8H4zM20 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 3l4 7h-8z', LAST = 'M12 21s-7-6.500-7-12a7 7 0 0 1 14 0c0 5.500-7 12-7 12zM12 6.500a2.500 2.500 0 1 0 .1 0';

export async function drawView() {
  let d = await api('draw'), col = 4, w = 14, hand = false, shape = null, dead = false, busy = false, wait = [], end = 0, next = 0, asking = false; const counts = new Map();
  const clock = () => performance.now(), sync = m => { next = clock() + m.wait; if (m.left <= 0) end = 0; };
  // The paper has no edges: only the tiles on screen are loaded, from one of three levels of detail.
  const tiles = new Map(), kmod = (l, x, y) => l + '/' + x + '/' + y;
  let hist = [];
  const stroke = (g, c, s, p) => { g.lineCap = g.lineJoin = 'round'; g.strokeStyle = PAL[c]; g.lineWidth = s; g.beginPath(); g.moveTo(p[0], p[1]); if (p.length === 2) g.lineTo(p[0] + .01, p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const onTile = (x, [c, s, p]) => {
    const z = ZOOM[x.l], S = T * z, X = x.x * S, Y = x.y * S, r = Math.max(s, z); let a = 1e12, b = 1e12, e = -1e12, f = -1e12; for (let k = 0; k < p.length; k += 2) { a = Math.min(a, p[k]); e = Math.max(e, p[k]); b = Math.min(b, p[k + 1]); f = Math.max(f, p[k + 1]); } if (e + r < X || a - r > X + S || f + r < Y || b - r > Y + S) return;
    if (!x.g) { if (!c) return; sheet(x); } x.g.setTransform(1 / z, 0, 0, 1 / z, 0, 0); stroke(x.g, c, r, p.map((v, i) => v - (i % 2 ? Y : X)));
  };
  const sheet = x => { x.cv = document.createElement('canvas'); x.cv.width = x.cv.height = T; x.g = x.cv.getContext('2d'); x.g.fillStyle = PAL[0]; x.g.fillRect(0, 0, T, T); };
  const ink = q => { for (const x of tiles.values()) if (x.ok) onTile(x, q); };
  const note = (v, s) => { const T0 = clock(); hist = hist.filter(h => T0 - h.t < 30000 && h.v !== v); hist.push({ v, s, t: T0 }); };
  async function sharp(k, l, X, Y) {
    const x = { ok: false, used: 0, l, x: X, y: Y }; tiles.set(k, x);
    try { const r = await fetch('/api/draw/tile/' + k); if (!r.ok) throw 0; const b = await r.blob(), im = b.size ? await createImageBitmap(b) : null; if (dead || tiles.get(k) !== x) return; if (im) { sheet(x); x.g.drawImage(im, 0, 0); im.close(); } const v = +r.headers.get('x-v'); x.ok = true; for (const h of hist) if (h.v > v) h.s.forEach(q => onTile(x, q)); paint(); } catch { setTimeout(() => { if (tiles.get(k) === x) tiles.delete(k); paint(); }, 2000); }
  }
  let paint = () => {}; const rank = () => put($('[data-rank]'), strip(counts, t('drFirst'), pts100));
  const live = e => { if (e.v <= d.v) return; if (e.type === 'reload' || e.v !== d.v + 1) return load(); d.v = e.v; note(e.v, e.s); e.s.forEach(ink); const z = e.s.findLast(q => q[0]); if (z) d.at = z[2]; for (const cc in e.n) counts.set(cc, e.n[cc]); rank(); paint(); };
  // The picture, then the strokes made since it was taken, then whatever arrived meanwhile.
  async function load(first) {
    if (busy) return; busy = true; wait = [];
    try { const s = first ?? await api('draw'); if (dead) return; tiles.clear(); hist = []; for (const [v, q] of s.log) note(v, q); d = s; counts.clear(); for (const r of s.top) counts.set(r.cc, r.n); if (s.me) { sync(s.me); if (s.me.left > 0 && !end) end = clock() + s.me.left; } rank(); paint(); } catch (e) { if (!dead) console.warn('canvas:', e); } finally { busy = false; }
    const q = wait; wait = []; q.forEach(e => (busy ? wait.push(e) : live(e)));
  }
  const press = (sel, b) => document.querySelectorAll(sel).forEach(x => x.setAttribute('aria-pressed', x === b)), tool = () => { hand = false; $('[data-act=hand]').setAttribute('aria-pressed', false); };
  const pickShape = b => { shape = b.dataset.k; press('[data-act=shape]', b); tool(); if (!col) $('[data-act=col][data-c="4"]').click(); $('[data-act=shapes]').setAttribute('aria-pressed', true); paint(); };
  const unshape = () => { shape = null; $('.shapes').hidden = true; const b = $('[data-act=shapes]'); b.setAttribute('aria-pressed', false); b.setAttribute('aria-expanded', false); };
  return {
    ch: ['draw'], resync: () => load(), on: e => { if (e.ch === 'draw') busy ? wait.push(e) : live(e); },
    html: html`<div class="skybox drbox"><canvas aria-label="${t('g_draw')}"></canvas><ol class="crank" data-rank></ol><div class="skyhead"><h1>${t('g_draw')}</h1><p>${t(matchMedia('(pointer:coarse)').matches ? 'drHintT' : 'drHint')}</p></div>
      <canvas class="drmap" width="330" height="210" aria-label="${t('drMap')}" title="${t('drMap')}"></canvas><div class="drzoom"><button class="alt" data-act="zin" aria-label="${t('drIn')}">+</button><button class="alt" data-act="zout" aria-label="${t('drOut')}">−</button><button class="alt" data-act="last" aria-label="${t('drLast')}" title="${t('drLast')}"><svg viewBox="0 0 24 24"><path d="${LAST}"/></svg></button><button class="alt" data-act="shr" aria-label="${t('invite')}">↗</button></div>
      <div class="drbar"><div class="pal" role="group" aria-label="${t('drCol')}">${PAL.slice(1).map((c, i) => html`<button data-act="col" data-c="${i + 1}" style="background:${c}" aria-pressed="${i + 1 === col}" aria-label="${t('drCol')} ${i + 1}"></button>`)}</div>
      <div class="pens shapes" role="group" aria-label="${t('drShape')}" hidden>${Object.keys(SHAPES).map((k, i) => html`<button data-act="shape" data-k="${k}" aria-pressed="false" aria-label="${t('drShape')} ${i + 1}"><svg viewBox="0 0 24 24"><path d="${ICON(k)}"/></svg></button>`)}</div>
      <div class="pens" role="group" aria-label="${t('drSize')}">${SIZES.map(s => html`<button data-act="size" data-w="${s}" aria-pressed="${s === w}" aria-label="${t('drSize')} ${s}"><i style="width:${4 + s * .36}px;height:${4 + s * .36}px"></i></button>`)}<button data-act="shapes" aria-expanded="false" aria-pressed="false" aria-label="${t('drShape')}" title="${t('drShape')}"><svg viewBox="0 0 24 24"><path d="${SHP}"/></svg></button><button data-act="col" data-c="0" aria-pressed="false" aria-label="${t('drRub')}" title="${t('drRub')}"><svg viewBox="0 0 24 24"><path d="${RUB}"/></svg></button><button data-act="hand" aria-pressed="false" aria-label="${t('drHand')}" title="${t('drHand')}"><svg viewBox="0 0 24 24"><path d="${HAND}"/></svg></button></div>
      <div class="drgo" role="status"><i></i><span></span></div></div></div>`,
    act: {
      col: b => { col = +b.dataset.c; press('[data-act=col]', b); tool(); if (!col) unshape(); }, size: b => { w = +b.dataset.w; press('[data-act=size]', b); tool(); paint(); }, hand: b => { hand = !hand; b.setAttribute('aria-pressed', hand); paint(); },
      shr: () => { const [x, y] = paint.mid?.() ?? d.at; share(t('sDraw'), `/draw?at=${x},${y}`); }, last: () => paint.go?.(...d.at),
      shapes: b => { const r = $('.shapes'); r.hidden = !r.hidden; b.setAttribute('aria-expanded', !r.hidden); if (r.hidden) unshape(); else pickShape($(`[data-act=shape][data-k=${shape ?? 'star'}]`)); }, shape: b => pickShape(b), zin: () => paint.zoom?.(1.6), zout: () => paint.zoom?.(1 / 1.6),
    },
    mount: root => {
      const cv = $('canvas', root), g = cv.getContext('2d'), go = $('.drgo', root); let W, H, dpr, s = 0, ox = 0, oy = 0, raf = 0, mapped = 0, used = 0, count = 0, line = null, shp = null, start = null, hover = null, q = null, chain = Promise.resolve(); const pts = new Map(), map = $('.drmap', root), mg = map.getContext('2d');
      const clamp = () => { s = Math.max(LOW, Math.min(5, s)); const m = LIM * s; ox = Math.max(W / 2 - m, Math.min(W / 2 + m, ox)); oy = Math.max(H / 2 - m, Math.min(H / 2 + m, oy)); };
      const cover = (l, draw) => { const S = T * ZOOM[l], R = v => Math.round(v * dpr) / dpr; for (let y = Math.floor(-oy / s / S), y1 = Math.floor((H - oy) / s / S); y <= y1; y++) for (let x = Math.floor(-ox / s / S), x1 = Math.floor((W - ox) / s / S); x <= x1; x++) { const k = kmod(l, x, y), q = tiles.get(k); if (!q) sharp(k, l, x, y); else { q.used = clock(); if (q.ok && draw) { const X = R(ox + x * S * s), Y = R(oy + y * S * s), a = R(ox + (x + 1) * S * s) - X, b = R(oy + (y + 1) * S * s) - Y; if (q.cv) g.drawImage(q.cv, X, Y, a, b); else { g.fillStyle = PAL[0]; g.fillRect(X, Y, a, b); } } } } };
      const show = () => { raf = 0; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = PAL[0]; g.fillRect(0, 0, W, H); g.imageSmoothingQuality = 'high';
        // The far view first, the sharp one over it: there is always something to see while tiles load.
        const z = s * dpr, l = z > .3 ? 0 : z > .055 ? 1 : 2; cover(2, true); if (l < 2) cover(l, true);
        const st = s > .5 ? 100 : s > .1 ? 500 : 2500; g.fillStyle = '#10181c'; g.globalAlpha = .13; for (let x = Math.ceil(-ox / s / st); x * st * s + ox < W; x++) for (let y = Math.ceil(-oy / s / st); y * st * s + oy < H; y++) g.fillRect(x * st * s + ox - 1, y * st * s + oy - 1, 2, 2); g.globalAlpha = 1;
        if (tiles.size > 40) for (const [k] of [...tiles].filter(q => q[1].ok).sort((a, b) => a[1].used - b[1].used).slice(0, tiles.size - 40)) tiles.delete(k);
        if (shp) { g.lineCap = g.lineJoin = 'round'; g.strokeStyle = PAL[col]; g.lineWidth = Math.max(1, w * s); for (const l of SHAPES[shape](...shp)) { g.beginPath(); for (let i = 0; i < l.length; i += 2) g[i ? 'lineTo' : 'moveTo'](l[i] * s + ox, l[i + 1] * s + oy); g.stroke(); } }
        if (clock() - mapped > 250) mini(); else later ||= setTimeout(() => { later = 0; if (!dead) mini(); }, 260); if (hover && ready() && !hand && !shp) { g.beginPath(); g.arc(...hover, Math.max(2, w * s / 2), 0, 7); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); g.lineWidth = 1.2; g.strokeStyle = '#10181c'; g.stroke(); } };
      // The small map shows the neighbourhood of what you see.
      const mscale = () => Math.min(.03, map.width * .5 * s / W), mpos = () => [(W / 2 - ox) / s, (H / 2 - oy) / s];
      let later = 0; const mini = () => { mapped = clock(); const k = mscale(), [cx, cy] = mpos(), S = T * 25; mg.fillStyle = PAL[0]; mg.fillRect(0, 0, map.width, map.height); mg.imageSmoothingQuality = 'high'; for (const q of tiles.values()) if (q.l === 2 && q.cv) mg.drawImage(q.cv, (q.x * S - cx) * k + map.width / 2, (q.y * S - cy) * k + map.height / 2, S * k, S * k); mg.strokeStyle = '#ff6b3d'; mg.lineWidth = 4; const a = W / s * k, b = H / s * k; mg.strokeRect((map.width - a) / 2, (map.height - b) / 2, a, b); };
      const go2 = (x, y) => { ox = W / 2 - x * s; oy = H * .42 - y * s; clamp(); mapped = 0; paint(); }; paint.go = (x, y) => { s = Math.max(s, W < 760 ? .36 : .42); go2(x, y); }; paint.mid = () => mpos().map(Math.round);
      let grab = null; map.onpointerdown = e => { map.setPointerCapture(e.pointerId); const b = map.getBoundingClientRect(), [x, y] = mpos(), k = mscale() * b.width / map.width; grab = [x + (e.clientX - b.left - b.width / 2) / k, y + (e.clientY - b.top - b.height / 2) / k]; go2(...grab); };
      { const { go, mid } = paint; paint = () => { raf ||= requestAnimationFrame(show); }; Object.assign(paint, { go, mid }); }
      const zoomAt = (x, y, k) => { const o = s; s = Math.max(LOW, Math.min(5, s * k)); ox = x - (x - ox) * s / o; oy = y - (y - oy) * s / o; clamp(); paint(); }; paint.zoom = k => zoomAt(W / 2, H / 2, k);
      const size = () => { const first = !W; W = cv.clientWidth; H = cv.clientHeight; dpr = Math.min(2, devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; if (first) { s = W < 760 ? .36 : .42; const at = /^(-?\d{1,9}),(-?\d{1,9})$/.exec(new URLSearchParams(location.search).get('at') ?? '')?.slice(1).map(Number) ?? d.at; ox = W / 2 - at[0] * s; oy = H * .42 - at[1] * s; } clamp(); paint(); };
      const ro = new ResizeObserver(size); ro.observe(cv); size(); rank(); if (d.me) sync(d.me); load(d);
      const ready = () => end > clock() || next <= clock();
      const flush = () => { if (!q || q.sent === q[2].length) return; const p = q[2].slice(Math.max(0, q.sent - 2)), [c, z] = q; q.sent = q[2].length; for (let i = 0; i < p.length; i += 798) { const part = p.slice(Math.max(0, i - 2), i + 798); chain = chain.then(() => api('draw', { c, w: z, p: part })).then(sync).catch(async e => { if (dead) return; end = 0; line = null; if (e.code === 'wait') toast(t('e_wait')); else oops(e); await load(); }); } };
      const point = (x, y) => { x = Math.max(-LIM, Math.min(LIM, Math.round(x))); y = Math.max(-LIM, Math.min(LIM, Math.round(y))); const p = q[2], n = p.length; if (n && p[n - 2] === x && p[n - 1] === y) return; if (n) used += Math.hypot(x - p[n - 2], y - p[n - 1]) * q[1]; if (used > d.ink || ++count > 4800) { end = 0; line = null; pts.clear(); return; } p.push(x, y); ink([q[0], q[1], n ? [p[n - 2], p[n - 1], x, y] : [x, y]]); };
      // Curves run through the midpoints of the pointer samples, so quick strokes stay round.
      const move = (x, y) => { const [a, b, mx, my] = line, nx = (a + x) / 2, ny = (b + y) / 2, k = Math.max(1, Math.min(8, Math.ceil(Math.hypot(nx - mx, ny - my) / 12))); for (let i = 1; i <= k && line; i++) { const u = i / k, v = 1 - u; point(v * v * mx + 2 * u * v * a + u * u * nx, v * v * my + 2 * u * v * b + u * u * ny); } if (line) line = [x, y, nx, ny]; paint(); };
      const pos = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }, at = p => [(p[0] - ox) / s, (p[1] - oy) / s];
      const begin = p => { const [x, y] = at(p); if (!S.me) { if (!asking) { asking = true; needMe().then(m => m && load()).finally(() => { asking = false; }); } pts.clear(); return false; } if (end <= clock()) { if (next > clock()) return false; end = clock() + d.turn; next = clock() + d.wait; used = count = 0; } flush(); if (shape) { shp = [x, y, x, y]; paint(); return true; } q = [col, w, []]; q.sent = 0; line = [x, y, x, y]; point(x, y); paint(); return true; };
      const stamp = () => { let [a, b, c, e] = shp; shp = null; if (Math.hypot(c - a, e - b) < 8 / s) { const r = 60 / s; [a, b, c, e] = [a - r, b - r, a + r, b + r]; } for (const l of SHAPES[shape](a, b, c, e)) { if (used > d.ink) break; q = [col, w, []]; q.sent = 0; for (let i = 0; i < l.length && used <= d.ink; i += 2) point(l[i], l[i + 1]); flush(); } paint(); };
      const finish = () => { if (shp) return stamp(); if (line) { point(line[0], line[1]); line = null; } flush(); };
      cv.oncontextmenu = e => e.preventDefault();
      cv.onpointerdown = e => { const p = pos(e); try { cv.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, p); if (pts.size > 1) { start = null; shp = null; finish(); return; } if (hand || e.button || !ready()) return; if (e.pointerType === 'touch') start = p; else begin(p); };
      cv.onpointermove = e => { const p = pos(e), o = pts.get(e.pointerId); if (e.pointerType !== 'touch') { hover = p; paint(); } if (!o) return;
        if (pts.size === 2) { const z = [...pts].find(([k]) => k !== e.pointerId)[1], l0 = Math.hypot(o[0] - z[0], o[1] - z[1]), l1 = Math.hypot(p[0] - z[0], p[1] - z[1]); ox += (p[0] - o[0]) / 2; oy += (p[1] - o[1]) / 2; zoomAt((p[0] + z[0]) / 2, (p[1] + z[1]) / 2, l0 > 10 ? l1 / l0 : 1); }
        else if (start) { if (Math.hypot(p[0] - start[0], p[1] - start[1]) > 4) { const f = start; start = null; if (begin(f)) { if (shp) { shp.splice(2, 2, ...at(p)); paint(); } else move(...at(p)); } } return pts.has(e.pointerId) && pts.set(e.pointerId, p); }
        else if (shp) { let [x, y] = at(p); if (e.shiftKey && shape !== 'line') { const l = Math.max(Math.abs(x - shp[0]), Math.abs(y - shp[1])); x = shp[0] + Math.sign(x - shp[0]) * l; y = shp[1] + Math.sign(y - shp[1]) * l; } shp[2] = x; shp[3] = y; paint(); }
        else if (line) { if (clock() >= end) return; { const all = e.getCoalescedEvents?.() ?? []; for (const c of all.length ? all : [e]) { if (!line) break; move(...at(pos(c))); } } }
        else if (hand || e.buttons & 6 || next > clock() && end <= clock()) { ox += p[0] - o[0]; oy += p[1] - o[1]; clamp(); paint(); } pts.set(e.pointerId, p); };
      const up = e => { const had = pts.delete(e.pointerId); if (had && start && e.type === 'pointerup') { const p = start; start = null; begin(p); } start = null; finish(); }; cv.onpointerup = cv.onpointercancel = up; cv.onpointerleave = () => { hover = null; paint(); };
      const wheel = e => { e.preventDefault(); zoomAt(...pos(e), Math.exp(-e.deltaY * .0022)); }; cv.addEventListener('wheel', wheel, { passive: false });
      const tick = setInterval(() => {
        flush(); const T = clock(); if (end && T >= end) { end = 0; finish(); pts.clear(); paint(); }
        const on = end > T, hold = !on && next > T; go.dataset.s = on ? 'on' : hold ? 'wait' : ''; cv.style.cursor = hand || hold ? 'grab' : 'crosshair';
        const x = on ? t('drLeft', { n: ((end - T) / 1000).toFixed(1) }) : hold ? t('drWait', { n: Math.ceil((next - T) / 1000) }) : t('drGo'); if (go.lastElementChild.textContent !== x) go.lastElementChild.textContent = x;
        go.firstElementChild.style.transform = `scaleX(${on ? (end - T) / d.turn : hold ? 1 - (next - T) / d.wait : 0})`;
      }, 100);
      return () => { finish(); dead = true; clearInterval(tick); ro.disconnect(); cancelAnimationFrame(raf); };
    },
  };
}
