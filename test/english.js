// Every string passed to T() in game.js needs an English entry with the same {placeholders}, and no Chinese may bypass T().
//   node test/english.js
'use strict';
const fs = require('fs'), path = require('path');
global.window = {};
require('../src/en.js');
const en = window.CarpetText, han = /\p{Script=Han}/u, bad = [];
const src = fs.readFileSync(path.join(__dirname, '../src/game.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const used = new Set([...src.matchAll(/\bT\('([^']*)'/g)].map(m => m[1]));
const slots = (t) => (t.match(/\{\w+\}/g) || []).sort().join();
for (const k of used) if (!en[k]) bad.push('no English: ' + k); else if (slots(k) !== slots(en[k])) bad.push('placeholders differ: ' + k);
for (const k in en) { if (!used.has(k)) bad.push('unused: ' + k); if (/[\u3000-\u9fff\uff00-\uffef]/.test(en[k])) bad.push('Chinese in English text: ' + en[k]); }
src.replace(/\bT\('[^']*'/g, '').split('\n').forEach(l => { if (han.test(l.replace(/\/\/.*$/, ''))) bad.push('not wrapped in T(): ' + l.trim()); });
bad.forEach(b => console.log('FAIL ' + b));
console.log(bad.length ? bad.length + ' problems' : 'ok, ' + used.size + ' strings');
process.exit(bad.length ? 1 : 0);
