// Preview & timing for src/patterns.js — node test/patterns_preview.js
const path = require('path'), fs = require('fs'), vm = require('vm');
const { createCanvas } = require('@napi-rs/canvas');
global.window = global;
global.document = { createElement: (t) => { if (t !== 'canvas') throw new Error('only canvas'); return createCanvas(1, 1); } };
// @napi-rs canvas supports width/height assignment
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../src/patterns.js'), 'utf8'), { filename: 'patterns.js' });
const CP = global.CarpetPatterns;
const W = 360, H = 640, SC = 0.5, TW = W * SC, TH = H * SC;
const seedArg = +(process.argv[2] || 7);
const designs = CP.list;
const cols = designs.length, rowsN = 4;
const sheet = createCanvas(cols * (TW + 8) + 8, rowsN * (TH + 8) + 8);
const sx = sheet.getContext('2d');
sx.fillStyle = '#222'; sx.fillRect(0, 0, sheet.width, sheet.height);
function dirty(cv, seed, level) {
  const d = CP.dirt(180, 320, seed, level);
  const ctx = cv.getContext('2d');
  const img = ctx.getImageData(0, 0, W, H), px = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = ((y * 320 / H) | 0) * 180 + ((x * 180 / W) | 0);
    const a = Math.min(1, Math.max(d.grime[i] * 0.85, d.stain[i] * 0.95));
    const p = (y * W + x) * 4;
    // stains a bit darker than grime
    const dk = d.stain[i] > d.grime[i] * 0.85 ? 0.7 : 1;
    for (let c = 0; c < 3; c++) px[p + c] = px[p + c] * (1 - a) + d.tint[c] * dk * a;
  }
  const out = createCanvas(W, H); out.getContext('2d').putImageData(img, 0, 0); return out;
}
designs.forEach((ds, i) => {
  for (let r = 0; r < rowsN; r++) {
    const seed = seedArg + (r >> 1) * 101;
    let cv = CP.render(ds.id, W, H, seed);
    if (r % 2) cv = dirty(cv, seed, r === 1 ? 1 : 10);
    sx.drawImage(cv, 8 + i * (TW + 8), 8 + r * (TH + 8), TW, TH);
  }
});
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'out/patterns.png'), sheet.toBuffer('image/png'));
// full-res close-ups
const big = createCanvas(W * 3, H);
['persian', 'kilim', 'waves'].forEach((id, i) => big.getContext('2d').drawImage(CP.render(id, W, H, seedArg), i * W, 0));
fs.writeFileSync(path.join(__dirname, 'out/closeup.png'), big.toBuffer('image/png'));
const big2 = createCanvas(W * 3, H);
['persian', 'rainbow', 'moroccan'].forEach((id, i) => big2.getContext('2d').drawImage(dirty(CP.render(id, W, H, seedArg), seedArg, 4), i * W, 0));
fs.writeFileSync(path.join(__dirname, 'out/closeup_dirty.png'), big2.toBuffer('image/png'));
// timing
for (const ds of designs) {
  CP.render(ds.id, 720, 1280, 1);
  const t0 = performance.now(); CP.render(ds.id, 720, 1280, 3); const t1 = performance.now();
  console.log('render', ds.id, ds.name, (t1 - t0).toFixed(1) + 'ms');
}
for (const lv of [1, 5, 10]) {
  const t0 = performance.now(); const d = CP.dirt(180, 320, 5, lv); const t1 = performance.now();
  let s = 0, mn = 1, mx = 0; for (const v of d.grime) { s += v; mn = Math.min(mn, v); mx = Math.max(mx, v); }
  console.log('dirt L' + lv, (t1 - t0).toFixed(1) + 'ms', 'grime mean', (s / d.grime.length).toFixed(3), 'range', mn.toFixed(2), mx.toFixed(2), 'tint', d.tint);
}
{ const t0 = performance.now(); CP.dirt(720, 1280, 5, 10); console.log('dirt 720x1280', (performance.now() - t0).toFixed(1) + 'ms'); }
CP.dirt(7, 5, 1, 3); CP.render('persian', 20, 30, 1);
console.log('levels', Array.from({ length: 20 }, (_, i) => CP.pickForLevel(i + 1)).join(','));
console.log('wrote', path.join(__dirname, 'out/patterns.png'));
