// Headless game test: test/mini_dom.js + @napi-rs/canvas, real pointer events, virtual clock.
//   NODE_PATH=... node test/run_game.js [--level=5] [--shots=1,3,5,8,12] [--sheet[=name]] [--only=shots|wash|rules|save|zoom|hidden]
//   --level=N  carpet used for the round-by-round pictures (default 5; env LEVEL works too)
//   --sheet    also writes test/out/contact_sheet.png with every picture
// Exit code 1 when anything fails. Pictures (canvas only, no buttons) go to test/out/.
'use strict';
const path = require('path'), fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');
const { createWindow, backing } = require('./mini_dom');
const { Bot, strategies } = require('./balance');
require('v8').setFlagsFromString('--expose_gc'); const gc = require('vm').runInNewContext('gc');   // V8 cannot see how big canvases are, so collect old ones by hand

const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const arg = {}; for (const a of process.argv.slice(2)) { const m = /^--?([\w]+)(?:=(.*))?$/.exec(a); if (m) arg[m[1]] = m[2] === undefined ? true : m[2]; }
const STAGE_LEVEL = +(arg.level || process.env.LEVEL || 8), SHOTS = String(arg.shots || '1,3,6,7,8,12').split(',').map(Number);
const want = (part) => !arg.only || String(arg.only).split(',').includes(part);
const FRAME = 1000 / 60, KEY = 'carpetwash.v1';
const FILES = ['host-web', 'patterns', 'audio', 'sim', 'close', 'game'].filter(f => fs.existsSync(path.join(ROOT, 'src/' + f + '.js')));

// ---------------------------------------------------------------- results
const fails = []; let passed = 0;
function check(ok, name, info) {
  if (ok) passed++; else fails.push(name + (info !== undefined ? '  → ' + info : ''));
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (info !== undefined && (!ok || info !== '') ? '  (' + info + ')' : ''));
}
const section = (t) => console.log('\n== ' + t);
const oops = (where, e) => { fails.push(where + ': ' + (e && e.stack || e)); console.log('  FAIL ' + where, e); };
const cerr = console.error; console.error = (...a) => { oops('console.error', a.map(x => x && x.stack || String(x)).join(' ')); };   // the game loop reports exceptions here

// ---------------------------------------------------------------- page
let G, canvas, audioLog;
const $ = (s) => document.querySelector(s), $$ = (s) => document.querySelectorAll(s);
function open(saveObj, size, media) {
  let s = 987654321; Math.random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  createWindow({ width: size ? size[0] : 390, height: size ? size[1] : 844, dpr: 2, media: media || [], storage: saveObj ? { [KEY]: JSON.stringify(saveObj) } : null, onError: (e, w) => oops('exception in ' + w, e) });
  for (const f of FILES) { try { loadScript(path.join(ROOT, 'src/' + f + '.js')); } catch (e) { oops('loading ' + f + '.js', e); } }
  // spy on the audio calls (the module itself stays silent: there is no AudioContext here)
  audioLog = {}; const A = window.CarpetAudio;
  if (A) for (const k of Object.keys(A)) if (typeof A[k] === 'function') { const f = A[k]; A[k] = function (...a) { const l = audioLog[k] || (audioLog[k] = { n: 0, max: [], nan: false }); l.n++; a.forEach((v, i) => { if (typeof v === 'number') { if (!Number.isFinite(v)) l.nan = true; l.max[i] = Math.max(l.max[i] === undefined ? -1e9 : l.max[i], v); } }); return f.apply(A, a); }; }
  gc(); window.CarpetGame.start(document.getElementById('app'));
  G = window.CarpetGame.debug; canvas = $('.cw-canvas');
  tick(3);
}
let ticks = 0;
const tick = (n) => { for (let k = 0; k < n; k++) { advance(FRAME); watch(); if (++ticks % 600 === 0) gc(); } };
const secs = (s) => tick(Math.round(s * 60));
// invariants that must hold on every single frame
const inv = { autoFinish: 0, doneEarly: 0, allowFinish: false, bad: 0 };
function watch() {
  const S = G && G.state; if (!S) return;
  if ((S.finished || $('.cw-cmp')) && !inv.allowFinish) inv.autoFinish++;
  if (S.clean < 0.9 && shownDone() && !ptr.down) inv.doneEarly++;
  if (!Number.isFinite(S.clean) || S.clean < -1e-6 || S.clean > 1 + 1e-6) inv.bad++;
}
const shownDone = () => { const b = $('.cw-done'); return !!b && b.classList.contains('show'); };
const L = () => G.layout, cssX = (x) => L().cx + x * L().sx, cssY = (y) => L().cy + y * L().sy;   // cells -> css px
const ptr = { down: false };
function pev(type, x, y, id, o) {
  canvas.dispatchEvent(new PointerEvent(type, Object.assign({ clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: id == null ? 1 : id, pointerType: 'touch', isPrimary: id == null || id === 1, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 }, o)));
  if (id == null || id === 1) ptr.down = type !== 'pointerup' && (ptr.down || type === 'pointerdown');
}
const cellX = (px) => (px - L().cx) / L().sx, cellY = (py) => (py - L().cy) / L().sy;                                       // css px -> cells, zoom included
const Z = () => G.view.z;
const click = (b) => { if (!b) return false; b.click(); return true; };
const button = (text) => $$('button').find(b => b.textContent.replace(/\s/g, '').includes(text));
const pct = () => G.cleanPercent();
const stored = () => JSON.parse(localStorage.getItem(KEY));
const hintText = () => { const h = $('.cw-hint'); return h.classList.contains('show') ? h.textContent : ''; };

// ---------------------------------------------------------------- pictures
const shots = [];
function snap(name, label, src) {
  if (!src) { G.render(); }
  const b = src || backing(canvas), o = createCanvas(b.width, b.height), x = o.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, b.height); g.addColorStop(0, '#f3fbfc'); g.addColorStop(1, '#e2f3f5');
  x.fillStyle = g; x.fillRect(0, 0, b.width, b.height); x.drawImage(b, 0, 0);
  fs.writeFileSync(path.join(OUT, name + '.png'), o.toBuffer('image/png')); shots.push([o, label || name]);
}
function contactSheet() {
  const w = 300, cols = 6, rows = Math.ceil(shots.length / cols), h = Math.round(w * 844 / 390) + 26, c = createCanvas(cols * (w + 8) + 8, rows * (h + 8) + 8), x = c.getContext('2d');
  x.fillStyle = '#2b3a40'; x.fillRect(0, 0, c.width, c.height); x.font = '16px sans-serif'; x.textBaseline = 'middle';
  shots.forEach(([o, l], k) => { const px = 8 + (k % cols) * (w + 8), py = 8 + ((k / cols) | 0) * (h + 8), s = Math.min(w / o.width, (h - 26) / o.height); x.fillStyle = '#fff'; x.fillText(l, px + 2, py + 13); x.drawImage(o, px, py + 26, o.width * s, o.height * s); });
  const f = path.join(OUT, (typeof arg.sheet === 'string' ? arg.sheet : 'contact_sheet') + '.png'); fs.writeFileSync(f, c.toBuffer('image/png')); console.log('contact sheet', f);
}

// ---------------------------------------------------------------- a player: the bot of balance.js, but its hands are pointer events
class Player extends Bot {
  constructor() {
    super(null); this.attach(G.state, 77);
    const z = window.CarpetSim.toolSizes(G.save.up); this.sprayR = z.spray / L().sx; this.brushR = z.brush / L().sx; this.half = z.blade / L().sx;
    this.onShot = null; canvas.muted = true;
  }
  take(t) { if (this.tool !== t) { if (this.tool) this.wait(0.6); this.tool = t; } if (G.tool !== t) $$('.cw-tool')[{ spray: 0, brush: 1, squeegee: 2 }[t]].click(); }
  frame() { tick(1); this.t += 1 / 60; this.f++; if (this.f % 6 === 0) this.look(); if (this.onShot) this.onShot(this); }
  look() { const c = this.s.clean; if (c > this.best) this.best = c; return c; }
  down(tool, x, y) { this.last = [cssX(x), cssY(y)]; pev('pointerdown', cssX(x), cssY(y)); }
  move(tool, seg) { for (let j = 1; j < seg.length; j++) { this.last = [cssX(seg[j][0]), cssY(seg[j][1])]; pev('pointermove', this.last[0], this.last[1]); } }
  up() { pev('pointerup', this.last[0], this.last[1]); }
  // zoom in on the speck, rub it with the fine brush, zoom back out
  pickAt(h) {
    this.take('brush'); G.zoom(3, h.x, h.y); this.frame();
    const t0 = this.t; this.down('brush', h.x - 3, h.y);
    for (let k = 0; k < 180 && !h.found; k++) { this.move('brush', [null, [h.x + 3 * Math.sin(k / 5), h.y]]); this.frame(); }
    this.up(); this.rubbed = this.t - t0; this.frame(); G.zoom(1); this.frame(); this.look();
  }
}
const paint = () => { canvas.muted = false; G.state.rowDirty.fill(1); G.state.dMin = 0; G.state.dMax = G.state.gh - 1; };
const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const dirtKeys = ['surf', 'deep', 'stain', 'crust', 'loose'];
const dirtSums = () => dirtKeys.map(k => sum(G.state[k]));

// centre of what a tool changed, in cells
function centre(before, after, abs) { const w = G.state.gw; let m = 0, x = 0, y = 0; for (let i = 0; i < before.length; i++) { const d = abs ? Math.abs(after[i] - before[i]) : Math.max(0, after[i] - before[i]); m += d; x += d * (i % w + 0.5); y += d * ((i / w | 0) + 0.5); } return m > 0 ? [x / m, y / m, m] : [NaN, NaN, 0]; }

// ================================================================ 1. dirty carpets, one per level
if (want('shots')) {
  section('脏地毯外观（第 ' + SHOTS.join('、') + ' 关）');
  open({ level: 1, tut: true, tut2: true, seen: { oil: true, crust: true } });
  inv.allowFinish = false;
  for (const lv of SHOTS) {
    if (G.gotoLevel) G.gotoLevel(lv); else open({ level: lv, tut: true, tut2: true, seen: { oil: true, crust: true } });
    tick(2); const S = G.state;
    check(G.level === lv && S.clean < 0.02, `第${lv}关 开局是全脏的`, `干净 ${pct()}%`);
    const p = window.CarpetSim.params(lv); let oil = 0; for (let i = 0; i < S.stain.length; i++) if (S.kind[i] === 2 && S.stain[i] > 0.1) oil++;
    check(!!p.oil === oil > 0, `第${lv}关 油渍与 params 一致`, `params.oil=${p.oil} 油渍格=${oil}`);
    check(!!p.crust === sum(S.crust) > 0, `第${lv}关 干泥块与 params 一致`, `params.crust=${p.crust} 泥块=${sum(S.crust).toFixed(0)}`);
    check((lv >= 6 && !p.rest) === (oil > 0) && (lv >= 8 && !p.rest) === (sum(S.crust) > 0), `第${lv}关 油渍从第6张、泥块从第8张出现，放松关没有`, '');
    snap('dirty_L' + String(lv).padStart(2, '0'), 'L' + lv + ' dirty');
  }
}

// ================================================================ 2. new player, all rules on level 1
if (want('rules')) {
  section('新玩家：引导');
  open(null);
  check(G.level === 1 && G.save.coins === 0, '全新存档从第 1 张开始', '');
  check(!$('.cw-ov') && !$('.cw-tut'), '第一次打开没有弹窗，直接能洗', '');
  tick(12); check(/冲湿/.test(hintText()) && G.tool === 'spray', '第一步：提示用喷枪冲湿', hintText());
  { // learn by doing: each step moves on by itself once the rug is wet / foamy / wiped
    const g = new Player(), lit = () => [...$$('.cw-tool')].findIndex(b => b.classList.contains('pulse'));
    g.sprayAll(); tick(12); check(/刷子/.test(hintText()) && lit() === 1, '冲湿后提示换刷子，刷子发亮', hintText());
    g.brushAll(2); tick(12); check(/刮板/.test(hintText()) && lit() === 2, '起泡后提示换刮板，刮板发亮', hintText());
    g.squeegeeAll(); tick(12); check(G.save.tut && !hintText() && lit() === -1, '刮出花纹后引导自己结束', pct() + '%');
    check(shownDone(), '第 1 张只洗一轮就能收工', `${pct()}%  ${g.t.toFixed(0)}s`);
  }
  G.setTool('spray'); G.gotoLevel(3); tick(2);
  snap('00_start', 'start');

  section('触点与多指');
  {
    const S = G.state, at = [Math.round(S.gw * 0.4) + 0.5, Math.round(S.gh * 0.3) + 0.5];
    let b = S.soak.slice(); G.setTool('spray'); pev('pointerdown', cssX(at[0]), cssY(at[1])); tick(8);
    let c = centre(b, S.soak); check(Math.hypot(c[0] - at[0], c[1] - at[1]) < 1.5, '喷枪落点 = 手指触点', `偏差 ${(c[0] - at[0]).toFixed(2)},${(c[1] - at[1]).toFixed(2)} 格`);
    tick(52); pev('pointerup', cssX(at[0]), cssY(at[1])); tick(2);        // two fingers = zoom, see --only=zoom
    b = S.surf.slice(); tick(30); check(centre(b, S.surf, true)[2] === 0, '抬手后喷枪停', '');
    // brush: foam appears around the finger
    G.setTool('brush'); b = S.foam.slice(); pev('pointerdown', cssX(at[0]), cssY(at[1]));
    for (let k = 1; k <= 24; k++) { pev('pointermove', cssX(at[0] + 3 * Math.sin(k * Math.PI / 3)), cssY(at[1])); tick(1); }
    c = centre(b, S.foam); check(c[2] > 1 && Math.hypot(c[0] - at[0], c[1] - at[1]) < 2.5, '冲透的地方刷子起泡，且在触点上', `泡沫量 ${c[2].toFixed(1)} 偏差 ${(c[0] - at[0]).toFixed(2)},${(c[1] - at[1]).toFixed(2)}`);
    pev('pointerup', cssX(at[0]), cssY(at[1])); tick(1);
    G.setTool('squeegee'); pev('pointerdown', cssX(60), cssY(60)); tick(1); pev('pointermove', cssX(66), cssY(90)); tick(2);
    check(Math.hypot(S.blade.x - 66, S.blade.y - 90) < 0.6, '刮板中心 = 手指触点', `${S.blade.x.toFixed(2)},${S.blade.y.toFixed(2)}`);
    pev('pointerup', cssX(66), cssY(90)); tick(2);
  }

  section('干着刷、没冲就刮：没有用，并有提示');
  {
    const S = G.state; G.setTool('brush');
    const y = S.gh * 0.75, dry = dirtSums(); let foam = 0, seen = '';
    pev('pointerdown', cssX(20), cssY(y)); for (let k = 0; k < 120; k++) { pev('pointermove', cssX(S.gw / 2 + S.gw * 0.35 * Math.sin(k / 8)), cssY(y)); tick(1); if (hintText()) seen = hintText(); }
    pev('pointerup', cssX(20), cssY(y)); tick(1);
    for (let x = 30; x < S.gw - 30; x++) foam = Math.max(foam, S.foam[(y | 0) * S.gw + x]);
    check(foam > 0.5, '干地毯也能刷出泡沫', 'foam=' + foam.toFixed(2)); check(/干|冲/.test(seen), '干刷时提示先冲透', seen || '没有提示');
    const deepDrop = 1 - dirtSums()[1] / dry[1]; check(deepDrop < 0.05, '第 3 张起，干刷几乎洗不掉深层脏', (deepDrop * 100).toFixed(2) + '%');
    secs(6); G.gotoLevel(1); tick(2);
  }

  section('洗到 90%：不会自动过关');
  inv.allowFinish = false;
  const save0 = JSON.stringify(stored()), coins0 = G.save.coins, p = new Player(); let doneAt = null;
  p.onShot = (b) => { if (doneAt == null && shownDone()) doneAt = b.s.clean; };
  const early = $('.cw-done'); click(early); tick(2); check(!G.state.finished, '不到 90% 时点收工位置无效', pct() + '%');
  strategies[5](p); console.log(`  一轮后 ${pct()}%  ${p.t.toFixed(0)}s`);
  washUntil(p, 0.9);
  { const S = p.s; for (let y = 20; y < S.gh - 20 && S.clean > 0.93; y++) { for (let x = 20; x < S.gw - 20; x++) S.deep[y * S.gw + x] = 0.4; window.CarpetSim.measure(S); } tick(12); }   // the first carpet comes out spotless: put a strip of dirt back to test one star
  check(p.s.clean >= 0.9, '真人洗法能洗到 90%', `${pct()}%  ${p.t.toFixed(0)}s`);
  tick(12); check(shownDone(), '到 90% 才出现收工按钮', $('.cw-done').textContent + ' 首次出现时 ' + (doneAt == null ? '-' : (doneAt * 100).toFixed(1) + '%'));
  secs(12); check(!G.state.finished && !$('.cw-cmp'), '到 90% 放着 12 秒也不自动过关', pct() + '%');
  paint(); snap('10_L1_90', 'L1 >=90%');
  click($('.cw-find')); tick(20); snap('11_hotspots', 'find dirt'); check(!!G.state.spots || !window.CarpetSim.hotspots(G.state, 5).length, '「找脏处」会圈出来', (G.state.spots ? G.state.spots.list.length : 0) + ' 处');
  secs(3); check(!G.state.spots, '圈会自己消失', '');

  section('收工：剩下的脏不替玩家清掉');
  const dirt1 = dirtSums(), items0 = G.save.coins; inv.allowFinish = true;
  const expect = G.state.clean >= 0.99 ? 3 : G.state.clean >= 0.95 ? 2 : 1;
  click($('.cw-done')); tick(1); check(G.state.finished, '点收工进入结算', ''); secs(3);
  const dirt2 = dirtSums(); check(dirt1.every((v, k) => Math.abs(v - dirt2[k]) < 1e-3 * Math.max(1, v)), '收工前后剩余的脏完全一样', dirtKeys.map((k, i) => `${k} ${dirt1[i].toFixed(1)}→${dirt2[i].toFixed(1)}`).join(' '));
  check(!!$('.cw-cmp canvas'), '出现结算卡（前后对比）', $('.cw-card h2') ? $('.cw-card h2').textContent : '没有');
  const lit = () => $$('.cw-stars svg path[fill="#ffcf4a"]').length;
  check(lit() === expect, '星数按干净度给', `${pct()}% → ${lit()} 星，应 ${expect}`);
  { const t = $('.cw-stats').textContent, shown = parseFloat((/干净度\s*([\d.]+)/.exec(t) || [])[1]); check(Math.abs(shown - G.state.clean * 100) < 0.11, '结算卡干净度属实', t); }
  if ($('.cw-cmp canvas')) { secs(3); snap('12_result', 'result', backing($('.cw-cmp canvas'))); }
  check(G.save.coins === items0, '1–2 星时还没付金币', `${items0} → ${G.save.coins}`);

  section('再洗一会儿 → 继续洗到 99%');
  if (expect < 3) {
    check(!!button('再洗一会儿'), '有「再洗一会儿」', ''); click(button('再洗一会儿')); tick(3); inv.allowFinish = false;
    check(!$('.cw-ov') && !G.state.finished && G.level === 1, '回到同一张地毯', '第 ' + G.level + ' 张');
    check(G.save.coins === items0 && stored().coins === items0 && stored().level === 1, '回来继续洗不付金币、不跳关', `存档 ${JSON.stringify({ c: stored().coins, l: stored().level })}`);
    check(Math.abs(dirtSums()[1] - dirt1[1]) < 0.01 * Math.max(1, dirt1[1]), '回来时脏没变', '');
    check(shownDone(), '回来后收工按钮还在', '');
    canvas.muted = true; washUntil(p, 0.99);
  }
  check(p.s.clean >= 0.99, '能洗到 99%', `${pct()}%  共 ${p.t.toFixed(0)}s`);
  secs(15); check(!G.state.finished && !$('.cw-cmp'), '99% 放着 15 秒也不自动过关', pct() + '%');
  for (const k of dirtKeys.concat('water', 'waterDirt', 'foam')) G.state[k].fill(0);
  secs(5); check(!G.state.finished && !$('.cw-cmp') && pct() >= 99.9, '100% 也不自动过关', pct() + '%');
  paint(); snap('13_L1_clean', 'L1 100%');
  const before = G.save.coins; inv.allowFinish = true; click($('.cw-done')); secs(3);
  const paid = +(/\+(\d+)/.exec($('.cw-stats').textContent) || [])[1];
  check(lit() === 3, '99% 以上三颗星', lit() + ' 星');
  check(!button('再洗一会儿'), '三星后没有「再洗一会儿」', '');
  const nextBtn = button('下一张地毯'); click(nextBtn); click(nextBtn); tick(3); inv.allowFinish = false;
  check(G.save.coins === before + paid, '金币只付一次', `${before} + ${paid} → ${G.save.coins}（连点两下）`);
  check(G.level === 2 && G.state.level === 2 && G.state.clean < 0.02, '进入第 2 张，全新的脏地毯', `第 ${G.level} 张 ${pct()}%`);
  check(stored().coins === G.save.coins && stored().level === 2 && stored().best['1'] === 3 && stored().cleaned === 1, '存档写对了', JSON.stringify(stored()));
  check(save0 !== JSON.stringify(stored()), '存档有更新', '');

  section('升级、收藏、静音');
  {
    G.save.coins = 1000; const S = G.state; let R0 = null;
    const [up, book] = [$$('.cw-side')[0], $$('.cw-side')[1]];
    up.click(); tick(1); const rows = $$('.cw-ov .cw-row .cw-btn'); check(rows.length === 3, '升级页有三种工具', '');
    const b4 = JSON.stringify(G.save.up); rows[0].click(); rows[0].click(); tick(1);
    check(G.save.up.squeegee >= 1 && G.save.coins < 1000, '能买升级', `${b4} → ${JSON.stringify(G.save.up)} 剩 ${G.save.coins}`);
    check(stored().up.squeegee === G.save.up.squeegee && stored().coins === G.save.coins, '升级存档', '');
    button('返回').click(); tick(1); check(!$('.cw-ov'), '升级页能关', '');
    G.setTool('squeegee'); pev('pointerdown', cssX(60), cssY(60)); tick(1); pev('pointermove', cssX(60), cssY(80)); tick(1); R0 = S.blade.half * L().sx; pev('pointerup', cssX(60), cssY(80)); tick(1);
    check(Math.abs(R0 - window.CarpetSim.toolSizes(G.save.up).blade) < 1, '刮板真的变宽了', R0.toFixed(1) + ' css px');
    G.save.coins = 0; up.click(); tick(1); check($$('.cw-ov .cw-row .cw-btn').every(b => b.disabled), '没钱时不能买', ''); button('返回').click(); tick(1);
    book.click(); tick(1); check(/洗净地毯 1 张/.test($('.cw-ov').textContent), '收藏册', $('.cw-ov p').textContent); check($$('.cw-cell').length === 9, '收藏册九格', ''); button('返回').click(); tick(1);
    const m = $('.cw-ibtn'); m.click(); tick(1); check(G.save.muted && stored().muted, '静音开关', ''); m.click(); tick(1); check(!G.save.muted, '取消静音', '');
  }

  section('转屏 / 改尺寸');
  {
    const S = G.state; G.setTool('spray'); pev('pointerdown', cssX(80), cssY(80)); tick(10);
    window.innerWidth = 360; window.innerHeight = 640; window.dispatchEvent(new Event('resize')); tick(3); pev('pointerup', cssX(80), cssY(80)); tick(2);
    check(G.state === S && S.clean >= 0, '改尺寸不丢进度', ''); check(L().cx >= 0 && L().cx + L().cw <= 360 && L().cy + L().ch <= 640, '地毯还在屏幕里', JSON.stringify(L()));
    const at = [120.5, 200.5], b = S.soak.slice(); pev('pointerdown', cssX(at[0]), cssY(at[1])); tick(6); pev('pointerup', cssX(at[0]), cssY(at[1]));
    const c = centre(b, S.soak); check(Math.hypot(c[0] - at[0], c[1] - at[1]) < 1.5, '改尺寸后触点仍准', `偏差 ${(c[0] - at[0]).toFixed(2)},${(c[1] - at[1]).toFixed(2)}`);
    snap('14_resized', 'resized 360x640');
  }
  check(inv.autoFinish === 0, '全程没有一帧自动过关', inv.autoFinish + ' 帧'); check(inv.doneEarly === 0, '低于 90% 时从不显示收工', inv.doneEarly + ' 帧'); check(inv.bad === 0, '干净度始终在 0–1', inv.bad + ' 帧');
  check(Object.values(audioLog).every(l => !l.nan), '声音参数没有 NaN', Object.entries(audioLog).map(([k, l]) => `${k}×${l.n}`).join(' '));
  check(['spray', 'scrub', 'squeegee', 'section', 'drain', 'reveal', 'win'].every(k => audioLog[k] && audioLog[k].n), '各种声音都触发过', '');
}
function washUntil(p, target) { const mem = {}; let last = 0; for (let k = 0; k < 40 && p.s.clean < target && p.t < 600; k++) { strategies.round(p, mem); mem.stuck = p.s.clean - last < 0.002; last = p.s.clean; } }

// ================================================================ 3. pictures of every round
if (want('wash')) {
  section(`第 ${STAGE_LEVEL} 关逐轮画面`);
  const u = Math.min(4, Math.floor((STAGE_LEVEL - 1) / 4));
  open({ level: STAGE_LEVEL, tut: true, tut2: true, up: { squeegee: u, spray: u, brush: u } });
  const pr = window.CarpetSim.params(STAGE_LEVEL), card = $('.cw-ov');
  check(!card, '新的脏东西不弹窗', ''); check(!!hintText() === (!!pr.oil || !!pr.crust), '第一次遇到油渍/泥块有一行提示', hintText());
  inv.allowFinish = false; inv.autoFinish = 0;
  const S = G.state, p = new Player(); let k = 0;
  const shot = (l) => { paint(); snap(`stage_L${STAGE_LEVEL}_${String(k++).padStart(2, '0')}_${l}`, `L${STAGE_LEVEL} ${l} ${pct()}%`); canvas.muted = true; };
  shot('start');
  // one picture in the middle of each kind of stroke, tool visible
  const mid = (tool, sec) => { const t0 = p.t; let done = false; p.onShot = () => { if (!done && ptr.down && G.tool === tool && p.t - t0 > sec) { done = true; shot(tool + '_mid'); } }; };
  p.beginRound(); mid('spray', 4); p.sprayAll(); shot('r1_sprayed'); mid('brush', 6); p.brushAll(2); shot('r1_brushed'); mid('spray', 4); p.sprayAll(); shot('r1_rinsed'); mid('squeegee', 2.2); p.squeegeeAll(); p.onShot = null; p.endRound(); shot('r1_scraped');
  let r = 1; while (S.wash < (S.hid.length ? 0.97 : 0.99) && p.t < 480 && r < 12) { r++; strategies.round(p, {}); shot('r' + r); }
  console.log('  ' + p.log.map(l => `轮${l.round} ${(l.clean * 100).toFixed(1)}% 水黑度${l.dark.toFixed(2)} ${l.t.toFixed(0)}s`).join(' | '));
  if (S.hid.length) {
    check(S.wash >= 0.97, `第${STAGE_LEVEL}关能洗到没有普通的脏`, (S.wash * 100).toFixed(1) + '%'); check(S.clean <= 0.9401, '藏渍没找时最多 94%', pct() + '%');
    p.hunt(); shot('hunted'); check(S.hid.every(h => h.found), '藏渍放大后都能搓掉', `${S.hid.length} 处`);
  }
  check(S.clean >= 0.99, `第${STAGE_LEVEL}关能洗到 99%`, `${pct()}%  ${p.t.toFixed(0)}s  ${r} 轮`); check(inv.autoFinish === 0, '没有自动过关', '');
  check(p.log.length < 2 || p.log[p.log.length - 1].dark < p.log[0].dark * 0.6, '刮出的水越来越清', p.log.map(l => l.dark.toFixed(2)).join(' → '));
  inv.allowFinish = true; click($('.cw-done')); secs(5); if ($('.cw-cmp canvas')) snap(`stage_L${STAGE_LEVEL}_${String(k++).padStart(2, '0')}_result`, `L${STAGE_LEVEL} result`, backing($('.cw-cmp canvas')));
  canvas.muted = false; inv.allowFinish = false;
}

// ================================================================ 4. old save + frame cost
if (want('save')) {
  section('第一版的旧存档');
  const old = { level: 7, coins: 312, up: { squeegee: 2, spray: 1, brush: 0 }, best: { 1: 3 }, items: { coin: 2 }, tut: true, muted: false, cleaned: 6 };
  open(old); const s = G.save;
  check(G.level === 7 && s.level === 7, '关卡保留', '第 ' + G.level + ' 张');
  for (const k in old) check(JSON.stringify(s[k]) === JSON.stringify(old[k]), '保留 ' + k, JSON.stringify(s[k]));
  check(!$('.cw-ov'), '旧存档打开没有弹窗', '');
  { const at = [80.5, 100.5], b = G.state.soak.slice(); G.setTool('spray'); pev('pointerdown', cssX(at[0]), cssY(at[1])); tick(10); pev('pointerup', cssX(at[0]), cssY(at[1])); tick(1); check(centre(b, G.state.soak)[2] > 0, '旧存档能接着洗', ''); }
  for (const k in old) check(JSON.stringify(stored()[k]) === JSON.stringify(old[k]), '写回后仍保留 ' + k, JSON.stringify(stored()[k]));
  for (const [name, bad] of [['坏 JSON', '{oops'], ['null', 'null'], ['乱类型', '{"level":"x","coins":-5,"up":null,"best":3}']]) {
    createWindow({ storage: { [KEY]: bad }, onError: (e, w) => oops('exception in ' + w, e) }); for (const f of FILES) loadScript(path.join(ROOT, 'src/' + f + '.js'));
    try { window.CarpetGame.start(document.getElementById('app')); G = window.CarpetGame.debug; canvas = $('.cw-canvas'); tick(2); check(G.level === 1 && G.save.coins === 0, `存档是${name}也能开`, ''); } catch (e) { oops('坏存档 ' + name, e); }
  }

  section('每帧耗时（node，仅供参考）');
  open({ level: 8, tut: true, tut2: true, seen: { oil: true, crust: true } });
  const t = () => Number(process.hrtime.bigint()) / 1e6;
  for (const tool of ['spray', 'brush', 'squeegee']) {
    canvas.muted = true; G.setTool(tool); pev('pointerdown', cssX(40), cssY(60)); let worst = 0; const t0 = t();
    for (let k = 0; k < 120; k++) { pev('pointermove', cssX(G.state.gw / 2 + G.state.gw * 0.4 * Math.sin(k / 9)), cssY(60 + k * 1.5)); const a = t(); tick(1); worst = Math.max(worst, t() - a); }
    const per = (t() - t0) / 120; pev('pointerup', cssX(40), cssY(60)); tick(1);
    console.log(`  ${tool.padEnd(8)} 平均 ${per.toFixed(1)} ms  最慢 ${worst.toFixed(1)} ms（计算 + 叠层，不含贴到主画布）`);
    check(per < 12, `${tool} 每帧计算 < 12 ms`, per.toFixed(1) + ' ms');
  }
}

// ---------------------------------------------------------------- helpers for the zoom and speck parts
const SEEN = { soak: true, rinse: true, oil: true, crust: true, hidden: true, hid: true, zoom: true };
const at0 = (level, more) => Object.assign({ level, tut: true, tut2: true, seen: SEEN }, more);
const CELLS = ['surf', 'deep', 'stain', 'crust', 'loose', 'foam', 'soak', 'soft', 'water', 'waterDirt'];
const grab = () => CELLS.map(k => G.state[k].slice());
const changed = (a) => CELLS.filter((k, q) => { const b = G.state[k]; for (let i = 0; i < b.length; i++) if (a[q][i] !== b[i]) return true; return false; });
// a spotless (but speckled) carpet; wet = as damp as a freshly squeegeed one
function wipe(wet) { const S = G.state; for (const k of [...dirtKeys, 'foam', 'soft', 'water', 'waterDirt', 'sheen', 'flash']) S[k].fill(0); S.soak.fill(wet ? 0.42 : 0); S.rowDirty.fill(1); S.dMin = 0; S.dMax = S.gh - 1; window.CarpetSim.measure(S); }
// every contact between the game and the simulation, in cells
let log = [];
function spy() {
  const A = window.CarpetSim; log = [];
  for (const k of ['spray', 'brush', 'pick']) { const f = A[k]; A[k] = (s, pts, x) => { log.push({ k, pts: pts.map(p => p.slice()), x }); return f(s, pts, x); }; }
  for (const k of ['bladeBegin', 'bladeMove']) { const f = A[k]; A[k] = (s, x, y) => { log.push({ k, pts: [[x, y]] }); return f(s, x, y); }; }
}
const TOOLS = ['spray', 'brush', 'squeegee'];
const base = () => { const z = Z(); if (z !== 1) { G.zoom(1); tick(1); } return { x: L().cx, y: L().cy, w: S0().gw * L().sx, h: S0().gh * L().sy }; };
const S0 = () => G.state;
// two fingers from (a,b) to (a2,b2) in css px; stays down with hold
function pinch(a, b, a2, b2, o) {
  o = Object.assign({ steps: 12, gap: 1, hold: false }, o);
  pev('pointerdown', a[0], a[1], 1); if (o.gap) tick(o.gap); pev('pointerdown', b[0], b[1], 2);
  if (o.begin) o.begin();
  for (let k = 1; k <= o.steps; k++) { const t = k / o.steps, m = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], A = m(a, a2), B = m(b, b2); pev('pointermove', A[0], A[1], 1); pev('pointermove', B[0], B[1], 2); tick(1); if (o.each) o.each(A, B); }
  if (!o.hold) lift(a2, b2);
}
function lift(a, b) { pev('pointerup', a[0], a[1], 1); tick(1); pev('pointerup', b[0], b[1], 2); tick(2); }
const cellAtPx = (p) => [cellX(p[0]), cellY(p[1])], away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const f2 = (a) => a.map(v => v.toFixed(2)).join(','), f1 = (v) => v.toFixed(1);

// ================================================================ 5. zooming and panning
if (want('zoom')) {
  open(at0(3)); spy(); inv.allowFinish = false; canvas.muted = true;
  const S = G.state, B = base();
  section('双指放大：以两指中点为中心');
  check(Z() === 1, '开局是 1 倍', String(Z()));
  for (const [u, v] of [[0.5, 0.5], [0.25, 0.3], [0.8, 0.75]]) {
    G.zoom(1); tick(2); const m = [B.x + B.w * u, B.y + B.h * v], c0 = cellAtPx(m); let worst = 0;
    const e = (d) => [[m[0] - d, m[1] - d * 0.6], [m[0] + d, m[1] + d * 0.6]];
    pinch(...e(20), ...e(50), { hold: true, each: () => { worst = Math.max(worst, away(cellAtPx(m), c0)); } });
    const z1 = Z(); check(Math.abs(z1 - 2.5) < 0.35, `中点(${u},${v}) 张开 2.5 倍就放大约 2.5 倍`, z1.toFixed(2));
    check(worst < 1, `中点(${u},${v}) 下的地毯点不动`, `最多偏 ${worst.toFixed(2)} 格`);
    for (let k = 1; k <= 10; k++) { const d = 50 - 2 * k, [a, b] = e(d); pev('pointermove', a[0], a[1], 1); pev('pointermove', b[0], b[1], 2); tick(1); worst = Math.max(worst, away(cellAtPx(m), c0)); }
    check(Z() < z1 && worst < 1, `中点(${u},${v}) 再捏小，点还是不动`, `${Z().toFixed(2)} 倍，偏 ${worst.toFixed(2)} 格`);
    lift(...e(30));
  }
  check(log.length === 0, '整个过程没有碰到清洗', log.length + ' 次');

  section('双指移动和倍数上下限');
  {
    G.zoom(3, S.gw / 2, S.gh / 2); tick(2);
    const a = [150, 380], b = [230, 440], a2 = [195, 330], b2 = [275, 390], c0 = cellAtPx([190, 410]);
    pinch(a, b, a2, b2); const c1 = cellAtPx([235, 360]);
    check(away(c0, c1) < 1 && Math.abs(Z() - 3) < 0.05, '两指一起移动，地毯跟着走，倍数不变', `偏 ${away(c0, c1).toFixed(2)} 格，${Z().toFixed(2)} 倍`);
    for (const [dx, dy] of [[900, 0], [-900, 0], [0, 1500], [0, -1500]]) { pinch(a, b, [a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy]); const c = cellAtPx([B.x + B.w / 2, B.y + B.h / 2]); check(c[0] > 0 && c[1] > 0 && c[0] < S.gw && c[1] < S.gh, `用力拖 (${dx},${dy}) 也不会把地毯拖出画面`, f2(c)); }
    pinch([190, 400], [200, 400], [10, 400], [380, 400]); check(Math.abs(Z() - 4) < 1e-6, '最大 4 倍', String(Z()));
    pinch([10, 400], [380, 400], [190, 400], [200, 400]); check(Math.abs(Z() - 1) < 1e-6, '最小 1 倍', String(Z()));
    const l = L(); check(Math.abs(l.cx - B.x) < 0.01 && Math.abs(l.cy - B.y) < 0.01 && Math.abs(l.sx * S.gw - B.w) < 0.01, '回到 1 倍后地毯正好在原位', `${l.cx},${l.cy}`);
    pinch(a, b, [a[0] + 60, a[1] + 60], [b[0] + 60, b[1] + 60]); secs(0.4); check(Math.abs(L().cx - B.x) < 0.5 && Math.abs(L().cy - B.y) < 0.5, '1 倍时两指移动不会把地毯挪走', `${L().cx},${L().cy}`);
    G.zoom(9, 10, 10); check(Z() === 4, 'debug.zoom 也有上限', String(Z())); G.zoom(0.2); check(Z() === 1, 'debug.zoom 也有下限', String(Z())); tick(2);
  }

  section('放大手势不洗地毯');
  for (const z of [1, 3]) for (const t of TOOLS) {
    G.zoom(z, S.gw / 2, S.gh / 2); G.setTool(t); tick(3); log.length = 0; const b4 = grab();
    // the first finger may slide a little before the second one lands 4 frames (67 ms) later
    pev('pointerdown', 160, 380, 1); tick(1); pev('pointermove', 161, 381, 1); tick(1); pev('pointermove', 162, 381, 1); tick(2);
    pev('pointerdown', 230, 440, 2); for (let k = 1; k < 20; k++) { pev('pointermove', 162 - 4 * k, 381 - 3 * k, 1); pev('pointermove', 230 + 4 * k, 440 + 3 * k, 2); tick(1); }
    lift([86, 324], [306, 497]); tick(5);
    const c = changed(b4); check(!c.length && !S.blade.active, `${z} 倍、${t}：67 毫秒内落下第二指，脏和水完全没变`, c.join(' ') || log.length + ' 次接触');
  }
  for (const t of TOOLS) {
    G.zoom(1); G.setTool(t); wipe(true); S.water.fill(0.5); S.waterDirt.fill(0.3); tick(2); log.length = 0;
    pev('pointerdown', 120, 260, 1); for (let k = 1; k <= 20; k++) { pev('pointermove', 120 + 3 * k, 260 + 4 * k, 1); tick(1); }
    check(log.length > 0, `${t}：先正常洗着`, log.length + ' 次');
    pev('pointerdown', 300, 500, 2); log.length = 0; const ended = !S.blade.active;
    for (let k = 1; k <= 10; k++) { pev('pointermove', 180 + 3 * k, 340 + 4 * k, 1); pev('pointermove', 300 + 2 * k, 500, 2); tick(1); }
    check(log.length === 0 && ended, `${t}：第二指落下，这一下就结束，之后移动不洗`, log.map(l => l.k).join(' '));
    pev('pointerup', 320, 500, 2); tick(2); for (let k = 1; k <= 8; k++) { pev('pointermove', 210 - 4 * k, 380, 1); tick(1); }
    check(log.length === 0, `${t}：抬起第二指，剩下的第一指不洗`, log.map(l => l.k).join(' '));
    pev('pointerup', 178, 380, 1); tick(2);
    pev('pointerdown', 150, 300, 1); pev('pointerdown', 250, 420, 2); tick(2); pev('pointerup', 150, 300, 1); tick(1); for (let k = 1; k <= 8; k++) { pev('pointermove', 250 - 4 * k, 420, 2); tick(1); }
    check(log.length === 0, `${t}：先抬第一指，剩下的第二指也不洗`, log.map(l => l.k).join(' '));
    pev('pointercancel', 218, 420, 2); tick(2); log.length = 0;
    G.zoom(1); pev('pointerdown', 150, 300, 7); for (let k = 1; k <= 10; k++) { pev('pointermove', 150 + 4 * k, 300, 7); tick(1); } pev('pointerup', 190, 300, 7); tick(1);
    check(log.length > 0 && away(log[log.length - 1].pts.slice(-1)[0], cellAtPx([190, 300])) < 0.6, `${t}：手指全抬起后又能洗`, log.length + ' 次');
  }

  section('单指快速划过，一点路程都不丢');
  for (const t of TOOLS) for (const [name, n, step] of [['50 毫秒的一划', 3, 40], ['一帧内的一划', 0, 0], ['半秒的一划', 30, 5]]) {
    G.zoom(1); G.setTool(t); tick(3); log.length = 0;
    const p0 = [80, 300], p1 = n ? [80 + n * step, 300] : [160, 300];
    pev('pointerdown', p0[0], p0[1], 1);
    if (n) for (let k = 1; k <= n; k++) { pev('pointermove', 80 + k * step, 300, 1); tick(1); } else pev('pointermove', p1[0], p1[1], 1);
    pev('pointerup', p1[0], p1[1], 1); tick(1);
    let len = 0; const all = log.filter(l => l.k !== 'pick'), xs = []; let last = null;
    for (const l of all) { for (const p of l.pts) { if (last && l.k !== 'bladeBegin') len += away(p, last); last = p; xs.push(p[0]); } }
    const wantLen = (p1[0] - p0[0]) / L().sx, a = Math.min(...xs), b = Math.max(...xs);
    check(all.length && Math.abs(a - cellX(p0[0])) < 0.5 && Math.abs(b - cellX(p1[0])) < 0.5 && Math.abs(len - wantLen) < 1, `${t}：${name}`, all.length ? `走了 ${f1(len)} / ${f1(wantLen)} 格，从 ${f1(a)} 到 ${f1(b)}` : '一下都没洗到');
  }
  for (const [t, k] of [['spray', 'soak'], ['brush', 'foam']]) {      // and the path really has an effect
    G.setTool(t); wipe(); S.surf.fill(0.5); tick(2); const p = [100, 400], q = [220, 400];
    pev('pointerdown', p[0], p[1], 1); tick(1); pev('pointermove', 160, 400, 1); tick(1); pev('pointermove', q[0], q[1], 1); pev('pointerup', q[0], q[1], 1); tick(1);
    const v = [p, [160, 400], q].map(c => S[k][(cellY(c[1]) | 0) * S.gw + (cellX(c[0]) | 0)]); check(v.every(x => x > 0.02), `${t}：33 毫秒的一划，起点、中间、终点都有效果`, k + ' ' + f2(v));
    wipe(); S.surf.fill(0.5); tick(1); pev('pointerdown', p[0], p[1], 1); tick(2); pev('pointerup', p[0], p[1], 1); tick(2);
    const one = S[k][(cellY(p[1]) | 0) * S.gw + (cellX(p[0]) | 0)]; check(one > 0, `${t}：轻点一下（33 毫秒）也有效果`, k + ' ' + one.toFixed(3));
  }

  section('放大后落点仍正好在手指下');
  for (const z of [1, 2, 4]) for (const [u, v] of z === 1 ? [[0.5, 0.5]] : [[0.5, 0.5], [0.3, 0.25], [0.72, 0.8]]) {
    G.zoom(z, S.gw * u, S.gh * v); tick(2); let bad = [], worst = { spray: 0, brush: 0, squeegee: 0, call: 0 };
    check(Math.abs(Z() - z) < 1e-6, `放大到 ${z} 倍 (${u},${v})`, '');
    for (const [fu, fv] of [[0.5, 0.5], [0.3, 0.35], [0.7, 0.65]]) {
      const m = [B.x + B.w * fu, B.y + B.h * fv], at = cellAtPx(m); if (at[0] < 26 || at[1] < 26 || at[0] > S.gw - 26 || at[1] > S.gh - 26) { bad.push('测试点太靠边 ' + f2(at)); continue; }
      const note = (k, c) => { const d = away(c, at); worst[k] = Math.max(worst[k], Number.isFinite(d) ? d : 99); };
      wipe(); G.setTool('spray'); log.length = 0; let b4 = S.soak.slice(); pev('pointerdown', m[0], m[1]); tick(12); pev('pointerup', m[0], m[1]); tick(1); note('spray', centre(b4, S.soak)); note('call', log[log.length - 1].pts.slice(-1)[0]);
      wipe(true); S.soak.fill(1); G.setTool('brush'); log.length = 0; b4 = S.foam.slice(); pev('pointerdown', m[0], m[1]); let tip = 0;
      for (let k = 1; k <= 48; k++) { const x = m[0] + 3 * L().sx * Math.sin(k * Math.PI / 6); pev('pointermove', x, m[1]); tick(1); const l = log[log.length - 1]; if (k > 6) tip = Math.max(tip, l ? away(l.pts.slice(-1)[0], cellAtPx([x, m[1]])) : 99); }
      pev('pointerup', m[0], m[1]); tick(1); const c = centre(b4, S.foam); if (c[2] > 0) note('brush', c); worst.call = Math.max(worst.call, tip);
      G.setTool('squeegee'); const m0 = [m[0], m[1] - 40]; pev('pointerdown', m0[0], m0[1]); tick(6); pev('pointermove', m[0], m[1]); tick(2); note('squeegee', [S.blade.x, S.blade.y]); pev('pointerup', m[0], m[1]); tick(1);
    }
    check(!bad.length && worst.spray < 1 && worst.brush < 1.2 && worst.squeegee < 0.6 && worst.call < 0.3, `${z} 倍 (${u},${v})：喷枪、刷子、刮板都在触点上`, Object.entries(worst).map(([k, d]) => k + ' ' + d.toFixed(2)).join('  ') + ' 格 ' + bad.join());
  }
  { // same strength per finger travel? just show what a zoomed tool looks like, and keep a picture
    G.zoom(3, S.gw * 0.5, S.gh * 0.5); wipe(true); for (const t of TOOLS) { G.setTool(t); pev('pointerdown', 195, 380); tick(6); for (let k = 1; k <= 12; k++) { pev('pointermove', 195 + 20 * Math.sin(k / 2), 380 + k); tick(1); } canvas.muted = false; snap('zoom3_' + t, 'zoom 3 ' + t); canvas.muted = true; pev('pointerup', 195, 392); tick(2); }
  }

  section('放大时改尺寸');
  {
    G.zoom(3, S.gw * 0.3, S.gh * 0.7); tick(2); window.innerWidth = 360; window.innerHeight = 640; window.dispatchEvent(new Event('resize')); tick(3);
    const m = [180, 300], at = cellAtPx(m); wipe(); G.setTool('spray'); const b4 = S.soak.slice(); pev('pointerdown', m[0], m[1]); tick(12); pev('pointerup', m[0], m[1]); tick(1);
    const c = centre(b4, S.soak); check(away(c, at) < 1.2, '改尺寸后触点仍准', `${Z().toFixed(2)} 倍，偏 ${away(c, at).toFixed(2)} 格`);
    window.innerWidth = 390; window.innerHeight = 844; window.dispatchEvent(new Event('resize')); tick(3); G.zoom(1); tick(2);
    check(Math.abs(L().cx - B.x) < 1 && Math.abs(L().cy - B.y) < 1, '改回来以后位置一样', `${L().cx},${L().cy} / ${B.x},${B.y}`);
  }

  section('放大按钮');
  {
    const b = zoomButton(); check(!!b, '有放大按钮', b ? (b.textContent || b.getAttribute('aria-label')) : '');
    if (b) { click(b); secs(1); const z = Z(); check(z > 1.4 && z <= 4, '点一下放大', z.toFixed(2)); click(b); secs(1); check(Z() === 1, '再点一下还原', String(Z())); G.zoom(3, 50, 50); tick(1); click(b); secs(1); check(Z() === 1, '双指放大后，按钮用来还原', String(Z())); }
  }

  section('换地毯、收工都回到 1 倍；结算图是整张地毯');
  {
    const result = (z) => { G.gotoLevel(3); tick(2); wipe(true); tick(8); if (z > 1) { G.zoom(z, S0().gw * 0.2, S0().gh * 0.2); tick(2); check(Z() === z, '收工前是放大的', ''); } inv.allowFinish = true; click($('.cw-done')); secs(1.2); const zz = Z(); secs(3.8); const c = $('.cw-cmp canvas'), b = c && backing(c); return b && { z: zz, w: b.width, h: b.height, d: b.getContext('2d').getImageData(0, 0, b.width, b.height).data.slice(), b }; };
    const a = result(1), b = result(3); check(!!a && !!b, '两次都出现结算卡', '');
    if (a && b) {
      check(b.z === 1, '收工后回到 1 倍', String(b.z)); let d = 0; for (let i = 0; i < a.d.length; i++) d += Math.abs(a.d[i] - b.d[i]); d /= a.d.length;
      check(a.w === b.w && a.h === b.h && d < 1.5, '放大时收工，结算图和不放大时一样', `平均差 ${d.toFixed(2)}`); snap('zoom_result', 'zoomed finish', b.b);
    }
    click(button('下一张地毯')); tick(3); check(G.level === 4 && Z() === 1, '下一张从 1 倍开始', `第 ${G.level} 张 ${Z()} 倍`);
    inv.allowFinish = false; G.zoom(3, 50, 50); tick(2); G.gotoLevel(5); tick(2); check(Z() === 1, '直接换地毯也回到 1 倍', String(Z()));
    check(Math.abs(L().cx - B.x) < 1, '新地毯在原位', '');
  }

  section('电脑：滚轮、右键、空格');
  {
    open(at0(3), [1280, 800], ['pointer:fine', 'pointer: fine', 'hover: hover']); spy(); canvas.muted = true; const S = G.state, B = base();
    const wheel = (x, y, dy, o) => { const e = new WheelEvent('wheel', Object.assign({ clientX: x, clientY: y, deltaY: dy, bubbles: true, cancelable: true }, o)); canvas.dispatchEvent(e); return e; };
    const mouse = (type, x, y, o) => pev(type, x, y, 1, Object.assign({ pointerType: 'mouse' }, o));
    const m = [B.x + B.w * 0.35, B.y + B.h * 0.6], c0 = cellAtPx(m); let e, worst = 0;
    const trail = []; for (let k = 0; k < 4; k++) { e = wheel(m[0], m[1], -100); for (let j = 0; j < 12; j++) { tick(1); worst = Math.max(worst, away(cellAtPx(m), c0)); } trail.push(`${Z().toFixed(2)}倍:${away(cellAtPx(m), c0).toFixed(1)}`); } const z1 = Z();
    check(z1 > 1.2, '滚轮往上放大', z1.toFixed(2)); check(worst < 1, '滚轮以光标为中心', `最多偏 ${worst.toFixed(2)} 格  ${trail.join(' ')}`); check(e.defaultPrevented, '滚轮不会带动网页滚动', '');
    for (let k = 0; k < 40; k++) { wheel(m[0], m[1], -100); tick(1); } secs(0.4); check(Z() === 4 && away(cellAtPx(m), c0) < 1, '滚到头是 4 倍，光标下的点没变', `${Z()} 倍，偏 ${away(cellAtPx(m), c0).toFixed(2)} 格`);
    log.length = 0; const p = [B.x + B.w * 0.5, B.y + B.h * 0.5], q = [p[0] + 45, p[1] + 30];
    let c = cellAtPx(p), b4 = grab(); mouse('pointerdown', p[0], p[1], { button: 2, buttons: 2 }); for (let k = 1; k <= 6; k++) { mouse('pointermove', p[0] + 7.5 * k, p[1] + 5 * k, { buttons: 2 }); tick(1); } mouse('pointerup', q[0], q[1], { button: 2 }); tick(6);
    check(away(cellAtPx(q), c) < 1, '右键拖动，地毯跟着走', `偏 ${away(cellAtPx(q), c).toFixed(2)} 格`); check(!log.length && !changed(b4).length, '右键不洗', log.length + ' 次');
    const key = (t) => { const e = new KeyboardEvent(t, { key: ' ', code: 'Space', bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e; };
    c = cellAtPx(p); b4 = grab(); key('keydown'); mouse('pointerdown', p[0], p[1]); for (let k = 1; k <= 6; k++) { mouse('pointermove', p[0] + 7.5 * k, p[1] + 5 * k); tick(1); } mouse('pointerup', q[0], q[1]); tick(6); key('keyup');
    check(away(cellAtPx(q), c) < 1, '按住空格拖动，地毯跟着走', `偏 ${away(cellAtPx(q), c).toFixed(2)} 格`); check(!log.length && !changed(b4).length, '按住空格不洗', log.length + ' 次');
    mouse('pointerdown', p[0], p[1]); tick(10); mouse('pointerup', p[0], p[1]); tick(2); check(log.length > 0, '松开空格，左键又能洗', log.length + ' 次');
    for (let k = 0; k < 60; k++) { wheel(m[0], m[1], 100); tick(1); } secs(0.4); check(Z() === 1 && Math.abs(L().cx - B.x) < 0.01, '滚回 1 倍在原位', String(Z()));
  }
  check(inv.autoFinish === 0 && inv.bad === 0, '没有自动过关', '');
}
function zoomButton() { return $('.cw-zoom') || $$('button').find(b => /放大/.test(b.textContent + (b.getAttribute('aria-label') || '') + (b.title || ''))) || null; }

// ================================================================ 6. hidden specks
if (want('hidden')) {
  const Sim = () => window.CarpetSim, unfound = () => S0().hid.filter(h => !h.found), starsOn = () => ((/★+/.exec($('.cw-done').textContent) || [''])[0]).length;
  const lit = () => $$('.cw-stars svg path[fill="#ffcf4a"]').length, find = () => $('.cw-find');
  const rubAt = (x, y, sec) => { pev('pointerdown', cssX(x - 3), cssY(y)); let n = 0; for (let k = 0; k < sec * 60; k++) { pev('pointermove', cssX(x + 3 * Math.sin(k / 5)), cssY(y)); tick(1); n++; } pev('pointerup', cssX(x), cssY(y)); tick(2); return n; };
  const side = (h) => h.x + 15 < S0().gw - 8 ? h.x + 15 : h.x - 15;
  open(at0(1)); inv.allowFinish = false; inv.autoFinish = 0;

  section('哪几张有藏渍');
  for (const lv of [1, 2, 3, 4, 5, 6, 7, 8, 12, 20, 30]) {
    G.gotoLevel(lv); tick(1); const S = G.state, n = Sim().params(lv).hidden;
    check(S.hid.length === n && (lv < 5) === (n === 0) && n <= 6, `第${lv}关 ${n} 处藏渍`, String(S.hid.length));
    if (n) check(S.hid.every(h => S.mask[(h.y | 0) * S.gw + (h.x | 0)] === 1 && h.x > 6 && h.y > 6 && h.x < S.gw - 6 && h.y < S.gh - 6), `第${lv}关 藏渍都在地毯上，够得着`, '');
  }

  section('全洗干净、一处都没找：最多 94%，一颗星');
  G.gotoLevel(8); tick(2); let S = G.state; const n8 = S.hid.length, p = new Player(); canvas.muted = true;
  wipe(true); tick(20);
  check(pct() <= 94 && pct() >= 90, '干净度封在 94%', pct() + '%'); check(shownDone() && starsOn() === 1, '能收工，一颗星', $('.cw-done').textContent);
  check(new RegExp('0\\s*/\\s*' + n8 + '$').test(counter()), '有藏渍计数', counter() || '没有');
  secs(15); check(!S.finished && !$('.cw-cmp'), '放 15 秒也不自动收工', pct() + '%');

  section('不放大：普通刷子洗不掉，会提示太小');
  {
    const h = unfound()[0]; G.setTool('brush'); let seen = '';
    pev('pointerdown', cssX(h.x - 3), cssY(h.y)); for (let k = 0; k < 600; k++) { pev('pointermove', cssX(h.x + 3 * Math.sin(k / 5)), cssY(h.y)); tick(1); if (/太小|放大/.test(hintText()) && !seen) seen = hintText() + ` ${(k / 60).toFixed(1)}s`; } pev('pointerup', cssX(h.x), cssY(h.y)); tick(2);
    check(!h.found && h.p === 0, '1 倍时搓 10 秒也搓不掉', 'p=' + h.p); check(/太小/.test(seen), '提示「太小」', seen || '没有提示');
    for (const t of ['spray', 'squeegee']) { G.zoom(3, h.x, h.y); G.setTool(t); rubAt(h.x, h.y, 2); check(!h.found && h.p === 0, `放大后用 ${t} 也洗不掉`, 'p=' + h.p); }
    G.zoom(3, h.x, h.y); G.setTool('brush'); rubAt(side(h), h.y, 3); check(!h.found && h.p === 0, '放大后在旁边 15 格搓，搓不掉', 'p=' + h.p); G.zoom(1); tick(2); wipe(true); tick(10);
  }

  section('放大后用小刷头：搓一两秒就掉，金币只给一次');
  G.gotoLevel(6); tick(2); S = G.state; p.attach(S, 5); p.tool = G.tool; S.items.length = 0; wipe(true); tick(10);
  {
    const coins0 = G.save.coins, n = S.hid.length, h = S.hid[0]; check(n === 2, '第 6 关有 2 处', String(n)); const c0 = counter();
    p.pickAt(h); tick(12); check(h.found && p.rubbed < 2.2, '小刷头搓掉第一处', p.rubbed.toFixed(2) + ' 秒');
    check(G.save.coins === coins0 + 5 && stored().coins === coins0 + 5, '+5 金币，已存档', `${coins0} → ${G.save.coins}，存档 ${stored().coins}`);
    check(/1\s*\/\s*2$/.test(counter()), '计数变了', `${c0} → ${counter()}`);
    check(pct() >= 95 && pct() < 99 && starsOn() === 2, '找到一半：两颗星', `${pct()}% ${$('.cw-done').textContent}`);
    for (const n of [3, 4, 5, 6]) { const c = window.CarpetSim, t = { ...S, sec: [], total0: 1, hid: Array.from({ length: n }, (_, k) => ({ found: k < Math.ceil(n / 2) - 1 })) }; c.measure(t); check(t.clean < 0.95 && t.clean >= 0.94, `${n} 处里不到一半：还是一颗星`, (t.clean * 100).toFixed(1) + '%'); }
    G.zoom(3, h.x, h.y); G.setTool('brush'); rubAt(h.x, h.y, 3); G.zoom(1); tick(12); check(G.save.coins === coins0 + 5, '同一处再搓不再给', String(G.save.coins)); wipe(true); tick(10);
    p.pickAt(S.hid[1]); tick(12); wipe(true); tick(12); check(S.hid[1].found && G.save.coins === coins0 + 10, '第二处也 +5', String(G.save.coins));
    check(pct() >= 99 && starsOn() === 3, '全找到：三颗星', `${pct()}% ${$('.cw-done').textContent}`); secs(10); check(!S.finished, '找全了也不自动收工', '');
    inv.allowFinish = true; const b4 = G.save.coins; click($('.cw-done')); secs(3); const paid = +(/\+(\d+)/.exec($('.cw-stats').textContent) || [])[1]; check(lit() === 3, '结算三颗星', lit() + ' 星'); check(G.save.coins === b4 + paid, '结算金币没有重复算藏渍', `${b4} + ${paid} → ${G.save.coins}`);
    click(button('下一张地毯')); tick(3); inv.allowFinish = false; check(G.level === 7, '进入下一张', '');
  }

  section('找脏处：90% 前不限，之后 3 次（第 12 张起 2 次）');
  for (const [lv, uses] of [[8, 3], [12, 2], [20, 2]]) {
    G.gotoLevel(lv); tick(2); S = G.state; wipe(true); for (let i = 0; i < S.n; i++) S.deep[i] = S.deep0[i] * 0.2; tick(12);
    const c = S.clean; let shown = 0; for (let k = 0; k < 6; k++) { click(find()); tick(3); if (S.spots && S.spots.list.length) shown++; secs(3); }
    check(c > 0.6 && c < 0.9 && shown === 6, `第${lv}关 不到 90% 时点 6 次都有圈`, `${(c * 100).toFixed(0)}%，${shown} 次`);
    wipe(true); tick(12); let ok = 0; const left0 = G.findLeft, label0 = find().textContent, grey0 = isGrey(find());
    for (let k = 0; k < uses; k++) { click(find()); tick(3); const q = S.spots && S.spots.hid; if (q) { ok++; const d = Math.min(...unfound().map(u => away([u.x, u.y], [q.x, q.y]))); check(d + 2 < q.r && d > 5, `第${lv}关 第 ${k + 1} 次：藏渍在圈里，但不在正中`, `圈半径 ${f1(q.r)} 离中心 ${f1(d)} 格`); }
      if (k === 0 && lv === 8) { tick(20); canvas.muted = false; snap('hunt_ring', 'find ring'); canvas.muted = true; } secs(6.5); }
    check(ok === uses && !grey0 && left0 === uses && G.findLeft === 0, `第${lv}关 到 90% 后能用 ${uses} 次`, `${ok} 次  ${label0} → ${find().textContent}`);
    tick(12); check(isGrey(find()), `第${lv}关 用完后按钮变灰`, find().className + (find().disabled ? ' disabled' : ''));
    $('.cw-hint').classList.remove('show'); click(find()); tick(3); check(!S.spots, `第${lv}关 用完再点没有圈`, ''); check(hintText().length > 0, `第${lv}关 用完再点有一句话`, hintText() || '没有');
    // specks on top of dirt that is still there: below 90 % again, so free again
    for (let i = 0; i < S.n; i++) S.deep[i] = S.deep0[i] * 0.2; tick(12); G.zoom(1); click(find()); tick(3); check(!!S.spots, `第${lv}关 又低于 90% 时还能找普通的脏`, pct() + '%'); secs(3);
  }
  G.gotoLevel(8); tick(2); wipe(true); tick(12); check(G.findLeft === 3, '换一张地毯次数重新算', find().textContent); click(find()); tick(2); click(find()); tick(2); check(G.findLeft === 2, '连点两下只算一次', '剩 ' + G.findLeft); secs(3);

  { // every speck of every carpet up to 24, not only the first one: the ring must never point straight at it
    const bad = []; let n = 0;
    for (let lv = 5; lv <= 24; lv++) {
      G.gotoLevel(lv); wipe(true); tick(6); S = G.state;
      S.hid.forEach((h, i) => { S.hid.forEach(q => { q.found = q !== h; }); S.finds = 2; S.hinted = null;
        for (const use of [1, 2]) { S.spots = null; G.findDirt(); const q = S.spots && S.spots.hid, d = q ? away([h.x, h.y], [q.x, q.y]) : -1; n++; if (!(d > 5 && d + h.r < q.r)) bad.push(`第${lv}关#${i + 1}第${use}次 离中心 ${f1(d)}`); } });
    }
    check(!bad.length, '第 5–24 关每一处：圈里有藏渍，且离圆心 5 格以上', bad.length ? `${bad.length}/${n} 个圈不合格：${bad.join('，')}` : n + ' 个圈');
  }

  section('第一次遇到藏渍的提示');
  open(at0(5, { seen: { oil: true, crust: true, soak: true, rinse: true } })); canvas.muted = true; check(!$('.cw-ov'), '不弹窗', ''); wipe(true); tick(12);
  check(/放大/.test(hintText()) && zoomButton().classList.contains('need'), '洗到 90% 时说一句，放大按钮发亮', hintText()); check(stored().seen.hid === true, '只在第一次细说', '');

  section('带着藏渍收工 → 结算有说明 → 再洗一会儿 → 找全三颗星');
  {
    G.gotoLevel(8); tick(2); S = G.state; p.attach(S, 6); p.tool = G.tool; const n = S.hid.length, coins0 = G.save.coins; S.items.length = 0; wipe(true); tick(12); inv.allowFinish = true; click($('.cw-done')); secs(3);
    check(lit() === 1, '一处没找：结算一颗星', lit() + ' 星'); const t = $('.cw-card') ? $('.cw-card').textContent : ''; check(/藏/.test(t) && t.includes(String(n)), '结算卡说明还有几处藏渍', t);
    click(button('再洗一会儿')); tick(3); inv.allowFinish = false; check(!S.finished && Z() === 1, '回来继续', '');
    for (const h of S.hid) p.pickAt(h); wipe(true); tick(12); check(unfound().length === 0 && pct() >= 99, '剩下的都找到，≥99%', pct() + '%'); check(G.save.coins === coins0 + 5 * n, `${n} 处共 +${5 * n}，没有结算金币`, `${coins0} → ${G.save.coins}`);
    inv.allowFinish = true; click($('.cw-done')); secs(3); check(lit() === 3, '三颗星', lit() + ' 星'); check(!/藏.*没|还有.*藏/.test($('.cw-card').textContent), '找全后结算卡不再说有藏渍', $('.cw-card').textContent); inv.allowFinish = false;
    check(stored().level === 9 && stored().best['8'] === 3, '存档写对了', JSON.stringify(stored()));
  }
  check(inv.autoFinish === 0, '没有一帧自动过关', inv.autoFinish + ' 帧');

  section('看得见吗：渲染出来的像素');
  visibility();
}
function counter() { const e = $$('.cw-root *').filter(x => !x.children.length && /藏渍/.test(x.textContent) && !x.closest('.cw-hint') && !x.closest('.cw-ov')); return e.map(x => x.textContent).join(' '); }
function isGrey(b) { return b.disabled || b.classList.contains('empty'); }

// CIE76 colour difference between the picture with and without each speck, on a spotless carpet
function visibility() {
  const lin = new Float64Array(256).map((_, v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const lab = (d, i) => { const r = lin[d[i]], g = lin[d[i + 1]], b = lin[d[i + 2]], x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
  const all = [], med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  const measure = (h, z, wet) => {
    wipe(wet); G.zoom(z, h.x, h.y); G.state.shines.length = 0; const q = [cssX(h.x), cssY(h.y)], r = h.r * L().sx, W = Math.ceil((r * 2.2 + 3) * 2), x0 = Math.round(q[0] * 2 - W), y0 = Math.round(q[1] * 2 - W), b = backing(canvas).getContext('2d');
    const shot = () => { G.render(); return b.getImageData(x0, y0, 2 * W, 2 * W).data; };
    const w = shot(); h.found = true; const o = shot(); h.found = false; let sum = 0, n = 0, area = 0;
    for (let y = 0; y < 2 * W; y++) for (let x = 0; x < 2 * W; x++) {
      const i = (y * 2 * W + x) * 4, a = lab(w, i), c = lab(o, i), e = Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
      if (Math.hypot(x0 + x + 0.5 - q[0] * 2, y0 + y + 0.5 - q[1] * 2) <= r * 2) { sum += e; n++; } if (e > 5) area++;
    }
    return { e: sum / n, r, area: area / 4 };
  };
  console.log('  关  花纹            藏渍  格位置      | 1 倍 ΔE 面积px² | 3 倍 ΔE 面积px² 等效半径px | 1倍/3倍 | 地毯湿着 3 倍 ΔE');
  for (const lv of arg.look ? String(arg.look).split(',').map(Number) : [5, 8, 12, 20, 30]) {   // --look=31,32: other levels
    open(at0(lv)); canvas.muted = false;
    G.state.hid.forEach((h, k) => {
      const a = measure(h, 1), b = measure(h, 3), c = measure(h, 3, true), rad = Math.sqrt(b.area / Math.PI), row = { lv, k, e1: a.e, e3: b.e, wet: c.e, ratio: a.e / b.e, rad, a1: a.area, a3: b.area }; all.push(row);
      console.log(`  ${String(lv).padStart(2)}  ${String(G.state.patternId).padEnd(14)}  ${k + 1}/${G.state.hid.length}  ${f1(h.x).padStart(5)},${f1(h.y).padStart(5)} | ${f1(a.e).padStart(6)} ${f1(a.area).padStart(7)} | ${f1(b.e).padStart(6)} ${f1(b.area).padStart(7)} ${f1(rad).padStart(8)} | ${(row.ratio * 100).toFixed(0).padStart(4)}% | ${f1(c.e)}`);
    });
    if ([5, 12, 30].includes(lv)) for (const z of [1, 3]) {       // three crops side by side
      const hs = G.state.hid.slice(0, 3), s = z === 1 ? 260 : 340, o = createCanvas(hs.length * (s + 8), s), x = o.getContext('2d');
      hs.forEach((h, k) => { wipe(true); G.zoom(z, h.x, h.y); G.render(); const px = cssX(h.x) * 2, py = cssY(h.y) * 2; x.drawImage(backing(canvas), px - s / 2, py - s / 2, s, s, k * (s + 8), 0, s, s); });
      const file = path.join(OUT, `hunt_L${String(lv).padStart(2, '0')}_z${z}.png`); fs.writeFileSync(file, o.toBuffer('image/png'));
    }
  }
  const st = (k) => { const a = all.map(r => r[k]); return `最小 ${f1(Math.min(...a))} 中位 ${f1(med(a))} 最大 ${f1(Math.max(...a))}`; };
  console.log(`  1 倍 ΔE ${st('e1')} | 3 倍 ΔE ${st('e3')} | 等效半径 ${st('rad')} | 湿着 3 倍 ΔE ${st('wet')} | 比值 最大 ${(Math.max(...all.map(r => r.ratio)) * 100).toFixed(0)}%`);
  const badOnes = (fn) => all.filter(fn).map(r => `第${r.lv}关#${r.k + 1}`).join(' ');
  check(all.every(r => r.e3 >= 15), '放大 3 倍：每处 ΔE ≥ 15', badOnes(r => !(r.e3 >= 15))); check(all.every(r => r.rad >= 5), '放大 3 倍：每处半径 ≥ 5 px', badOnes(r => !(r.rad >= 5)));
  check(all.every(r => r.ratio <= 0.45), '不放大：ΔE 不超过放大后的 45%', badOnes(r => !(r.ratio <= 0.45)));
}
if (arg.sheet) contactSheet();
console.error = cerr;
console.log(`\n${passed} 项通过，${fails.length} 项失败`); if (fails.length) console.log(fails.map(f => '  ✗ ' + f).join('\n'));
process.exit(fails.length ? 1 : 0);
