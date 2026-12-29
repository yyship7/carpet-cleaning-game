// 小红书 package test: dist-xhs/ in a real browser, under a strict CSP, with a stand-in for window.xhs.miniTool.
//   ./build-xhs.sh && CHROME=/path/to/chrome node test/xhs.js      needs: npm install --no-save acorn
//   CHROME may be Chromium 61, the oldest the platform supports. Pictures go to test/out/. Exit code 1 when anything fails.
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), { spawn } = require('child_process');
const ROOT = path.join(__dirname, '../dist-xhs'), OUT = path.join(__dirname, 'out'), TAG = process.env.TAG || 'xhs';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const check = (ok, name, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (info === undefined ? '' : '  (' + info + ')')); };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- the files themselves
const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } })(ROOT);
check(files.every(f => /\.(html|css|js|png|svg|json)$/.test(f)) && files.filter(f => f.endsWith('.html')).length === 1, '文件类型和入口');
const acorn = require('acorn');
for (const f of files.filter(f => f.endsWith('.js'))) {
  const code = fs.readFileSync(f, 'utf8'); let err = '';
  try { acorn.parse(code, { ecmaVersion: 2017 }); } catch (e) { err = e.message; }
  const bad = /localStorage|sessionStorage|indexedDB|document\.cookie|navigator\.(vibrate|clipboard)|\bfetch\s*\(|XMLHttpRequest|\beval\s*\(|new Function|window\.open|https?:\/\/(?!miniapp-sandbox)/.exec(code);
  check(!err && !bad, path.basename(f) + ' ES2017、没用禁用接口', err || (bad && bad[0]) || undefined);
}

// ---------------------------------------------------------------- stand-in for the container
const mock = (o) => `window.__log={set:[],vib:[],err:[]};addEventListener('error',e=>__log.err.push(e.message));addEventListener('unhandledrejection',e=>__log.err.push('reject '+(e.reason&&e.reason.message)));addEventListener('securitypolicyviolation',e=>__log.err.push('csp '+e.violatedDirective));
(()=>{const o=${JSON.stringify(o)};if(o.none)return;const later=(v,ms)=>new Promise(r=>setTimeout(()=>r(v),ms||20));
window.xhs={launchOptions:o.async?{}:{miniToolEnv:{buildVersion:o.v}},miniTool:{
getLaunchOptions:()=>later({miniToolEnv:{buildVersion:o.v}}),
getStorage:()=>o.readFail?Promise.reject({errMsg:'getStorage:fail'}):later({data:o.save||'',errMsg:'getStorage:ok'}),
setStorage:a=>{if(o.writeFail&&__log.set.length<1){__log.set.push('X');return Promise.reject({errMsg:'setStorage:fail'})}__log.set.push(a.data);return later({errMsg:'setStorage:ok'})},
vibrateShort:a=>{__log.vib.push([a.type,Date.now()]);return later({})},
getWindowInfo:()=>later({windowWidth:innerWidth,windowHeight:innerHeight,safeArea:{top:47,bottom:innerHeight-34},menuButtons:{back:null,me:null,share:null,capsule:{left:innerWidth-95,right:innerWidth-8,top:51,bottom:83,width:87,height:32}}})}}})();`;

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(ROOT, q.url.split('?')[0].replace(/\/$/, '/index.html'));
    if (!fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; media-src 'self'" });
    r.end(fs.readFileSync(f));
  }).listen(0, '127.0.0.1'); await new Promise(r => srv.on('listening', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/';
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-'));
  const ch = spawn(process.env.CHROME || '/usr/bin/google-chrome', ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required', '--user-data-dir=' + prof, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((ok, no) => { let b = ''; ch.stderr.on('data', d => { b += d; const m = /listening on (?:ws:\/\/)?127\.0\.0\.1:(\d+)/.exec(b); if (m) ok(m[1]); }); ch.on('exit', () => no(new Error('browser did not start: ' + b.slice(-400)))); });
  let tab; for (let k = 0; k < 40 && !tab; k++) { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); if (!tab) await wait(100); }
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const open = {}; ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (open[d.id]) { open[d.id](d); delete open[d.id]; } });
  const cdp = (method, params) => new Promise((ok, no) => { open[++id] = d => d.error ? no(new Error(method + ': ' + d.error.message)) : ok(d.result); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const js = async (e) => { const r = await cdp('Runtime.evaluate', { expression: e, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ' -> ' + JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  let script = null;
  async function load(o, w, h) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w || 390, height: h || 844, deviceScaleFactor: 2, mobile: true });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    if (script) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
    script = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: mock(o) })).identifier;
    await cdp('Page.navigate', { url: url + '?' + id });
    for (let k = 0; k < 80; k++) { await wait(100); if (await js("!!(window.CarpetGame&&CarpetGame.debug.state)")) break; }
    await wait(500);
  }
  const shot = async (n) => fs.writeFileSync(path.join(OUT, TAG + '-' + n + '.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
  // Chromium 61 has no touch input over this protocol: the mouse stands in there
  let old = false, at0 = [0, 0];
  const touch = (type, x, y) => {
    if (!old) return cdp('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    if (type !== 'touchEnd') at0 = [x, y];
    cdp('Input.dispatchMouseEvent', { type: { touchStart: 'mousePressed', touchMove: 'mouseMoved', touchEnd: 'mouseReleased' }[type], x: at0[0], y: at0[1], button: 'left', buttons: type === 'touchEnd' ? 0 : 1, clickCount: 1 }).catch(() => {});      // it answers late or never: do not wait
    return wait(30);
  };
  const tapEl = async (s) => { const p = await js(`(()=>{const r=document.querySelector('${s}').getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]})()`); await touch('touchStart', p[0], p[1]); await touch('touchEnd'); await wait(120); };
  const box = (s) => js(`(()=>{const r=document.querySelector('${s}').getBoundingClientRect();return{l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height}})()`);
  const sweep = async (rows, down) => {
    const L = await js('(({cx,cy,cw,ch})=>({cx,cy,cw,ch}))(CarpetGame.debug.layout)');
    const at = (u, v) => down ? [L.cx + v * L.cw, L.cy + u * L.ch] : [L.cx + u * L.cw, L.cy + v * L.ch];
    for (let r = 0; r < rows; r++) {
      const v = (r + 0.5) / rows;
      await touch('touchStart', ...at(0.02, v));
      for (let k = 1; k <= 14; k++) { await touch('touchMove', ...at(0.02 + 0.96 * k / 14, v)); await wait(14); }
      await touch('touchEnd'); await wait(20);
    }
  };
  // the rest of the washing runs in the page, on the game's own clock
  const wash = (tool, rows, down) => js(`(()=>{for(let r=0;r<${rows};r++){const v=(r+.5)/${rows},p=[];for(let k=0;k<=45;k++){const u=.01+.98*k/45;p.push(${down ? '[v,u]' : '[u,v]'})}CarpetGame.debug.stroke(p,'${tool}')}})()`);
  try {
    console.log('\n== 新玩家，用手指洗完第 1 张');
    await load({ v: 9559001 });
    console.log('  ' + (await js('navigator.userAgent')).match(/Chrome\/[\d.]+/)[0]);
    const top = await box('.cw-top'), pill = await box('.cw-pill'), cv = await js('CarpetGame.debug.layout.cy');
    check(pill.t >= 83, '顶栏在小红书按钮下面', pill.t); check(cv > top.b - 1, '地毯在顶栏下面', Math.round(cv));
    const T = await Promise.all(['.cw-side', '.cw-tool', '.cw-side:last-child'].map(box));
    check(T[0].l >= 0 && T[2].r <= 390 && T[1].l - T[0].r > 4, '底部按钮排得下、有间距', Math.round(T[1].l - T[0].r) + 'px');
    await shot('1-start');
    old = /Chrome\/6\d\./.test(await js('navigator.userAgent'));
    const wet = 'CarpetGame.debug.state.soak.reduce((a,b)=>a+b,0)', w0 = await js(wet);
    await tapEl('.cw-tool:nth-child(2)'); await sweep(3);
    check(await js(wet) > w0 + 50, '手指划过会冲湿地毯');
    for (let round = 0; round < 5 && !(await js("document.querySelector('.cw-done').classList.contains('show')")); round++) {
      await wash('spray', 9); await wash('brush', 12); if (!round) { await wait(200); await shot('2-foam'); }
      await wash('spray', 9); await wash('squeegee', 5, true); await wait(700);
    }
    check(await js("document.querySelector('.cw-done').classList.contains('show')"), '洗到能收工', (await js('CarpetGame.debug.cleanPercent()')) + '%');
    await shot('3-clean');
    await tapEl('.cw-done');
    for (let k = 0; k < 60 && !(await js("!!document.querySelector('.cw-card')")); k++) await wait(150);
    await wait(1800); await shot('4-result');
    const card = await box('.cw-card'); check(card.l >= 0 && card.r <= 390 && card.b <= 844 && card.w > 300, '结算卡在屏幕内', Math.round(card.w));
    await tapEl('.cw-btns .cw-btn:last-child'); await wait(900);
    const last = await js('JSON.parse(__log.set[__log.set.length-1])');
    check(last.level === 2 && last.coins > 0, '过关后存进小红书存储', 'level ' + last.level + ', coins ' + last.coins);
    const vib = await js('__log.vib'); let gap = 1e9; for (let k = 1; k < vib.length; k++) gap = Math.min(gap, vib[k][1] - vib[k - 1][1]);
    check(vib.length > 3 && gap >= 59 && vib.every(v => /^(light|medium|heavy)$/.test(v[0])), '震动走平台接口', vib.length + ' 次，最短间隔 ' + gap + 'ms');
    await tapEl('.cw-side'); await wait(400); await shot('5-upgrade'); await tapEl('.cw-card>.cw-btn');
    await tapEl('.cw-side:last-child'); await wait(400); await shot('6-book');
    check(!(await js('__log.err.length')), '没有报错、没触发 CSP', (await js('__log.err.join("; ")')) || undefined);

    console.log('\n== 老玩家、异常情况');
    const save = JSON.stringify({ level: 7, coins: 123, up: { spray: 2 }, best: {}, items: {}, tut: true, tut2: true, seen: {}, cleaned: 6 });
    await load({ v: 9559001, save, async: true });
    check(await js('CarpetGame.debug.state.level===7&&CarpetGame.debug.save.coins===123'), '读回第 7 张和金币'); await shot('7-level7');
    await load({ v: 9559001, save, writeFail: true }); await tapEl('.cw-ibtn'); await wait(300);
    check(await js('__log.set[0]==="X"&&__log.set.length>1&&JSON.parse(__log.set[__log.set.length-1]).level===7&&JSON.parse(__log.set[__log.set.length-1]).muted'), '写失败会再写一次');
    await load({ v: 9559001, readFail: true });
    check(await js("/存档没读出来/.test((document.querySelector('.notice')||{}).textContent)"), '读不出存档时说明'); await tapEl('.cw-ibtn'); await wait(300);
    check(await js('__log.set.length===0'), '读不出存档时不覆盖');
    await load({ v: 9400001 }); await tapEl('.cw-ibtn'); await wait(200);
    check(await js('CarpetGame.debug.state.level===1&&__log.set.length===0&&__log.err.length===0'), '旧版小红书：能玩，不调用没有的接口');
    await load({ none: true }, 320, 568); check(await js('CarpetGame.debug.state.level===1&&__log.err.length===0'), '没有平台接口、320 宽也能玩'); await shot('8-320');
    const e = await Promise.all(['.cw-side', '.cw-side:last-child'].map(box)); check(e[0].l >= -1 && e[1].r <= 321, '320 宽按钮不出界', Math.round(e[0].l) + '..' + Math.round(e[1].r));
  } catch (e) { fails++; console.log('  FAIL', e); }
  ch.kill(); srv.close(); console.log('\n' + (fails ? fails + ' 项失败' : '全部通过')); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(e); process.exit(1); });
