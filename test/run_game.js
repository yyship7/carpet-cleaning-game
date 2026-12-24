// Headless test harness: jsdom + @napi-rs/canvas.  Run: node test/run_game.js
'use strict';
const path = require('path');
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const { createCanvas } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const vc = new VirtualConsole();
vc.on('error', (...a) => { errors.push(a.map(String).join(' ')); console.log('[console.error]', ...a); });
vc.on('warn', (...a) => console.log('[console.warn]', ...a));
vc.on('log', (...a) => console.log('[page]', ...a));
vc.on('jsdomError', (e) => { errors.push(String(e && e.stack || e)); console.log('[jsdomError]', e && e.message); });

const W = 390, H = 844, DPR = 2;
const dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div id="app"></div></body></html>', {
  pretendToBeVisual: true, runScripts: 'outside-only', virtualConsole: vc, url: 'https://localhost/'
});
const win = dom.window;
Object.defineProperty(win, 'innerWidth', { value: W, configurable: true, writable: true });
Object.defineProperty(win, 'innerHeight', { value: H, configurable: true, writable: true });
Object.defineProperty(win, 'devicePixelRatio', { value: DPR, configurable: true, writable: true });
win.navigator.vibrate = (ms) => { vib.count++; return true; };
const vib = { count: 0 };

// ---- canvas shim
const CP = win.HTMLCanvasElement.prototype;
function backing(el) {
  if (!el._backing) el._backing = createCanvas(Math.max(1, el._w || 300), Math.max(1, el._h || 150));
  return el._backing;
}
const unwrap = (x) => (x && x._backing !== undefined) ? backing(x) : x;
for (const dim of ['width', 'height']) {
  Object.defineProperty(CP, dim, {
    configurable: true,
    get() { return this['_' + dim[0]] != null ? this['_' + dim[0]] : (dim === 'width' ? 300 : 150); },
    set(v) {
      v = Math.max(0, v | 0); this['_' + dim[0]] = v;
      if (this._backing) { this._backing[dim] = Math.max(1, v); }
      else this._backing = undefined;
    }
  });
}
CP.getContext = function (type) {
  if (type !== '2d') return null;
  if (this._ctx) return this._ctx;
  if (this._backing === undefined) this._backing = null;
  const b = backing(this), t = b.getContext('2d'), el = this;
  this._ctx = new Proxy(t, {
    get(tt, k) {
      if (k === 'canvas') return el;
      const v = tt[k];
      if (typeof v === 'function') {
        if (k === 'drawImage') return (img, ...a) => tt.drawImage(unwrap(img), ...a);
        if (k === 'createPattern') return (img, r) => tt.createPattern(unwrap(img), r);
        return v.bind(tt);
      }
      return v;
    },
    set(tt, k, v) { tt[k] = v; return true; }
  });
  return this._ctx;
};
CP.toDataURL = function () { return backing(this).toDataURL('image/png'); };

// ---- rAF shim (manual stepping)
let rafQ = [], now = 0;
win.requestAnimationFrame = (f) => { rafQ.push(f); return rafQ.length; };
win.cancelAnimationFrame = () => {};
function tick(n) {
  for (let k = 0; k < n; k++) {
    now += 1000 / 60;
    const q = rafQ; rafQ = [];
    for (const f of q) { try { f(now); } catch (e) { errors.push(String(e.stack || e)); console.log('[raf error]', e); } }
    const st = win.CarpetGame && win.CarpetGame.debug.state;
    if (st && st.sweep && st.sweep.t > 0.6 && !tick.sweepSnapped) { tick.sweepSnapped = true; snap('13_final_sweep'); }
  }
}
win.addEventListener('error', (e) => { errors.push(String(e.error && e.error.stack || e.message)); });

// ---- load scripts
function load(file) {
  const src = fs.readFileSync(file, 'utf8');
  try { win.eval(src + '\n//# sourceURL=' + file); }
  catch (e) { errors.push(String(e.stack || e)); console.log('[load error]', file, e); }
}
const real = { patterns: fs.existsSync(path.join(ROOT, 'src/patterns.js')), audio: fs.existsSync(path.join(ROOT, 'src/audio.js')) };
if (real.patterns) load(path.join(ROOT, 'src/patterns.js'));
if (real.audio) load(path.join(ROOT, 'src/audio.js'));
load(path.join(__dirname, 'stubs.js')); // only fills in what's missing
console.log('using real patterns.js:', real.patterns, ' real audio.js:', real.audio);
load(path.join(ROOT, 'src/game.js'));

const t0 = Date.now();
win.CarpetGame.start(win.document.getElementById('app'));
console.log('start() took', Date.now() - t0, 'ms');
const G = win.CarpetGame.debug;
const doc = win.document;
const canvas = doc.querySelector('.cw-canvas');

function snap(name) {
  // composite on the page's CSS background so the PNG looks like the real screen
  const src = backing(canvas), o = createCanvas(src.width, src.height), x = o.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, src.height); g.addColorStop(0, '#f3fbfc'); g.addColorStop(1, '#e2f3f5');
  x.fillStyle = g; x.fillRect(0, 0, src.width, src.height); x.drawImage(src, 0, 0);
  const buf = o.toBuffer('image/png');
  fs.writeFileSync(path.join(OUT, name + '.png'), buf);
}
function ev(type, x, y, id) {
  const e = new win.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(e, 'pointerId', { value: id == null ? 1 : id });
  Object.defineProperty(e, 'pointerType', { value: 'touch' });
  canvas.dispatchEvent(e);
}
const L = () => G.layout;
const cx = (u) => L().cx + u * L().cw, cy = (v) => L().cy + v * L().ch;
// drag through normalised points, `speed` css px per frame
function drag(pts, speed, opts) {
  opts = opts || {};
  let [x, y] = [cx(pts[0][0]), cy(pts[0][1])];
  ev('pointerdown', x, y);
  tick(1);
  for (let k = 1; k < pts.length; k++) {
    const tx = cx(pts[k][0]), ty = cy(pts[k][1]);
    const d = Math.hypot(tx - x, ty - y), n = Math.max(1, Math.ceil(d / speed));
    const sx = x, sy = y;
    for (let s = 1; s <= n; s++) {
      x = sx + (tx - sx) * s / n; y = sy + (ty - sy) * s / n;
      ev('pointermove', x, y);
      tick(1);
      if (opts.snapAt && opts.snapAt.k === k && s === Math.round(n * opts.snapAt.f)) snap(opts.snapAt.name);
    }
  }
  if (opts.hold) tick(opts.hold);
  if (!opts.keepDown) { ev('pointerup', x, y); tick(1); }
}
const pct = () => G.cleanPercent();
const sqHalf = () => 44 + 11 * G.save.up.squeegee;
const report = (phase) => console.log(`[${phase}] clean% = ${pct()}  (HUD: ${doc.querySelector('.cw-prog-text').textContent})  time=${G.state.time.toFixed(1)}s`);

// ---------------------------------------------------------------- run
tick(3);
console.log('layout', JSON.stringify(L()), 'grid', G.state.gw, 'x', G.state.gh, 'level', G.level, 'pattern', G.state.patternId);
snap('00_start_tutorial');
// tutorial: tap 3 times
for (let k = 0; k < 3; k++) { const t = doc.querySelector('.cw-tut'); if (t) t.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); tick(2); }
console.log('tutorial dismissed:', !doc.querySelector('.cw-tut'), 'save.tut', G.save.tut, 'tool', G.tool);
tick(2);
snap('01_dirty');
report('initial');

// multi-touch: a second pointer must be ignored
ev('pointerdown', cx(0.5), cy(0.5), 1); tick(1);
ev('pointerdown', cx(0.2), cy(0.2), 2); ev('pointermove', cx(0.25), cy(0.2), 2); tick(1);
ev('pointerup', cx(0.5), cy(0.5), 1); tick(1);

// ---- phase 1: spray across the carpet in horizontal passes
G.setTool('spray');
const rows = [];
for (let v = 0.03; v <= 0.98; v += 0.05) rows.push(v);
rows.forEach((v, r) => {
  const a = r % 2 ? [0.98, v] : [0.02, v], b = r % 2 ? [0.02, v] : [0.98, v];
  drag([a, b], 9, r === 8 ? { snapAt: { k: 1, f: 0.55, name: '02_spray_mid' } } : null);
});
tick(30);
snap('03_after_spray');
report('after spray');

const S = G.state;
// ---- hint test: squeegee over an un-foamed stain should show '先用刷子打泡沫'
{
  let best = -1, bi = 0; for (let i = 0; i < S.n; i++) if (S.stain[i] > best) { best = S.stain[i]; bi = i; }
  const u = (bi % S.gw) / S.gw, v = Math.floor(bi / S.gw) / S.gh;
  G.setTool('squeegee');
  drag([[u, v - 0.04], [u, v + 0.04]], 3);
  console.log('hint after squeegee on raw stain:', JSON.stringify(doc.querySelector('.cw-hint').textContent), doc.querySelector('.cw-hint').classList.contains('show'));
}
// ---- phase 2: brush on stains
G.setTool('brush');
const stains = [];
{
  const { gw, gh, stain } = S;
  const seen = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (stain[i] > 0.4 && !seen[i]) {
      // flood to get the blob centre
      let sx = 0, sy = 0, c = 0; const st = [i]; seen[i] = 1;
      while (st.length) { const j = st.pop(); const jx = j % gw, jy = (j / gw) | 0; sx += jx; sy += jy; c++;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = jx + ox, ny = jy + oy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue; const q = ny * gw + nx; if (!seen[q] && stain[q] > 0.15) { seen[q] = 1; st.push(q); } } }
      stains.push([sx / c / gw, sy / c / gh, c]);
    }
  }
}
console.log('stains found:', stains.length, stains.map(s => `(${s[0].toFixed(2)},${s[1].toFixed(2)} n=${s[2]})`).join(' '));
let stainBefore = 0; for (let i = 0; i < S.n; i++) stainBefore += S.stain[i];
stains.forEach((s, k) => {
  const [u, v] = s, du = 0.07, dv = 0.035;
  const pts = [[u - du, v - dv]];
  for (let r = 0; r < 4; r++) { pts.push([u + du, v - dv + r * 0.02]); pts.push([u - du, v - dv + r * 0.02 + 0.01]); }
  for (let r = 0; r < 3; r++) { pts.push([u + du * 0.5, v + dv]); pts.push([u - du * 0.5, v - dv]); }
  drag(pts, 11, k === 0 ? { snapAt: { k: 5, f: 0.5, name: '04_brush_mid' } } : null);
});
let stainAfter = 0, looseAfter = 0; for (let i = 0; i < S.n; i++) { stainAfter += S.stain[i]; looseAfter += S.loose[i]; }
console.log(`stain total ${stainBefore.toFixed(0)} -> ${stainAfter.toFixed(0)}, loose ${looseAfter.toFixed(0)}`);
tick(20);
snap('05_after_brush');
report('after brush');

G.setTool('squeegee');
// ---- phase 3a: horizontal squeegee mid-carpet stroke that ends inside (puddle), then cleanup
drag([[0.1, 0.5], [0.1, 0.62]], 8);
drag([[0.05, 0.3], [0.6, 0.3]], 10, { keepDown: true });
snap('10_squeegee_horizontal_down');
ev('pointerup', cx(0.6), cy(0.3)); tick(10);
snap('11_puddle_dumped');
report('after mid strokes');
// ---- phase 3: squeegee in vertical strokes, top -> bottom
G.setTool('squeegee');
const bladeW = (44 * 2) / L().cw;   // base blade width (normalised)
const cols = [];
for (let u = bladeW * 0.42; u < 1 + bladeW * 0.3; u += bladeW * 0.85) cols.push(Math.min(u, 1 - bladeW * 0.3));
let first = true;
const strokeLog = [];
cols.forEach((u, k) => {
  const opts = k === 1 ? { snapAt: { k: 1, f: 0.6, name: '06_squeegee_mid' } } : null;
  drag([[u, -0.03], [u, 1.04]], 10, opts);
  if (k === 1) snap('07_squeegee_stroke_end');
  if (first) { tick(100); snap('08_after_one_stroke_dried'); first = false; if (process.env.PROBE) { const S=G.state; const rowsBad={}; for(let y=0;y<S.gh;y++)for(let x=2;x<38;x++){const i=y*S.gw+x; if(S.grime[i]>0.1||S.water[i]>0.03||S.loose[i]>0.05) rowsBad[y]=(rowsBad[y]||'')+`${x}:g${S.grime[i].toFixed(2)}w${S.water[i].toFixed(2)}l${S.loose[i].toFixed(2)}d${S.damp[i].toFixed(2)} `;} console.log('PROBE', JSON.stringify(rowsBad).slice(0,3000)); } }
  strokeLog.push(pct());
});
console.log('clean% after each squeegee stroke:', strokeLog.join(', '));
tick(100);
snap('09_after_squeegee');
report('after squeegee pass 1');


// second full pass (overlapping) to catch leftovers, brushing remaining stains first
if (S.finished) console.log('(level auto-finished at >=97% after pass 1; pass 2 runs on the finished level and is a no-op)');
G.setTool('brush');
for (const s of stains) { const [u, v] = s; drag([[u - 0.06, v], [u + 0.06, v], [u - 0.06, v + 0.02], [u + 0.06, v + 0.02], [u - 0.06, v - 0.02], [u + 0.06, v - 0.02]], 11); }
G.setTool('spray');
for (let v = 0.03; v <= 0.98; v += 0.08) drag([[0.02, v], [0.98, v]], 12);
G.setTool('squeegee');
cols.forEach((u) => drag([[u, -0.03], [u, 1.04]], 10));
const cols2 = cols.map(u => u + bladeW * 0.42).filter(u => u < 1);
cols2.forEach((u) => drag([[u, -0.03], [u, 1.04]], 10));
tick(120);
snap('12_after_pass2');
report('after pass 2');
console.log('done button visible:', doc.querySelector('.cw-done').classList.contains('show'), ' items:', JSON.stringify(S.items.map(i => [i.type, i.state])));
console.log('vibrate calls:', vib.count, ' audio log:', JSON.stringify(win.__audioLog || {}));

// ---- finish
const before = G.save.coins;
if (!S.finished) {
  const btn = doc.querySelector('.cw-done');
  if (btn.classList.contains('show')) btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  else G.finish();
}
tick(45);
tick(120);
snap('14_finished');
const res = doc.querySelector('.cw-cmp canvas');
console.log('result shown:', !!res, ' stars:', doc.querySelectorAll('.cw-stars svg path[fill="#ffcf4a"]').length, ' coins', before, '->', G.save.coins, ' level saved', G.save.level);
if (res) { tick(80); fs.writeFileSync(path.join(OUT, '15_result_compare.png'), backing(res).toBuffer('image/png')); }
const saved = JSON.parse(win.localStorage.getItem('carpetwash.v1'));
console.log('localStorage:', JSON.stringify(saved));

// ---- next level, upgrades, collection, resize
const nb = [...doc.querySelectorAll('.cw-btn')].find(b => b.textContent === '下一张地毯');
nb && nb.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
tick(3);
console.log('next level:', G.level, 'pattern', G.state.patternId, 'clean%', pct());
snap('16_level2');
G.save.coins += 500;
doc.querySelectorAll('.cw-side')[0].dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
tick(2);
const buy = doc.querySelector('.cw-ov .cw-row .cw-btn');
buy && buy.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
console.log('upgrades after buy:', JSON.stringify(G.save.up), 'coins', G.save.coins);
[...doc.querySelectorAll('.cw-ov .cw-btn')].find(b => b.textContent === '返回').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
doc.querySelectorAll('.cw-side')[1].dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
tick(2);
console.log('collection text:', doc.querySelector('.cw-ov p').textContent);
[...doc.querySelectorAll('.cw-ov .cw-btn')].find(b => b.textContent === '返回').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
G.setTool('squeegee');
drag([[0.3, 0.05], [0.3, 0.6]], 10, { snapAt: { k: 1, f: 0.7, name: '17_wide_squeegee_dry' } });
win.innerWidth = 360; win.innerHeight = 700; win.dispatchEvent(new win.Event('resize')); tick(3);
snap('18_resized');
console.log('after resize layout', JSON.stringify(L()));

// ---- level 2: spray + squeegee only (no brush) -> stains remain -> '完成' button path
{
  G.setTool('spray');
  for (let v = 0.02; v <= 0.99; v += 0.035) drag([[0.01, v], [0.99, v]], 12);
  G.setTool('squeegee');
  const bw = (sqHalf() * 2) / L().cw;
  for (let u = bw * 0.4; u < 1 + bw * 0.3; u += bw * 0.8) drag([[Math.min(u, 1 - bw * 0.3), -0.03], [Math.min(u, 1 - bw * 0.3), 1.04]], 10);
  tick(30);
  snap('19_level2_no_brush');
  console.log('[level2 no brush] clean%', pct(), ' done button shown:', doc.querySelector('.cw-done').classList.contains('show'), ' finished:', G.state.finished);
  const btn = doc.querySelector('.cw-done');
  if (btn.classList.contains('show') && !G.state.finished) { btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); tick(200); console.log('after 完成: result shown', !!doc.querySelector('.cw-cmp'), 'level saved', G.save.level); }
  const nb2 = [...doc.querySelectorAll('.cw-btn')].find(b => b.textContent === '下一张地毯');
  nb2 && nb2.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  tick(3);
  console.log('level now', G.level, 'pattern', G.state.patternId, 'items', G.state.items.length, 'stains>0.4 cells', [...G.state.stain].filter(x => x > 0.4).length);
  snap('20_level3_start');
}
// perf estimate of one frame (sim + overlay rebuild + render) with full dirty rows
G.setTool('spray');
ev('pointerdown', cx(0.5), cy(0.5));
const tp = Date.now(); for (let k = 0; k < 30; k++) { ev('pointermove', cx(0.5 + 0.2 * Math.sin(k / 3)), cy(0.5)); tick(1); } const per = (Date.now() - tp) / 30;
ev('pointerup', cx(0.5), cy(0.5)); tick(1);
console.log('avg frame (node, napi canvas, spraying):', per.toFixed(1), 'ms');

// debug.stroke helper
{ const b4 = pct(); G.stroke([[0.5, 0.1], [0.5, 0.2], [0.5, 0.3], [0.5, 0.4]], 'spray'); G.stroke([[0.5, 0.05], [0.5, 0.2], [0.5, 0.35], [0.5, 0.5]], 'squeegee'); console.log('debug.stroke spray+squeegee: clean%', b4, '->', pct()); }
console.log('\nERRORS:', errors.length ? errors : 'none');
process.exit(errors.length ? 1 : 0);
