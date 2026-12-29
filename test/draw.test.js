// Draw War rules and the per-country firework counter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { openStore } from '../lib/store.js';
import { gzipSync } from 'node:zlib';
import { Canvas, T, INK, LIM } from '../lib/canvas.js';
import { createApp } from '../server.js';
const A = { id: 'a', cc: 'TR' }, B = { id: 'b', cc: 'JP' }, px = (C, x, y) => C.tile(0, Math.floor(x / T), Math.floor(y / T)).c[(y - Math.floor(y / T) * T) * T + x - Math.floor(x / T) * T];
const setup = () => { let t = 1e6; const db = openStore(':memory:'), out = [], C = new Canvas({ db, emit: (_, m) => out.push(m), clock: () => t }); return { db, out, C, go: ms => { t += ms; } }; };
const read = (raw, x, y) => { const img = Buffer.from(raw), z = img.subarray(img.indexOf('IDAT') + 4, img.indexOf('IEND') - 8), b = inflateSync(z)[y * (T / 2 + 1) + 1 + (x >> 1)]; return x % 2 ? b & 15 : b >> 4; };
const saved = async C => { while (C.saving) await new Promise(r => setTimeout(r, 5)); };
test('a turn is four seconds, once a minute, with an ink cap', () => {
  const { C, go } = setup(); assert.deepEqual(C.me('a'), { left: 0, wait: 0 }); assert.deepEqual(C.draw(A, 5, 14, [100, 100, 200, 150]), { left: 4000, wait: 60000 });
  go(3900); assert.ok(C.draw(A, 6, 14, [1, 1])); go(2000); assert.equal(C.draw(A, 6, 14, [2, 2]), null); assert.ok(C.draw(B, 7, 6, [9, 9]), 'others have their own clock');
  go(54000); assert.equal(C.draw(A, 6, 14, [2, 2]), null); go(200); const far = Math.floor(INK / 60) - 100, p = [0, 0]; for (let l = 0; l < far; l += 1900) p.push(p.at(-2) ? 0 : 1900, 0); assert.ok(C.draw(A, 6, 60, p)); assert.equal(C.draw(A, 6, 60, [0, 0, 1900, 0, 0, 0, 1900, 0]), null);
});
test('lines are solid and round, later ink wins, the eraser clears', () => {
  const { C } = setup(); C.draw(A, 5, 30, [100, 100, 400, 300]); for (let k = 0; k <= 1; k += .01) assert.equal(px(C, Math.round(100 + 300 * k), Math.round(100 + 200 * k)), 5);
  assert.equal(px(C, 100, 86), 5); assert.equal(px(C, 100, 80), 0); const before = C.top()[0].n; C.draw(B, 10, 60, [250, 200]); assert.equal(px(C, 250, 200), 10); assert.ok(C.top().find(r => r.cc === 'TR').n < before);
  C.draw(B, 0, 60, [250, 200]); assert.equal(px(C, 250, 200), 0); assert.ok(!C.top().some(r => r.cc === 'JP')); let n = 0; for (const t of C.tiles.values()) if (t.by) for (const a of t.by) if (a && C.artists[a].cc === 'TR') n++; assert.equal(C.top().find(r => r.cc === 'TR').n, n);
});
test('the paper has no edges: left, up and very far away all work, on every level', () => {
  const { C } = setup(), far = 99_000_000; for (const [x, y] of [[-1500, -2500], [0, 0], [far, -far]]) { C.turns.clear(); assert.ok(C.draw(A, 4, 14, [x - 30, y, x + 30, y])); for (const d of [-30, -1, 0, 1, 30]) assert.equal(px(C, x + d, y), 4); assert.equal(C.who(x, y).uid, 'a');
    for (const [l, z] of [[1, 5], [2, 25]]) { const X = Math.floor(x / z), Y = Math.floor(y / z), t = C.tile(l, Math.floor(X / T), Math.floor(Y / T)); assert.equal(t.c[(Y - t.y * T) * T + X - t.x * T], 4, `level ${l}`); } }
  assert.ok(C.tiles.size < 30, 'only touched tiles exist'); assert.equal(C.who(5e6, 5e6), null); assert.ok(!C.has(0, 5000, 5000));
});
test('drawings are saved and survive a restart; bans and wipes clear every level', async () => {
  const { C, db, out, go } = setup(); C.draw(A, 4, 14, [500, 500]); C.flush(); C.flush(); assert.equal(out.length, 1); assert.deepEqual(out[0].s, [[4, 14, [500, 500]]]); assert.deepEqual(Object.keys(out[0].n), ['TR']);
  assert.equal(C.state().log.length, 1); C.draw(B, 10, 14, [801, -600]); go(11000); C.flush(); await saved(C); go(7000); C.flush(); assert.equal(C.state().log.length, 0);
  const crash = new Canvas({ db }); assert.equal(px(crash, 500, 500), 4, 'saved without a clean stop'); assert.deepEqual(crash.top(), C.top()); go(60000); assert.ok(C.draw(A, 5, 14, [90, 90])); C.close();
  const D = new Canvas({ db }); assert.deepEqual(D.top(), C.top()); assert.equal(px(D, 801, -600), 10); assert.deepEqual(D.at, [90, 90]); const pic = await D.picture(1, 0, 0); assert.equal(read(pic.png, 100, 100), 4);
  D.erase('a'); assert.equal(px(D, 500, 500), 0); assert.equal(px(D, 801, -600), 10); assert.equal(read((await D.picture(1, 0, 0)).png, 100, 100), 0); assert.equal(read((await D.picture(2, 0, 0)).png, 20, 20), 0); D.wipe(700, -700, 900, -500); assert.deepEqual(D.top(), []); assert.equal(px(D, 801, -600), 0);
  D.forget('b'); assert.equal(db.get('SELECT count(*) n FROM artists WHERE uid=?', 'b').n, 0);
});
test('strokes cross tiles; resting tiles are served from the database and come back', async () => {
  const { C, go } = setup(); C.draw(A, 4, 30, [T - 40, T - 40, T + 40, T + 40]); for (const d of [-30, -1, 0, 1, 30]) assert.equal(px(C, T + d, T + d), 4); const im = await C.picture(0, 1, 1); assert.equal(read(im.png, 10, 10), 4); assert.equal(read(im.png, 500, 500), 0); assert.equal(await C.picture(0, 40, 0), null); assert.ok(!C.has(0, 40, 0), 'looking creates nothing'); assert.equal(C.who(T, T).uid, 'a');
  go(20000); C.flush(); await saved(C); go(1000); for (let i = 20; i < 70; i++) C.tile(0, i, 0); C.flush(); assert.ok(C.tiles.size <= 40); assert.equal(read((await C.picture(0, 1, 1)).png, 10, 10), 4); assert.equal(px(C, T + 5, T + 5), 4);
});
test('the earlier paper with edges keeps its drawings, scores and artists', async () => {
  const db = openStore(':memory:'), c = new Uint8Array(T * T), by = new Uint32Array(T * T); for (let y = 400; y < 460; y++) for (let x = 300; x < 360; x++) { c[y * T + x] = 7; by[y * T + x] = 1; } db.run("INSERT INTO artists VALUES(1,'a','CY')"); db.run('INSERT INTO tiles VALUES(38,?)', gzipSync(Buffer.concat([c, new Uint8Array(by.buffer)]))); db.run("INSERT INTO kv VALUES('canvas',?)", JSON.stringify({ n: [['CY', 3600]], at: [5320, 3420] }));
  for (let k = 0; k < 2; k++) { const C = new Canvas({ db }); assert.deepEqual(C.top(), [{ cc: 'CY', n: 3600 }]); assert.deepEqual(C.at, [5320, 3420]); assert.equal(px(C, 5320, 3420), 7); assert.equal(C.who(5320, 3420).uid, 'a'); assert.equal(read((await C.picture(1, 1, 0)).png, 64, 684), 7); assert.equal(read((await C.picture(2, 0, 0)).png, 213, 137), 7); }
  assert.equal(db.get('SELECT count(*) n FROM tiles').n, 1, 'the old copy stays'); const C = new Canvas({ db }); C.erase('a'); assert.deepEqual(C.top(), []);
});
test('over the network: input checks, waiting, bans, sky counts every firework', async t => {
  const app = createApp({ dbPath: ':memory:', adminToken: 'k', paint: { turn: -1400 } }); await new Promise(r => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close()); const base = `http://127.0.0.1:${app.server.address().port}/api/`;
  const call = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...h }, body: b && JSON.stringify(b) }); return { s: r.status, ck: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json()) }; };
  assert.equal((await call('draw', { c: 5, w: 14, p: [1, 1] })).s, 401); const j = await call('join', { nick: 'Ayla', cc: 'TR', age: true }), h = { cookie: j.ck };
  for (const b of [{ c: -1 }, { c: 16 }, { w: 7 }, { w: '14' }, { p: [-LIM, 0] }, { p: [LIM, 0] }, { p: [0, 1e300] }, { p: ['1', 1] }, { p: [1.5, 1] }, { p: [1] }, { p: [] }, { p: Array(802).fill(1) }, { p: null }]) assert.equal((await call('draw', { c: 5, w: 14, p: [1, 1], ...b }, h)).s, 400, JSON.stringify(b).slice(0, 40));
  assert.equal((await call('draw', { c: 5, w: 14, p: [50, 50, 90, 90] }, h)).s, 200); await new Promise(r => setTimeout(r, 150)); assert.equal((await call('draw', { c: 5, w: 14, p: [3, 3] }, h)).error, 'wait'); assert.equal((await call('draw')).top[0].cc, 'TR');
  const tl = await fetch(base + 'draw/tile/0/0/0'); assert.equal(tl.headers.get('content-type'), 'image/png'); assert.ok(tl.headers.get('x-v')); assert.ok((await tl.arrayBuffer()).byteLength > 200); assert.equal((await fetch(base + 'draw/tile/2/-1/-1')).headers.get('content-length'), '0'); for (const b of ['3/0/0', '0/200000/0', '2/9000/0', '0/x/0', '0/0']) assert.equal((await fetch(base + 'draw/tile/' + b)).status, 404, b);
  for (let i = 0; i < 3; i++) await call('sky', { x: .5, y: .5, k: 'burst' }, h); assert.deepEqual((await call('sky')).top, [{ cc: 'TR', n: 3 }]);
  const ad = { 'x-admin-token': 'k' }; assert.equal((await call('admin/artist?x=60&y=60', null, h)).s, 403); const w = await call('admin/artist?x=60&y=60', null, ad); assert.equal(w.nick, 'Ayla'); await call('admin/ban', { uid: w.uid }, ad); assert.deepEqual((await call('draw')).top, []);
});
