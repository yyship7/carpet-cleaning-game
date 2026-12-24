// Headless game test: test/mini_dom.js + @napi-rs/canvas, real pointer events, virtual clock.
//   NODE_PATH=... node test/run_game.js [--level=5] [--shots=1,3,5,8,12] [--sheet[=name]] [--only=shots|wash|rules|save]
//   --level=N  carpet used for the round-by-round pictures (default 5; env LEVEL works too)
//   --sheet    also writes test/out/contact_sheet.png with every picture
// Exit code 1 when anything fails. Pictures (canvas only, no buttons) go to test/out/.
'use strict';
const path = require('path'), fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');
const { createWindow, backing } = require('./mini_dom');
const { Bot, strategies } = require('./balance');

const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const arg = {}; for (const a of process.argv.slice(2)) { const m = /^--?([\w]+)(?:=(.*))?$/.exec(a); if (m) arg[m[1]] = m[2] === undefined ? true : m[2]; }
const STAGE_LEVEL = +(arg.level || process.env.LEVEL || 8), SHOTS = String(arg.shots || '1,3,6,7,8,12').split(',').map(Number);
const want = (part) => !arg.only || String(arg.only).split(',').includes(part);
const FRAME = 1000 / 60, KEY = 'carpetwash.v1';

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
function open(saveObj, size) {
  let s = 987654321; Math.random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  createWindow({ width: size ? size[0] : 390, height: size ? size[1] : 844, dpr: 2, storage: saveObj ? { [KEY]: JSON.stringify(saveObj) } : null, onError: (e, w) => oops('exception in ' + w, e) });
  for (const f of ['patterns', 'audio', 'sim', 'game']) { try { loadScript(path.join(ROOT, 'src/' + f + '.js')); } catch (e) { oops('loading ' + f + '.js', e); } }
  // spy on the audio calls (the module itself stays silent: there is no AudioContext here)
  audioLog = {}; const A = window.CarpetAudio;
  if (A) for (const k of Object.keys(A)) if (typeof A[k] === 'function') { const f = A[k]; A[k] = function (...a) { const l = audioLog[k] || (audioLog[k] = { n: 0, max: [], nan: false }); l.n++; a.forEach((v, i) => { if (typeof v === 'number') { if (!Number.isFinite(v)) l.nan = true; l.max[i] = Math.max(l.max[i] === undefined ? -1e9 : l.max[i], v); } }); return f.apply(A, a); }; }
  window.CarpetGame.start(document.getElementById('app'));
  G = window.CarpetGame.debug; canvas = $('.cw-canvas');
  tick(3);
}
const tick = (n) => { for (let k = 0; k < n; k++) { advance(FRAME); watch(); } };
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
function pev(type, x, y, id) { canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: id == null ? 1 : id, pointerType: 'touch' })); if (id == null || id === 1) ptr.down = type !== 'pointerup' && (ptr.down || type === 'pointerdown'); }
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
    const second = [S.gw * 0.8, S.gh * 0.8]; b = S.soak.slice();
    pev('pointerdown', cssX(second[0]), cssY(second[1]), 2); pev('pointermove', cssX(second[0] - 20), cssY(second[1]), 2); tick(6);
    c = centre(b, S.soak); check(!(c[2] > 0) || Math.hypot(c[0] - at[0], c[1] - at[1]) < 2.5, '第二根手指被忽略', '');
    pev('pointerup', cssX(second[0]), cssY(second[1]), 2); b = S.soak.slice();
    pev('pointermove', cssX(at[0]), cssY(at[1] + 30)); tick(4); check(centre(b, S.soak)[2] > 0, '第二根手指抬起不打断第一根', ''); pev('pointermove', cssX(at[0]), cssY(at[1]));
    tick(60); pev('pointerup', cssX(at[0]), cssY(at[1])); tick(2);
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
  let r = 1; while (S.clean < 0.99 && p.t < 480 && r < 12) { r++; strategies.round(p, {}); shot('r' + r); }
  console.log('  ' + p.log.map(l => `轮${l.round} ${(l.clean * 100).toFixed(1)}% 水黑度${l.dark.toFixed(2)} ${l.t.toFixed(0)}s`).join(' | '));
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
    createWindow({ storage: { [KEY]: bad }, onError: (e, w) => oops('exception in ' + w, e) }); for (const f of ['patterns', 'audio', 'sim', 'game']) loadScript(path.join(ROOT, 'src/' + f + '.js'));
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

if (arg.sheet) contactSheet();
console.error = cerr;
console.log(`\n${passed} 项通过，${fails.length} 项失败`); if (fails.length) console.log(fails.map(f => '  ✗ ' + f).join('\n'));
process.exit(fails.length ? 1 : 0);
