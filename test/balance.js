// Headless balance simulation: a human-like bot washes carpets using only src/patterns.js dirt() + src/sim.js.
// Plain node, no canvas, no DOM.   node test/balance.js [--json[=file]] [--levels=1,3] [--strat=1,6] [--up=4] [--seeds=2] [--water=1] [--jobs=4] [-v]
// Exit code 1 when a balance assertion fails.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os');
const { Worker, isMainThread, parentPort } = require('worker_threads');

const SRC = path.join(__dirname, '../src');
const GW = 175, GH = 290, CELL = 2;                    // 1 cell = 2 css px
const FPS = 60, DT = 1 / FPS, SPEED = 800 / CELL / FPS; // cells per frame
const T_TOOL = 0.6, T_LIFT = 0.15, LIMIT = 8 * 60;
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 12, 20, 30];
const NAMES = { 1: '只刮', 2: '刷完就刮', 3: '冲完就刮', 4: '一轮了事', 5: '完整一轮', 6: '完整多轮' };
// a player who spends coins as they come buys roughly one upgrade per level: brush, spray, squeegee in turn
const plausibleUp = (level) => { const t = Math.min(12, Math.round((level - 1) * 0.85)); return [Math.ceil((t - 1) / 3), Math.ceil(t / 3), Math.ceil((t - 2) / 3)].map(v => Math.max(0, v)); };
const triple = (up) => Array.isArray(up) ? up : [up, up, up];      // [spray, brush, squeegee]
const upName = (up) => triple(up).join('');
const gameSeed = (level) => ((level * 2654435761) ^ 0x5eed1234) >>> 0;   // same seed as src/game.js

function loadSim() {
  global.window = global;
  for (const f of ['patterns.js', 'sim.js']) vm.runInThisContext(fs.readFileSync(path.join(SRC, f), 'utf8'), { filename: f });
}
function rng(a) { return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ the bot's hands
class Bot {
  constructor(level, up, seedAdd) {
    if (level == null) return;
    const Sim = window.CarpetSim, P = window.CarpetPatterns, seed = (gameSeed(level) + (seedAdd || 0) * 7919) >>> 0;
    Math.random = rng(seed ^ 0x9999);
    const s = Sim.create({ gw: GW, gh: GH, level, seed, dirt: P.dirt(GW, GH, seed, level) });
    const [us, ub, uq] = triple(up), z = Sim.toolSizes({ spray: us, brush: ub, squeegee: uq });
    this.sprayR = z.spray / CELL; this.brushR = z.brush / CELL; this.half = z.blade / CELL;
    Sim.setTools(s, { sprayR: this.sprayR, sprayPow: z.sprayPow, brushR: this.brushR, brushPow: z.brushPow, bladeHalf: this.half });
    this.attach(s, seed ^ 0x1234);
  }
  attach(s, seed) {     // also used by run_game.js, which drives the real game with pointer events instead
    this.Sim = window.CarpetSim; this.s = s; this.r = rng(seed); this.GW = s.gw; this.GH = s.gh;
    this.t = 0; this.f = 0; this.tool = null; this.x = s.gw / 2; this.y = s.gh / 2;
    this.at = {}; this.best = 0; this.rounds = 0; this.water = []; this.hints = {}; this.use = { spray: 0, brush: 0, squeegee: 0, idle: 0 };
    this.strokes = 0; this.log = []; this.w = this.d = 0; this.Sim.measure(s); this.c0 = s.clean;
    return this;
  }
  frame(what) {
    this.Sim.tick(this.s, DT); this.t += DT; this.f++; this.use[what || 'idle'] += DT;
    if (this.f % 6 === 0) this.look();
  }
  look() {
    const c = this.Sim.measure(this.s); if (c > this.best) this.best = c;
    for (const p of [0.9, 0.95, 0.99]) if (c >= p && !this.at[p]) this.at[p] = this.t;
    const h = this.Sim.takeHint(this.s); if (h) this.hints[h] = (this.hints[h] || 0) + 1;
    this.Sim.takeSections(this.s); this.Sim.takeEdge(this.s);      // the game drains these too
    return c;
  }
  get over() { return this.t >= LIMIT; }
  wait(sec) { for (let k = Math.round(sec * FPS); k > 0; k--) this.frame(); }
  take(tool) { if (this.tool !== tool) { if (this.tool) this.wait(T_TOOL); this.tool = tool; } }
  jit(p, a) { return [p[0] + (this.r() - 0.5) * 2 * a, p[1] + (this.r() - 0.5) * 2 * a]; }
  // finger down at pts[0], along the polyline at SPEED, finger up
  stroke(tool, pts, o) {
    if (this.over) return;
    o = o || {}; this.take(tool);
    const a = o.jit == null ? 1.5 : o.jit; pts = pts.map(p => this.jit(p, a));
    this.wait(T_LIFT);
    let [x, y] = pts[0], k = 1; this.strokes++;
    this.down(tool, x, y);
    const sp = SPEED * (o.speed || 1);
    while (k < pts.length && !this.over) {
      let left = sp; const seg = [[x, y]];
      while (left > 0 && k < pts.length) {
        const dx = pts[k][0] - x, dy = pts[k][1] - y, d = Math.hypot(dx, dy);
        if (d <= left) { x = pts[k][0]; y = pts[k][1]; left -= d; k++; } else { x += dx / d * left; y += dy / d * left; left = 0; }
        seg.push([x, y]);
      }
      this.move(tool, seg); this.frame(tool);
    }
    for (let j = Math.round((o.hold || 0) * FPS); j > 0; j--) { const q = this.jit([x, y], 0.5); this.move(tool, [[x, y], q]); x = q[0]; y = q[1]; this.frame(tool); }
    this.up(tool); this.x = x; this.y = y;
    if (tool === 'squeegee') { this.w += this.s.stroke.water; this.d += this.s.stroke.dirt; }
  }
  // the three contacts with the simulation; run_game.js replaces them with pointer events
  down(tool, x, y) { if (tool === 'squeegee') this.Sim.bladeBegin(this.s, x, y); else this.Sim[tool](this.s, [[x, y]], DT); }
  move(tool, seg) { if (tool === 'squeegee') for (let j = 1; j < seg.length; j++) this.Sim.bladeMove(this.s, seg[j][0], seg[j][1]); else this.Sim[tool](this.s, seg, DT); }
  up(tool) { if (tool === 'squeegee') this.Sim.bladeEnd(this.s); }
  beginRound() { this.rounds++; this.w = 0; this.d = 0; this.t0 = this.t; }
  endRound() { this.look(); this.water.push(this.w > 0 ? this.d / this.w : 0); this.log.push({ round: this.rounds, clean: this.s.clean, t: this.t, dark: this.w > 0 ? this.d / this.w : 0, water: this.w, dirt: this.d }); }

  // ---- whole-carpet passes
  sprayAll(o) {
    const step = this.sprayR * ((o && o.step) || 1.45), pts = []; let k = 0;
    for (let y = step * 0.45; y < this.GH + step * 0.3; y += step, k++) { const yy = Math.min(y, this.GH - 2); pts.push(k % 2 ? [this.GW - 2, yy] : [2, yy], k % 2 ? [2, yy] : [this.GW - 2, yy]); }
    this.stroke('spray', pts);
  }
  brushAll(times) {
    const step = this.brushR * 1.4, pts = []; let k = 0;
    for (let y = step * 0.45; y < this.GH + step * 0.3; y += step, k++) {
      const yy = Math.min(y, this.GH - 2), l = [3, yy], r = [this.GW - 3, yy]; pts.push(...(k % 2 ? [r, l] : [l, r]));
      for (let q = 1; q < (times || 2); q++) pts.push(...(((k + q) % 2) ? [r, l] : [l, r]));   // back over the same row
      if ((times || 2) % 2 === 0) k++;
    }
    this.stroke('brush', pts);
  }
  // vertical strokes top -> past the bottom edge; cols = optional [x0,x1,yTop] list
  squeegeeAll() {
    const step = this.half * 1.65, n = Math.max(1, Math.ceil((this.GW - this.half * 1.8) / step) + 1);
    const a = this.half * 0.9, b = this.GW - this.half * 0.9;
    for (let k = 0; k < n; k++) { const x = n === 1 ? this.GW / 2 : a + (b - a) * k / (n - 1); this.stroke('squeegee', [[x, -3], [x, this.GH + 5]], { jit: 1.2 }); }
  }

  // ---- what a person sees: coarse tiles, by what is visibly there
  map() {
    const T = 10, nx = Math.ceil(this.GW / T), ny = Math.ceil(this.GH / T), s = this.s, tiles = [];
    for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
      let v = 0, n = 0, crust = 0, oil = 0, hard = 0, wet = 0, stain = 0;
      for (let y = ty * T; y < Math.min(this.GH, (ty + 1) * T); y++) for (let x = tx * T; x < Math.min(this.GW, (tx + 1) * T); x++) {
        const i = y * this.GW + x; n++; v += this.Sim.visible(s, i); wet += s.water[i] + s.foam[i];
        if (s.crust[i] > 0.12) crust++; if (s.stain[i] > 0.08) { stain++; if (s.kind[i] === 2) { oil++; if (s.soft[i] < 0.8) hard++; } }
      }
      tiles.push({ tx, ty, x: (tx + 0.5) * T, y: (ty + 0.5) * T, v: v / n, wet: wet / n, crust, oil, hard, stain });
    }
    return { T, nx, ny, tiles };
  }
  // dirty tiles -> horizontal runs in rows of height ~step, swept as strokes
  sweep(tool, tiles, times, T) {
    if (!tiles.length) return;
    const R = tool === 'spray' ? this.sprayR : this.brushR, step = R * 1.4, rows = new Map();
    for (const t of tiles) for (let k = Math.max(0, Math.floor((t.y - T / 2) / step)); k <= Math.floor((t.y + T / 2 - 0.01) / step); k++) { if (!rows.has(k)) rows.set(k, []); rows.get(k).push([t.x - T / 2, t.x + T / 2]); }
    let dir = 0, pts = [];
    const flush = () => { if (pts.length) this.stroke(tool, pts); pts = []; };
    for (const k of [...rows.keys()].sort((a, b) => a - b)) {
      const runs = []; for (const r of rows.get(k).sort((a, b) => a[0] - b[0])) { const l = runs[runs.length - 1]; if (l && r[0] - l[1] < R * 2.2) l[1] = Math.max(l[1], r[1]); else runs.push(r.slice()); }
      if (dir % 2) runs.reverse();
      const y = Math.min(this.GH - 1, (k + 0.5) * step);
      for (const [a, b] of runs) {
        const l = [a + 1, y], r = [b - 1, y]; let q = dir % 2 ? [r, l] : [l, r];
        const last = pts[pts.length - 1];
        if (last && Math.hypot(last[0] - q[0][0], last[1] - q[0][1]) > R * 3) flush();   // lift the finger for a far jump
        for (let j = 0; j < times; j++) { pts.push(q[0], q[1]); q = [q[1], q[0]]; }
      }
      dir++;
    }
    flush();
  }
  // squeegee vertical columns that cover the wet/dirty tiles, starting just above them, off the bottom edge
  squeegeeOver(tiles, T) {
    if (!tiles.length) return;
    const xs = [...new Set(tiles.map(t => t.x))].sort((a, b) => a - b); let i = 0;
    while (i < xs.length) {
      const x0 = xs[i] - T / 2, cov = this.half * 1.75; let j = i; while (j + 1 < xs.length && xs[j + 1] + T / 2 <= x0 + cov) j++;
      const cx = Math.min(this.GW - this.half * 0.85, Math.max(this.half * 0.85, (x0 + xs[j] + T / 2) / 2));
      const top = Math.min(...tiles.filter(t => t.x >= xs[i] && t.x <= xs[j]).map(t => t.y)) - T;
      this.stroke('squeegee', [[cx, Math.max(-3, top)], [cx, this.GH + 5]], { jit: 1.2 }); i = j + 1;
    }
  }
  blobs(tiles, T) {   // cluster neighbouring tiles
    const left = new Set(tiles), out = [];
    for (const t of tiles) { if (!left.has(t)) continue; const st = [t], c = []; left.delete(t);
      while (st.length) { const q = st.pop(); c.push(q); for (const o of left) if (Math.abs(o.tx - q.tx) <= 1 && Math.abs(o.ty - q.ty) <= 1) { left.delete(o); st.push(o); } }
      out.push(c); }
    return out;
  }
  breakCrust(tiles, T) {   // aim the jet at each dry lump until it is gone (at most ~5 s per lump)
    for (const c of this.blobs(tiles, T)) {
      const has = () => this.map().tiles.filter(t => t.crust && c.some(q => q.tx === t.tx && q.ty === t.ty));
      for (let k = 0; k < 12; k++) { const l = has(); if (!l.length || this.over) break; const pts = []; for (const t of l) pts.push([t.x - 3, t.y], [t.x + 3, t.y]); pts.push(pts[0]); this.stroke('spray', pts, { speed: 0.35, jit: 1 }); }
    }
  }
  spots(max) { return this.Sim.hotspots(this.s, max); }
  // zoom in, look around (5 s per speck: a guess, a person may need more), rub it out with the fine brush
  hunt() {
    this.washed = this.t;
    for (const h of this.s.hid) if (!h.found && !this.over) { this.wait(5); this.pickAt(h); }
    this.look();
  }
  pickAt(h) {
    this.take('brush'); let x = h.x - 3;
    for (let k = 0; k < 180 && !h.found; k++) { const q = h.x + 3 * Math.sin(k / 5); this.Sim.pick(this.s, [[x, h.y], [q, h.y]], 4); x = q; this.frame('brush'); }
  }
}

// ------------------------------------------------------------------ strategies
const strategies = {
  1(b) { for (let k = 0; k < 6 && !b.over; k++) { b.beginRound(); b.squeegeeAll(); b.endRound(); } },
  2(b) { for (let k = 0; k < 6 && !b.over; k++) { b.beginRound(); b.brushAll(2); b.squeegeeAll(); b.endRound(); } },
  3(b) { for (let k = 0; k < 6 && !b.over; k++) { b.beginRound(); b.sprayAll(); b.squeegeeAll(); b.endRound(); } },
  4(b) { b.beginRound(); b.sprayAll(); b.brushAll(2); b.squeegeeAll(); b.endRound(); },
  5(b) { b.beginRound(); b.sprayAll(); b.brushAll(2); b.sprayAll(); b.squeegeeAll(); b.endRound(); },
  6(b) {
    strategies[5](b);
    const mem = {}; let last = b.s.wash, same = 0;
    while (!b.over && (b.look(), b.s.wash) < (b.s.hid.length ? 0.97 : 0.99)) {
      strategies.round(b, mem);
      same = b.s.wash - last < 0.002 ? same + 1 : 0; last = b.s.wash; mem.stuck = same > 0;
      if (same > 8) break;                          // a real player would give up here
    }
    b.hunt();
  },
  // one later round, only where it still looks dirty
  round(b, mem) {
    b.beginRound();
    const m = b.map(), T = m.T;
    // the eye goes to what stands out: the threshold falls as the carpet gets cleaner
    const vs = m.tiles.map(t => t.v).sort((p, q) => q - p), th = Math.max(0.012, Math.min(0.08, vs[Math.floor(vs.length * 0.5)]));
    let dirty = m.tiles.filter(t => t.v > th || t.crust || t.stain > 3);
    if (dirty.length > m.tiles.length * 0.7) dirty = m.tiles.slice();
    const few = dirty.length < m.tiles.length * 0.12;
    if (few || mem.stuck) for (const h of b.spots(8)) {   // press 找脏处
      const R = Math.max(h.r || 0, 5); for (const t of m.tiles) if (Math.abs(t.x - h.x) < R + T / 2 && Math.abs(t.y - h.y) < R + T / 2 && !dirty.includes(t)) dirty.push(t);
    }
    const crust = dirty.filter(t => t.crust); if (crust.length) b.breakCrust(crust, T);
    b.sweep('spray', dirty, 1, T);
    b.sweep('brush', dirty, few ? 4 : 2, T);
    if (dirty.some(t => t.hard)) {      // foam sits on the oil until it is soft, then scrub again
      const t1 = b.t; while (b.t - t1 < 8 && b.map().tiles.some(t => t.hard && t.wet > 0.05)) b.wait(0.5);
      b.sweep('brush', b.map().tiles.filter(t => t.oil), 3, T);
    }
    b.sweep('spray', dirty, 1, T);
    b.squeegeeOver(b.map().tiles.filter(t => t.wet > 0.06 || dirty.some(q => q.tx === t.tx && q.ty === t.ty)), T);
    b.endRound();
  }
};
function run(job) {
  const w0 = Date.now(), b = new Bot(job.level, job.up, job.seed); strategies[job.strat](b); b.wait(0.2); b.look();
  const s = b.s; let i, left = { surf: 0, deep: 0, stain: 0, crust: 0, loose: 0, water: 0 };
  for (i = 0; i < GW * GH; i++) { left.surf += s.surf[i]; left.deep += s.deep[i]; left.stain += s.stain[i]; left.crust += s.crust[i]; left.loose += s.loose[i]; left.water += s.water[i] * s.waterDirt[i]; }
  for (const k in left) left[k] = +(left[k] / (GW * GH)).toFixed(4);
  return Object.assign({}, job, { name: NAMES[job.strat], start: b.c0, clean: s.clean, best: b.best, sec: b.t, pass: s.clean >= 0.9, rounds: b.rounds,
    t90: b.at[0.9] || null, t95: b.at[0.95] || null, t99: b.at[0.99] || null, hid: s.hid.length, washed: b.washed || null, log: b.log, hints: b.hints, use: b.use, left, wall: Date.now() - w0,
    bad: [s.clean, b.t].some(v => !Number.isFinite(v)) || !Object.values(left).every(Number.isFinite) });
}

// ------------------------------------------------------------------ main
if (!isMainThread) { loadSim(); parentPort.on('message', (j) => parentPort.postMessage(run(j))); }
else if (require.main === module) main(); else module.exports = { Bot, run, loadSim, strategies, GW, GH };

async function main() {
  const arg = {}; for (const a of process.argv.slice(2)) { const m = /^--?([\w]+)(?:=(.*))?$/.exec(a); if (m) arg[m[1]] = m[2] === undefined ? true : m[2]; }
  const nums = (v) => String(v).split(',').map(Number), levels = arg.levels ? nums(arg.levels) : LEVELS, strats = arg.strat ? nums(arg.strat) : [1, 2, 3, 4, 5, 6];
  const jobs = [], seeds = +(arg.seeds || 1);
  for (const level of levels) for (const strat of strats) for (let seed = 0; seed < seeds; seed++) {
    const up = arg.up != null ? +arg.up : plausibleUp(level); jobs.push({ level, strat, up, seed });
    if (strat <= 4 && arg.up == null) jobs.push({ level, strat, up: 4, seed });
    if (strat === 6 && arg.up == null && level > 1 && seed === 0) jobs.push({ level, strat, up: 0, seed, fixed: true });   // same tools as level 1: pure difficulty
  }
  const res = await pool(jobs, +(arg.jobs || Math.min(8, os.cpus().length)));
  const bad = [], check = (ok, msg) => { if (!ok) bad.push(msg); };
  const id = (r) => `第${r.level}关 ${r.name} 升级${upName(r.up)}` + (r.seed ? ` 种子${r.seed}` : '');
  for (const r of res) {
    check(!r.bad, `${id(r)}: NaN/Infinity in the sim state`);
    if (r.strat === 1 || (r.strat <= 4 && r.level >= 4)) check(r.best < 0.9, `${id(r)}: 偷懒也能到 ${(r.best * 100).toFixed(1)}% (应 <90%)`);
    if (r.hid && r.strat <= 5) check(r.best <= 0.9401, `${id(r)}: 没找藏渍也超过 94% (${(r.best * 100).toFixed(1)}%)`);
    if (r.strat === 6 && !r.fixed) {
      check(r.t95, `${id(r)}: 到不了 95%，停在 ${(r.clean * 100).toFixed(1)}%`); check(r.t99, `${id(r)}: 到不了 99%，停在 ${(r.clean * 100).toFixed(1)}%`);
      if (r.level === 1) check(r.t90 >= 15 && r.t90 <= 35, `${id(r)}: 到 90% 用 ${r.t90 && r.t90.toFixed(0)}s (应 15–35s)`);
      check(r.t90 && r.t90 <= 120, `${id(r)}: 到 90% 用 ${r.t90 && r.t90.toFixed(0)}s (应 ≤120s)`);
    }
  }
  for (const r of res) if (r.strat === 4 && r.level <= 3) check(r.best >= 0.9, `${id(r)}: 前 3 关洗一轮就该过关，只有 ${(r.best * 100).toFixed(1)}%`);
  // the curve: gentle steps up, no sudden walls, and breathers that really are easier than the carpet before them
  loadSim(); const isRest = (l) => window.CarpetSim.params(l).rest;
  const of = (f) => levels.map(l => res.find(r => r.strat === 6 && r.level === l && r.seed === 0 && f(r, l))).filter(r => r && r.t90 && r.t99);
  const pure = of((r, l) => r.fixed || (l === 1 && !r.fixed)), own = of(r => !r.fixed);
  const T = (r) => r.t90 + r.t99;                                      // time to pass + time to three stars
  const climb = pure.filter(r => !isRest(r.level));
  for (let k = 1; k < climb.length; k++) {
    const a = climb[k - 1], c = climb[k], msg = `第${a.level}→${c.level}关 同样工具 ${T(a).toFixed(0)}→${T(c).toFixed(0)}`;
    check(T(c) >= T(a) * 0.95, msg + ' 反而变容易'); check(T(c) <= T(a) * 1.7, msg + ' 一下子难太多');
  }
  for (const r of pure) if (isRest(r.level)) { const a = pure[pure.indexOf(r) - 1]; if (a) check(r.t90 < a.t90 * 0.8, `第${r.level}关 是放松关，却没有比前一关轻松 (${r.t90.toFixed(0)} / ${a.t90.toFixed(0)}s)`); }
  if (climb.length > 1 && climb[climb.length - 1].level >= 20) check(T(climb[climb.length - 1]) > T(climb[0]) * 3, '最后一关没有明显比第一关难');
  if (own.length > 1 && own[own.length - 1].level >= 20) check(own[own.length - 1].t90 > own[0].t90 * 1.8, '升级后最后一关没有明显比第一关久');
  if (arg.json) {
    const out = JSON.stringify({ ok: !bad.length, failures: bad, results: res }, null, 1);
    if (typeof arg.json === 'string') fs.writeFileSync(arg.json, out); else console.log(out);
  }
  if (arg.json !== true) {
    const f = (v, n) => (v == null ? '-' : v.toFixed(0)).padStart(n);
    console.log(' 关 升级 策略      干净%  秒数  90%s 95%s 99%s 轮数 过关   剩余(深/污/松/泥/浮) 提示');
    for (const r of res) console.log(`${String(r.level).padStart(3)}  ${upName(r.up)} ${(r.strat + ' ' + r.name).padEnd(7, '　')} ${(r.clean * 100).toFixed(1).padStart(5)} ${f(r.sec, 5)} ${f(r.t90, 5)} ${f(r.t95, 4)} ${f(r.t99, 4)} ${String(r.rounds).padStart(3)}   ${r.pass ? '是' : '否'}   ${r.left.deep}/${r.left.stain}/${r.left.loose}/${r.left.crust}/${r.left.surf} ${arg.v ? JSON.stringify(r.hints) + ' ' + r.wall + 'ms' : Object.keys(r.hints).join(',')}`);
    const wl = arg.water ? +arg.water : levels.includes(5) ? 5 : levels[0], w = res.find(r => r.level === wl && r.strat === 6);
    if (w) { console.log(`\n第${wl}关 完整多轮：每轮刮出的水有多黑 (stroke.dirt/stroke.water)`); for (const l of w.log) console.log(`  第${l.round}轮  ${l.dark.toFixed(3)} ${'█'.repeat(Math.round(Math.min(1.5, l.dark) * 40))}  水${l.water.toFixed(0)} 脏${l.dirt.toFixed(0)}  干净 ${(l.clean * 100).toFixed(1)}%  ${l.t.toFixed(0)}s`); }
    console.log(bad.length ? '\n不合格 ' + bad.length + ' 条:\n  ' + bad.join('\n  ') : '\n平衡检查全部通过');
  }
  process.exit(bad.length ? 1 : 0);
}
function pool(jobs, n) {
  return new Promise((resolve, reject) => {
    const res = new Array(jobs.length); let next = 0, done = 0;
    for (let k = 0; k < Math.min(n, jobs.length); k++) {
      const w = new Worker(__filename); let cur;
      const give = () => { if (next < jobs.length) { cur = next++; w.postMessage(jobs[cur]); } else w.terminate(); };
      w.on('message', (r) => { res[cur] = r; if (++done === jobs.length) resolve(res); give(); }); w.on('error', reject); give();
    }
  });
}
