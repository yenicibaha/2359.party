// Draw War: one endless drawing for the whole site. A player draws freely for a few seconds, then waits for the next minute.
// The server keeps the picture itself (colour and artist per pixel) in square tiles that exist only where somebody drew,
// plus two smaller copies for looking from far away. Tiles in use stay in memory, all others rest in the database as
// ready-made pictures, so showing them costs nothing.
import { deflate, crc32, gzip, gzipSync, deflateSync, gunzipSync } from 'node:zlib';
export const T = 1000, Z = 5, LEVELS = 3, FAR = 1e5, LIM = FAR * T, SIZES = [6, 14, 30, 60], TURN = 4000, WAIT = 60000, INK = 220000, MAX = 400, POINTS = 5000, GRACE = 1500;
const N = T * T, MID = Z >> 1, KEEP = 40, CROWD = 200, MOST = 400000, OFF = 2 ** 17, mod = (a, n) => ((a % n) + n) % n;
export const PALETTE = ['ffffff', '10181c', '5b666b', 'b9c3c7', 'c5202e', 'ff6b3d', 'ffb347', 'ffd93b', '2f9e58', '8fe388', '1f5fd0', '59d8ff', '7a4fd0', 'ff8fc0', '8a5a34', 'f3c9a5']; // 0 is blank paper
const discs = Object.fromEntries(SIZES.map(s => { const r = s / 2; return [s, Array.from({ length: s + 1 }, (_, i) => [Math.round(i - r), Math.floor(Math.sqrt(Math.max(0, r * r - (i - r) ** 2)))])]; }));
const chunk = (type, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, data.length + 8)), data.length + 8); return b; };
const png = (w, h, z) => { const b = Buffer.alloc(13); b.writeUInt32BE(w); b.writeUInt32BE(h, 4); b[8] = 4; b[9] = 3; return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', b), chunk('PLTE', Buffer.from(PALETTE.join(''), 'hex')), chunk('IDAT', z), chunk('IEND', Buffer.alloc(0))]); };
const pack = c => { const row = T / 2 + 1, b = Buffer.alloc(row * T); for (let y = 0, i = 0; y < T; y++) for (let o = y * row + 1, e = o + T / 2; o < e; o++, i += 2) b[o] = c[i] << 4 | c[i + 1]; return b; };
const zip = b => new Promise((ok, no) => gzip(b, { level: 1 }, (e, z) => (e ? no(e) : ok(z)))), squeeze = b => new Promise((ok, no) => deflate(b, { level: 3 }, (e, z) => (e ? no(e) : ok(z))));
const bytes = t => (t.by ? Buffer.concat([t.c, new Uint8Array(t.by.buffer)]) : Buffer.from(t.c)), key = (l, x, y) => ((x + OFF) * OFF * 2 + y + OFF) * LEVELS + l;

export class Canvas {
  constructor({ db, emit = () => {}, clock = Date.now, turn = TURN, wait = WAIT }) {
    Object.assign(this, { db, emit, clock, turn, wait }); this.v = 0; this.turns = new Map(); this.out = []; this.log = []; this.changed = new Set(); this.artists = [null]; this.ids = new Map(); this.tiles = new Map(); this.dirty = false; this.saved = 0;
    for (const r of db.all('SELECT n,uid,cc FROM artists ORDER BY n')) { this.artists[r.n] = { uid: r.uid, cc: r.cc }; if (r.uid) this.ids.set(r.uid + r.cc, r.n); }
    const info = JSON.parse(db.get("SELECT v FROM kv WHERE k='canvas'")?.v ?? '{}'); this.n = new Map(info.n); this.at = info.at ?? [5500, 3500]; this.exist = new Set(db.all('SELECT l,x,y FROM paper').map(r => key(r.l, r.x, r.y))); this.move();
  }
  // The earlier paper had edges (11 tiles wide). Its tiles keep their place on the endless one.
  move() {
    if (this.db.get("SELECT 1 FROM kv WHERE k='endless'")) return;
    for (const { i } of this.db.all('SELECT i FROM tiles')) { const raw = gunzipSync(this.db.get('SELECT data FROM tiles WHERE i=?', i).data), x = i % 11, y = Math.floor(i / 11), t = this.tile(0, x, y); t.c.set(raw.subarray(0, N)); new Uint8Array(t.by.buffer).set(raw.subarray(N)); t.dirty = true; for (const a of new Set(t.by)) if (a) this.mark(t, a); this.rescale(x, y); this.store(t); this.tiles.delete(t.k); }
    for (const t of this.tiles.values()) this.store(t); this.tiles.clear(); this.db.run("INSERT INTO kv(k,v) VALUES('endless','1')"); this.dirty = false;
  }
  tile(l, x, y) {
    const k = key(l, x, y); let t = this.tiles.get(k);
    if (!t) { t = { k, l, x, y, c: new Uint8Array(N), by: l ? null : new Uint32Array(N), who: new Set(), dirty: false, v: 0 }; if (this.exist.has(k)) { const raw = gunzipSync(this.db.get('SELECT data FROM paper WHERE l=? AND x=? AND y=?', l, x, y).data); t.c.set(raw.subarray(0, N)); if (t.by) new Uint8Array(t.by.buffer).set(raw.subarray(N)); } this.tiles.set(k, t); }
    t.used = this.clock(); return t;
  }
  add(a, k) { const cc = this.artists[a]?.cc; if (cc) { this.n.set(cc, (this.n.get(cc) ?? 0) + k); this.changed.add(cc); } }
  artist(u) { const k = u.id + u.cc; let a = this.ids.get(k); if (!a) { a = this.artists.length; this.artists.push({ uid: u.id, cc: u.cc }); this.ids.set(k, a); this.db.run('INSERT INTO artists(n,uid,cc) VALUES(?,?,?)', a, u.id, u.cc); } return a; }
  // Remembers which tiles an artist touched, so that a ban finds them all without reading the whole paper.
  mark(t, a) { if (!t.who.has(a)) { t.who.add(a); this.db.run('INSERT OR IGNORE INTO marks(n,x,y) VALUES(?,?,?)', a, t.x, t.y); } }
  // Paints x0..x1 of one row, tile by tile, on every level.
  span(x0, x1, y, c, a) {
    const ty = Math.floor(y / T), row = (y - ty * T) * T;
    for (let x = x0; x <= x1;) { const tx = Math.floor(x / T), e = Math.min(x1, tx * T + T - 1), t = this.tile(0, tx, ty); t.dirty = true; t.v++; if (a) this.mark(t, a); for (let i = row + x - tx * T, z = row + e - tx * T; i <= z; i++) { const b = t.by[i]; if (b !== a) { this.add(b, -1); this.add(a, 1); t.by[i] = a; } t.c[i] = c; } x = e + 1; }
    this.dirty = true; if (mod(y, Z) !== MID) return; this.far(1, Math.ceil((x0 - MID) / Z), Math.floor((x1 - MID) / Z), Math.floor(y / Z), c);
    // From very far even a thin line stays visible; the eraser only clears what it fully covers.
    const q = Z * Z, m = q >> 1; if (c) this.far(2, Math.floor(x0 / q), Math.floor(x1 / q), Math.floor(y / q), c); else if (mod(y, q) === m) this.far(2, Math.ceil((x0 - m) / q), Math.floor((x1 - m) / q), Math.floor(y / q), 0);
  }
  far(l, x0, x1, y, c) { const ty = Math.floor(y / T), row = (y - ty * T) * T; for (let x = x0; x <= x1;) { const tx = Math.floor(x / T), e = Math.min(x1, tx * T + T - 1), t = this.tile(l, tx, ty); t.dirty = true; t.v++; t.c.fill(c, row + x - tx * T, row + e - tx * T + 1); x = e + 1; } }
  stamp(x, y, w, c, a) { for (const [dy, h] of discs[w]) this.span(x - h, x + h, y + dy, c, a); }
  has(l, x, y) { const k = key(l, x, y); return this.tiles.has(k) || this.exist.has(k); }
  who(x, y) { const X = Math.floor(x / T), Y = Math.floor(y / T); return this.has(0, X, Y) ? this.artists[this.tile(0, X, Y).by[mod(y, T) * T + mod(x, T)]] : null; }
  // What is left of the running turn, and the time until the next one.
  me(uid) { const t = this.turns.get(uid), d = t ? this.clock() - t.at : Infinity; return { left: Math.max(0, this.turn - d) || 0, wait: Math.max(0, this.wait - d) || 0 }; }
  // p is x,y,x,y… Returns null when the player has to wait. `fresh` may refuse a new turn (network limit).
  draw(u, c, w, p, fresh = () => true) {
    let t = this.turns.get(u.id), ink = 0; const now = this.clock(); for (let i = 2; i < p.length; i += 2) ink += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) * w;
    const next = !t || now - t.at >= this.wait; if (next) t = { at: now, ink: 0, n: 0 };
    if (now - t.at > this.turn + GRACE || t.ink + ink > INK * 1.1 || t.n + p.length / 2 > POINTS || this.tiles.size > CROWD || this.exist.size > MOST || (next && !fresh())) return null;
    if (next) this.turns.set(u.id, t); t.ink += ink; t.n += p.length / 2; const a = c ? this.artist(u) : 0; this.stamp(p[0], p[1], w, c, a);
    for (let i = 2; i < p.length; i += 2) { const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1], k = Math.ceil(Math.hypot(dx, dy) / Math.max(1, w / 6)); for (let j = 1; j <= k; j++) this.stamp(Math.round(p[i - 2] + dx * j / k), Math.round(p[i - 1] + dy * j / k), w, c, a); }
    this.out.push([c, w, p]); if (c) this.at = [p[0], p[1]]; return this.me(u.id);
  }
  // Moderation. Everyone reloads the picture afterwards.
  wipe(x0, y0, x1, y1) {
    const l = this.db.all('SELECT x,y FROM paper WHERE l=0 AND x BETWEEN ? AND ? AND y BETWEEN ? AND ?', ...[x0, x1, y0, y1].map(v => Math.floor(v / T))); for (const t of this.tiles.values()) if (!t.l && !l.some(q => q.x === t.x && q.y === t.y)) l.push(t);
    for (const { x, y } of l) this.clear(x, y, (i, px, py) => px >= x0 && px <= x1 && py >= y0 && py <= y1); this.redo();
  }
  erase(uid) { const bad = new Set(this.artists.flatMap((a, i) => (a?.uid === uid ? [i] : []))); if (!bad.size) return; const seen = new Set(); for (const a of bad) for (const { x, y } of this.db.all('SELECT x,y FROM marks WHERE n=?', a)) if (!seen.has(key(0, x, y))) { seen.add(key(0, x, y)); this.clear(x, y, (i, px, py, by) => bad.has(by)); } this.redo(); }
  clear(x, y, test) { if (!this.has(0, x, y)) return; const t = this.tile(0, x, y); let hit = false; for (let i = 0; i < N; i++) if ((t.c[i] || t.by[i]) && test(i, x * T + i % T, y * T + Math.floor(i / T), t.by[i])) { this.add(t.by[i], -1); t.by[i] = t.c[i] = 0; hit = true; } if (hit) { t.dirty = this.dirty = true; t.v++; this.rescale(x, y); } }
  // Rebuilds the two far views of one tile from its pixels.
  rescale(x, y) {
    const t = this.tile(0, x, y), size = T / Z, small = size / Z; for (const [l, n] of [[1, size], [2, small]]) { const k = T / n, X = x * n, Y = y * n, o = this.tile(l, Math.floor(X / T), Math.floor(Y / T)), ox = X - o.x * T, oy = Y - o.y * T; o.dirty = true; o.v++;
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { let c = 0; if (l === 1) c = t.c[(b * Z + MID) * T + a * Z + MID]; else for (let q = MID; q < k && !c; q += Z) for (let p = MID; p < k && !c; p += Z) c = t.c[(b * k + q) * T + a * k + p]; o.c[(oy + b) * T + ox + a] = c; } }
  }
  forget(uid) { for (const a of this.artists) if (a?.uid === uid) { this.ids.delete(uid + a.cc); a.uid = null; } this.db.run('UPDATE artists SET uid=NULL WHERE uid=?', uid); this.turns.delete(uid); }
  redo() { this.out = []; this.log = []; ++this.v; this.changed.clear(); for (const t of this.tiles.values()) t.png = null; this.emit('draw', { type: 'reload', v: this.v }); }
  top() { return [...this.n].filter(x => x[1] > 0).map(([cc, n]) => ({ cc, n })).sort((a, b) => b.n - a.n); }
  state() { this.flush(); return { v: this.v, turn: this.turn, wait: this.wait, ink: INK, at: this.at, log: this.log.map(l => [l.v, l.s]), top: this.top() }; }
  // One tile as a picture, at most two seconds old, with the version it was taken at. Null means blank paper.
  async picture(l, x, y) {
    const k = key(l, x, y), t = this.tiles.get(k); if (!t) return this.exist.has(k) ? { png: this.db.get('SELECT png FROM paper WHERE l=? AND x=? AND y=?', l, x, y).png, v: this.v } : null;
    if (!t.png || (t.pngv !== t.v && this.clock() - t.shot > 2000)) t.busy ??= (async () => { const v = t.v, at = this.v, shot = this.clock(), z = await squeeze(pack(t.c)); Object.assign(t, { png: png(T, T, z), pngv: v, at, shot }); })().finally(() => { t.busy = null; }); if (t.busy) await t.busy; return { png: t.png, v: t.at };
  }
  // A few times a second: send everything drawn since the last call as one message.
  flush() {
    const old = this.clock() - 6000; if (this.log[0]?.t < old) this.log = this.log.filter(l => l.t >= old);
    if (this.out.length) { const s = this.out; this.out = []; this.log.push({ v: ++this.v, s, t: this.clock() }); this.emit('draw', { type: 'ink', v: this.v, s, n: Object.fromEntries([...this.changed].map(cc => [cc, this.n.get(cc)])) }); this.changed.clear(); }
    if (this.dirty && !this.saving && (this.clock() - this.saved > 10000 || this.tiles.size > KEEP * 2)) this.save().catch(e => console.error('canvas save:', e));
    if (this.tiles.size > KEEP) for (const t of [...this.tiles.values()].filter(t => !t.dirty && !t.busy).sort((a, b) => a.used - b.used).slice(0, this.tiles.size - KEEP)) this.tiles.delete(t.k);
    if (this.turns.size > 5000) for (const [k, t] of this.turns) if (this.clock() - t.at > this.wait) this.turns.delete(k);
  }
  put(k, v) { this.db.run('INSERT INTO kv(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2', k, v); }
  keep(t, data, im) { this.db.run('INSERT INTO paper(l,x,y,data,png) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(l,x,y) DO UPDATE SET data=?4,png=?5', t.l, t.x, t.y, data, im); this.exist.add(t.k); }
  info() { this.put('canvas', JSON.stringify({ n: [...this.n], at: this.at })); }
  // Tile by tile with pauses in between, so saving never holds up a match.
  async save() {
    this.saving = true; this.dirty = false; this.saved = this.clock(); let t;
    try { for (t of [...this.tiles.values()].filter(t => t.dirty)) { const v = t.v, z = zip(bytes(t)), im = squeeze(pack(t.c)), a = await z, b = await im; if (this.closed) return; this.keep(t, a, png(T, T, b)); if (t.v === v) t.dirty = false; else this.dirty = true; } this.info(); } catch (e) { this.dirty = true; throw e; } finally { this.saving = false; }
  }
  store(t) { this.keep(t, gzipSync(bytes(t), { level: 1 }), png(T, T, deflateSync(pack(t.c), { level: 3 }))); t.dirty = false; }
  close() { if (this.closed) return; this.closed = true; for (const t of this.tiles.values()) if (t.dirty) this.store(t); this.info(); }
}
