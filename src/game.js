/* 洗地毯 — game core. Classic script, attaches window.CarpetGame.
 * Uses window.CarpetPatterns (carpet art + dirt maps) and window.CarpetAudio (synth audio).
 * Coordinates: "css" = CSS px relative to the canvas; "grid" = simulation cells (carpet-local).
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ constants
  const SAVE_KEY = 'carpetwash.v1';
  const MILESTONES = [0.25, 0.5, 0.75, 0.9];
  const MILESTONE_TEXT = ['开始变干净啦', '一半了！', '焕然一新', '就差一点点'];
  const FINISH_AUTO = 0.97, FINISH_BTN = 0.92;
  const UPGRADES = [
    { id: 'squeegee', name: '宽刮板', desc: '刮板更宽，一刮一大片', costs: [60, 140, 260, 420] },
    { id: 'spray', name: '强力喷枪', desc: '水柱更强、范围更大', costs: [50, 120, 230, 380] },
    { id: 'brush', name: '大刷头', desc: '刷头更大，泡沫更多', costs: [50, 120, 230, 380] }
  ];
  const ITEMS = [
    { id: 'coin', name: '金币' }, { id: 'key', name: '旧钥匙' }, { id: 'button', name: '纽扣' },
    { id: 'car', name: '玩具小车' }, { id: 'ring', name: '小戒指' }, { id: 'marble', name: '玻璃珠' },
    { id: 'clip', name: '发夹' }, { id: 'dice', name: '骰子' }, { id: 'pencil', name: '铅笔头' }
  ];
  const TUTORIAL = [
    { tool: 'spray', title: '① 喷枪冲洗', text: '按住并拖动，用高压水冲掉表面的灰尘。' },
    { tool: 'brush', title: '② 刷子打泡沫', text: '在顽固污渍上来回刷，泡沫会把污渍泡松。' },
    { tool: 'squeegee', title: '③ 刮板刮水', text: '拖动刮板把脏水推走，露出崭新的地毯！' }
  ];

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  function mulberry(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0);
    return c;
  }
  const NOOP = function () {};
  function audio() {
    return window.CarpetAudio || { unlock: NOOP, setMuted: NOOP, spray: NOOP, scrub: NOOP, squeegee: NOOP, stopAll: NOOP, pop: NOOP, coin: NOOP, splash: NOOP, reveal: NOOP, win: NOOP, tap: NOOP, muted: false };
  }
  function aCall(name, a, b) { try { const A = audio(); if (A[name]) A[name](a, b); } catch (e) { /* audio must never break the game */ } }

  // ------------------------------------------------------------------ save
  function defaultSave() {
    return { level: 1, coins: 0, up: { squeegee: 0, spray: 0, brush: 0 }, best: {}, items: {}, tut: false, muted: false, cleaned: 0 };
  }
  function loadSave() {
    const d = defaultSave();
    let s = null;
    try { s = JSON.parse(window.localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') return d;
    d.level = Math.max(1, s.level | 0 || 1);
    d.coins = Math.max(0, s.coins | 0);
    if (s.up) for (const k in d.up) d.up[k] = clamp(s.up[k] | 0, 0, 4);
    if (s.best && typeof s.best === 'object') d.best = s.best;
    if (s.items && typeof s.items === 'object') d.items = s.items;
    d.tut = !!s.tut; d.muted = !!s.muted; d.cleaned = s.cleaned | 0;
    return d;
  }
  let save = defaultSave();
  function store() { try { window.localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode */ } }

  // ------------------------------------------------------------------ CSS
  const CSS = `
.cw-root{position:absolute;inset:0;overflow:hidden;background:linear-gradient(180deg,#f3fbfc 0%,#e2f3f5 100%);color:#22525b;-webkit-tap-highlight-color:transparent}
.cw-root *{box-sizing:border-box}
.cw-canvas{position:absolute;left:0;top:0;touch-action:none;display:block}
.cw-top{position:absolute;left:0;right:0;top:0;padding:calc(env(safe-area-inset-top,0px) + 10px) 10px 6px;display:flex;align-items:center;gap:8px;pointer-events:none;z-index:5}
.cw-top>*{pointer-events:auto}
.cw-pill{background:rgba(255,255,255,.94);border-radius:18px;padding:0 12px;height:34px;display:flex;align-items:center;font-weight:800;font-size:14px;box-shadow:0 2px 10px rgba(40,120,130,.14);white-space:nowrap}
.cw-coinpill{transition:transform .18s}
.cw-coinpill.bump{transform:scale(1.18)}
.cw-prog{flex:1;height:22px;background:rgba(255,255,255,.94);border-radius:12px;position:relative;overflow:hidden;box-shadow:0 2px 10px rgba(40,120,130,.14);min-width:60px}
.cw-prog-fill{position:absolute;left:3px;top:3px;bottom:3px;width:0;max-width:calc(100% - 6px);background:linear-gradient(90deg,#8ee8dc,#3cc0d4);border-radius:9px;transition:width .3s ease-out}
.cw-prog-mark{position:absolute;top:5px;bottom:5px;width:2px;border-radius:1px;background:rgba(40,140,150,.18)}
.cw-prog-text{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;color:#1c5862;letter-spacing:.5px}
.cw-coin{display:inline-block;width:16px;height:16px;border-radius:50%;margin-right:6px;background:radial-gradient(circle at 35% 32%,#fffbe0 0,#ffd955 38%,#e9a92a 100%);box-shadow:inset 0 0 0 1.5px #e5a52a}
.cw-ibtn{width:34px;height:34px;border-radius:50%;border:none;background:rgba(255,255,255,.94);box-shadow:0 2px 10px rgba(40,120,130,.14);display:flex;align-items:center;justify-content:center;padding:0;color:#2a8f9c}
.cw-ibtn svg{width:20px;height:20px}
.cw-bar{position:absolute;left:0;right:0;bottom:0;padding:8px 6px calc(env(safe-area-inset-bottom,0px) + 10px);display:flex;justify-content:center;align-items:flex-end;gap:7px;z-index:5;pointer-events:none}
.cw-bar>*{pointer-events:auto}
.cw-tool{width:82px;height:82px;border-radius:24px;border:none;background:#fff;box-shadow:0 4px 14px rgba(40,120,130,.16);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:13px;font-weight:800;color:#2d6a74;transition:transform .16s,box-shadow .16s,background .16s;padding:0;font-family:inherit}
.cw-tool svg{width:44px;height:44px}
.cw-tool.on{background:linear-gradient(180deg,#f2fffe,#cdf4f1);box-shadow:0 0 0 3px #45c9c6,0 8px 18px rgba(40,160,170,.28);transform:translateY(-5px)}
.cw-tool.pulse{animation:cwPulse 1.1s ease-in-out infinite}
.cw-side{width:52px;height:60px;border-radius:18px;border:none;background:rgba(255,255,255,.94);box-shadow:0 3px 10px rgba(40,120,130,.14);display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#2d6a74;padding:0;gap:1px;font-family:inherit;position:relative}
.cw-side svg{width:26px;height:26px}
.cw-dot{position:absolute;right:4px;top:4px;width:9px;height:9px;border-radius:50%;background:#ff9a5a;box-shadow:0 0 0 2px #fff;display:none}
.cw-dot.show{display:block}
.cw-done{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 112px);transform:translateX(-50%) scale(.6);opacity:0;pointer-events:none;transition:opacity .25s,transform .25s;background:linear-gradient(180deg,#6de6c3,#2fbf9a);color:#fff;border:none;border-radius:24px;padding:11px 30px;font-size:17px;font-weight:900;box-shadow:0 4px 0 #22a283,0 8px 20px rgba(40,170,140,.35);z-index:6;font-family:inherit}
.cw-done.show{opacity:1;transform:translateX(-50%) scale(1);pointer-events:auto;animation:cwBob 1.6s ease-in-out infinite}
.cw-hint{position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 56px);transform:translate(-50%,-8px);background:rgba(255,255,255,.97);padding:8px 16px;border-radius:16px;opacity:0;transition:opacity .25s,transform .25s;pointer-events:none;font-size:14px;font-weight:800;white-space:nowrap;box-shadow:0 4px 14px rgba(40,120,130,.18);z-index:7;color:#2a7480}
.cw-hint.show{opacity:1;transform:translate(-50%,0)}
.cw-float{position:absolute;pointer-events:none;font-weight:900;font-size:22px;color:#fff;white-space:nowrap;text-shadow:0 2px 0 #29a9b3,0 0 14px rgba(40,190,200,.55);animation:cwFloat 1.4s ease-out forwards;z-index:8}
.cw-float.small{font-size:16px}
.cw-fly{position:absolute;left:0;top:0;pointer-events:none;z-index:9;transition:transform .75s cubic-bezier(.5,-0.25,.7,1),opacity .75s}
.cw-ov{position:absolute;inset:0;background:rgba(214,238,242,.62);display:flex;align-items:center;justify-content:center;z-index:20;-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);animation:cwFade .25s ease-out}
.cw-card{background:#fff;border-radius:26px;padding:18px 16px;width:min(90vw,380px);max-height:92%;overflow:auto;box-shadow:0 14px 44px rgba(30,100,110,.25);text-align:center;animation:cwPop .3s cubic-bezier(.3,1.5,.6,1)}
.cw-card h2{margin:2px 0 10px;font-size:21px;color:#1f6b75}
.cw-card p{margin:6px 0;font-size:15px;line-height:1.5;color:#3f6c73}
.cw-btn{border:none;border-radius:20px;padding:12px 26px;font-size:16px;font-weight:900;color:#fff;background:linear-gradient(180deg,#5edbd6,#2bb3c0);box-shadow:0 4px 0 #1f97a3;font-family:inherit}
.cw-btn:active{transform:translateY(2px);box-shadow:0 2px 0 #1f97a3}
.cw-btn.gray{background:#e9f3f4;color:#3c7880;box-shadow:0 4px 0 #cfe2e4}
.cw-btn:disabled{opacity:.45}
.cw-stars{display:flex;justify-content:center;gap:8px;margin:4px 0 8px}
.cw-stars svg{width:44px;height:44px;opacity:0;transform:scale(.3);transition:opacity .3s,transform .35s cubic-bezier(.3,1.7,.6,1)}
.cw-stars svg.in{opacity:1;transform:scale(1)}
.cw-cmp{position:relative;margin:4px auto 10px;border-radius:16px;overflow:hidden;touch-action:none;box-shadow:0 4px 16px rgba(40,100,110,.2)}
.cw-cmp canvas{display:block;width:100%;height:100%}
.cw-cmp-l,.cw-cmp-r{position:absolute;top:8px;font-size:12px;font-weight:900;color:#fff;background:rgba(30,70,80,.45);padding:3px 9px;border-radius:10px;pointer-events:none}
.cw-cmp-l{left:8px}.cw-cmp-r{right:8px}
.cw-stats{display:flex;justify-content:center;gap:10px;margin:6px 0 12px;font-size:14px;font-weight:800;color:#3c6f76;flex-wrap:wrap}
.cw-stats span{background:#effafa;border-radius:12px;padding:5px 10px;display:flex;align-items:center}
.cw-row{display:flex;align-items:center;gap:10px;text-align:left;padding:10px;border-radius:18px;background:#f3fbfb;margin:8px 0}
.cw-row .ic{width:46px;height:46px;flex:none;border-radius:14px;background:#fff;display:flex;align-items:center;justify-content:center;color:#2a8f9c}
.cw-row .ic svg{width:34px;height:34px}
.cw-row .tx{flex:1;min-width:0}
.cw-row b{font-size:15px;color:#24626b}
.cw-row small{display:block;font-size:12px;color:#5a8a90}
.cw-lv{display:flex;gap:3px;margin-top:4px}.cw-lv i{width:14px;height:6px;border-radius:3px;background:#d7ecee}.cw-lv i.f{background:#3cc0d4}
.cw-row .cw-btn{padding:8px 12px;font-size:13px;display:flex;align-items:center;white-space:nowrap}
.cw-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0 14px}
.cw-cell{background:#f3fbfb;border-radius:16px;padding:8px 4px;font-size:12px;font-weight:800;color:#3c6f76}
.cw-cell canvas{width:46px;height:46px;display:block;margin:0 auto 4px}
.cw-cell.lock{color:#a9c5c8}
.cw-tut{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 118px);transform:translateX(-50%);width:min(88vw,360px);background:#fff;border-radius:22px;padding:14px 16px 12px;box-shadow:0 12px 36px rgba(30,100,110,.28);text-align:center;z-index:21;animation:cwPop .3s cubic-bezier(.3,1.5,.6,1)}
.cw-tut h3{margin:0 0 4px;font-size:18px;color:#1f6b75}.cw-tut p{margin:0 0 8px;font-size:15px;color:#3f6c73;line-height:1.5}
.cw-tut small{color:#7aa6ab;font-weight:700}
.cw-dots{display:flex;gap:6px;justify-content:center;margin:6px 0}.cw-dots i{width:8px;height:8px;border-radius:4px;background:#d4ebed}.cw-dots i.f{background:#3cc0d4;width:18px}
.cw-tutbg{position:absolute;inset:0;z-index:20;background:rgba(214,238,242,.35)}
@keyframes cwFloat{0%{opacity:0;transform:translate(-50%,-30%) scale(.6)}15%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}100%{opacity:0;transform:translate(-50%,-160%) scale(1)}}
@keyframes cwPulse{0%,100%{transform:translateY(-5px) scale(1)}50%{transform:translateY(-5px) scale(1.07)}}
@keyframes cwBob{0%,100%{transform:translateX(-50%) scale(1)}50%{transform:translateX(-50%) scale(1.06)}}
@keyframes cwFade{from{opacity:0}to{opacity:1}}
@keyframes cwPop{from{opacity:0;transform:scale(.85)}to{opacity:1;transform:scale(1)}}
`;

  // ------------------------------------------------------------------ inline SVG icons (original)
  const ICON = {
    spray: '<svg viewBox="0 0 48 48"><path d="M30 6h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-3l-3 8h-7l2-8h-2z" fill="#3cc0d4"/><rect x="31" y="9" width="7" height="3" rx="1.5" fill="#fff" opacity=".7"/><path d="M27 18l-12 9" stroke="#8fa9ae" stroke-width="4" stroke-linecap="round"/><path d="M14 28l-5 6" stroke="#bfe9f2" stroke-width="3" stroke-linecap="round"/><circle cx="7" cy="38" r="2.4" fill="#7fd6e6"/><circle cx="12" cy="41" r="1.8" fill="#7fd6e6"/><circle cx="5" cy="43" r="1.5" fill="#a8e6f0"/></svg>',
    brush: '<svg viewBox="0 0 48 48"><circle cx="13" cy="13" r="4" fill="none" stroke="#8fd3e2" stroke-width="1.6"/><circle cx="7" cy="22" r="2.6" fill="none" stroke="#8fd3e2" stroke-width="1.4"/><circle cx="20" cy="7" r="2.2" fill="none" stroke="#8fd3e2" stroke-width="1.3"/><rect x="9" y="25" width="24" height="10" rx="5" transform="rotate(-35 21 30)" fill="#ffb86b"/><path d="M11 36l-3 3M15 39l-2 4M19 41l-1 4M8 32l-4 2" stroke="#c9a77c" stroke-width="2" stroke-linecap="round"/><path d="M28 23l12-10" stroke="#3cc0d4" stroke-width="5" stroke-linecap="round"/></svg>',
    squeegee: '<svg viewBox="0 0 48 48"><rect x="6" y="30" width="36" height="6" rx="3" fill="#3cc0d4"/><rect x="6" y="36" width="36" height="3.5" rx="1.7" fill="#2b4c59"/><path d="M24 30V8" stroke="#9fb6bb" stroke-width="4" stroke-linecap="round"/><rect x="20" y="4" width="8" height="10" rx="4" fill="#ffb86b"/><circle cx="10" cy="43" r="1.6" fill="#7fd6e6"/><circle cx="38" cy="43" r="1.6" fill="#7fd6e6"/></svg>',
    up: '<svg viewBox="0 0 32 32"><path d="M16 5l9 10h-5v11h-8V15H7z" fill="#3cc0d4"/><path d="M16 9l5 5" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".6"/></svg>',
    book: '<svg viewBox="0 0 32 32"><rect x="6" y="5" width="20" height="23" rx="4" fill="#ffb86b"/><rect x="10" y="9" width="12" height="9" rx="3" fill="#fff" opacity=".85"/><circle cx="16" cy="13.5" r="2.6" fill="#f2c14e"/><path d="M10 23h12" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/></svg>',
    sound: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
    mute: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    star: (f) => `<svg viewBox="0 0 48 48"><path d="M24 4l6 12.6 13.8 1.8-10.1 9.6 2.6 13.7L24 35l-12.3 6.7 2.6-13.7L4.2 18.4 18 16.6z" fill="${f ? '#ffcf4a' : '#e3eff0'}" stroke="${f ? '#f0a92a' : '#cfe0e2'}" stroke-width="2.4" stroke-linejoin="round"/>${f ? '<path d="M17 18l5-1" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>' : ''}</svg>`
  };

  // ------------------------------------------------------------------ item sprites (canvas, original)
  function drawItem(c, type, s) {
    // draws centred at 0,0, roughly within radius s
    c.save();
    c.lineJoin = 'round'; c.lineCap = 'round';
    switch (type) {
      case 'coin': {
        const g = c.createRadialGradient(-s * 0.3, -s * 0.35, s * 0.1, 0, 0, s);
        g.addColorStop(0, '#fff7cf'); g.addColorStop(0.45, '#ffd34d'); g.addColorStop(1, '#dc9a1e');
        c.fillStyle = g; c.beginPath(); c.arc(0, 0, s * 0.9, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#e6a82c'; c.lineWidth = s * 0.1; c.beginPath(); c.arc(0, 0, s * 0.66, 0, Math.PI * 2); c.stroke();
        c.fillStyle = '#e6a82c'; c.fillRect(-s * 0.17, -s * 0.17, s * 0.34, s * 0.34);
        c.fillStyle = 'rgba(255,255,255,.75)'; c.beginPath(); c.ellipse(-s * 0.35, -s * 0.42, s * 0.2, s * 0.09, -0.7, 0, Math.PI * 2); c.fill();
        break;
      }
      case 'key': {
        c.rotate(-0.6);
        c.strokeStyle = '#c9932e'; c.lineWidth = s * 0.26;
        c.beginPath(); c.arc(-s * 0.45, 0, s * 0.34, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.moveTo(-s * 0.1, 0); c.lineTo(s * 0.9, 0); c.stroke();
        c.lineWidth = s * 0.18; c.beginPath(); c.moveTo(s * 0.55, 0); c.lineTo(s * 0.55, s * 0.3); c.moveTo(s * 0.8, 0); c.lineTo(s * 0.8, s * 0.24); c.stroke();
        c.strokeStyle = 'rgba(255,240,190,.8)'; c.lineWidth = s * 0.07; c.beginPath(); c.moveTo(0, -s * 0.06); c.lineTo(s * 0.8, -s * 0.06); c.stroke();
        break;
      }
      case 'button': {
        c.fillStyle = '#3aa7d8'; c.beginPath(); c.arc(0, 0, s * 0.8, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#2a86b3'; c.lineWidth = s * 0.1; c.beginPath(); c.arc(0, 0, s * 0.6, 0, Math.PI * 2); c.stroke();
        c.fillStyle = '#1f6f96';
        for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { c.beginPath(); c.arc(x * s * 0.2, y * s * 0.2, s * 0.11, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = 'rgba(255,255,255,.5)'; c.beginPath(); c.ellipse(-s * 0.35, -s * 0.4, s * 0.2, s * 0.09, -0.7, 0, Math.PI * 2); c.fill();
        break;
      }
      case 'car': {
        c.rotate(-0.25);
        c.fillStyle = '#2c3e50';
        for (const x of [-0.5, 0.5]) { c.beginPath(); c.arc(x * s, s * 0.32, s * 0.22, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = '#ffc93c';
        c.beginPath(); c.moveTo(-s * 0.95, s * 0.25); c.lineTo(-s * 0.9, -s * 0.05); c.lineTo(-s * 0.45, -s * 0.12); c.lineTo(-s * 0.25, -s * 0.5);
        c.lineTo(s * 0.35, -s * 0.5); c.lineTo(s * 0.6, -s * 0.1); c.lineTo(s * 0.95, -s * 0.02); c.lineTo(s * 0.95, s * 0.25); c.closePath(); c.fill();
        c.fillStyle = '#bfe9f7'; c.beginPath(); c.moveTo(-s * 0.18, -s * 0.42); c.lineTo(s * 0.03, -s * 0.42); c.lineTo(s * 0.03, -s * 0.14); c.lineTo(-s * 0.33, -s * 0.14); c.closePath(); c.fill();
        c.beginPath(); c.moveTo(s * 0.12, -s * 0.42); c.lineTo(s * 0.3, -s * 0.42); c.lineTo(s * 0.47, -s * 0.14); c.lineTo(s * 0.12, -s * 0.14); c.closePath(); c.fill();
        c.fillStyle = '#9aa7b0'; for (const x of [-0.5, 0.5]) { c.beginPath(); c.arc(x * s, s * 0.32, s * 0.09, 0, Math.PI * 2); c.fill(); }
        break;
      }
      case 'ring': {
        c.strokeStyle = '#e0b13b'; c.lineWidth = s * 0.2; c.beginPath(); c.ellipse(0, s * 0.15, s * 0.6, s * 0.48, 0, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = 'rgba(255,246,200,.9)'; c.lineWidth = s * 0.06; c.beginPath(); c.ellipse(0, s * 0.15, s * 0.6, s * 0.48, 0, 3.6, 5.2); c.stroke();
        c.fillStyle = '#5fd3f0'; c.beginPath(); c.moveTo(0, -s * 0.75); c.lineTo(s * 0.3, -s * 0.45); c.lineTo(0, -s * 0.2); c.lineTo(-s * 0.3, -s * 0.45); c.closePath(); c.fill();
        c.fillStyle = 'rgba(255,255,255,.8)'; c.beginPath(); c.moveTo(0, -s * 0.68); c.lineTo(s * 0.12, -s * 0.47); c.lineTo(0, -s * 0.4); c.closePath(); c.fill();
        break;
      }
      case 'marble': {
        const g = c.createRadialGradient(-s * 0.25, -s * 0.3, s * 0.05, 0, 0, s * 0.8);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#9fe7f0'); g.addColorStop(1, '#2b9fc0');
        c.fillStyle = g; c.beginPath(); c.arc(0, 0, s * 0.72, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#ffb347'; c.lineWidth = s * 0.14; c.beginPath(); c.arc(s * 0.1, s * 0.1, s * 0.38, 2.2, 5.2); c.stroke();
        break;
      }
      case 'clip': {
        c.rotate(0.5);
        c.fillStyle = '#c79bf2'; c.beginPath(); c.roundRect ? c.roundRect(-s * 0.9, -s * 0.22, s * 1.8, s * 0.44, s * 0.22) : c.rect(-s * 0.9, -s * 0.22, s * 1.8, s * 0.44); c.fill();
        c.fillStyle = '#ffe36e'; c.beginPath(); c.arc(-s * 0.45, 0, s * 0.3, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,255,255,.6)'; c.fillRect(-s * 0.1, -s * 0.13, s * 0.85, s * 0.08);
        break;
      }
      case 'dice': {
        c.rotate(0.3);
        c.fillStyle = '#ffffff'; c.strokeStyle = '#c5d6da'; c.lineWidth = s * 0.08;
        c.beginPath(); c.roundRect ? c.roundRect(-s * 0.62, -s * 0.62, s * 1.24, s * 1.24, s * 0.25) : c.rect(-s * 0.62, -s * 0.62, s * 1.24, s * 1.24); c.fill(); c.stroke();
        c.fillStyle = '#2f7fd0';
        for (const [x, y] of [[-1, -1], [0, 0], [1, 1], [1, -1], [-1, 1]]) { c.beginPath(); c.arc(x * s * 0.32, y * s * 0.32, s * 0.11, 0, Math.PI * 2); c.fill(); }
        break;
      }
      case 'pencil': {
        c.rotate(-0.7);
        c.fillStyle = '#ffcf3f'; c.fillRect(-s * 0.6, -s * 0.2, s * 1.0, s * 0.4);
        c.fillStyle = '#f4d7b0'; c.beginPath(); c.moveTo(s * 0.4, -s * 0.2); c.lineTo(s * 0.85, 0); c.lineTo(s * 0.4, s * 0.2); c.closePath(); c.fill();
        c.fillStyle = '#4a4a55'; c.beginPath(); c.moveTo(s * 0.7, -s * 0.07); c.lineTo(s * 0.85, 0); c.lineTo(s * 0.7, s * 0.07); c.closePath(); c.fill();
        c.fillStyle = '#ff9eb0'; c.fillRect(-s * 0.85, -s * 0.2, s * 0.25, s * 0.4);
        c.fillStyle = '#b8c4c8'; c.fillRect(-s * 0.62, -s * 0.2, s * 0.08, s * 0.4);
        break;
      }
    }
    c.restore();
  }
  const spriteCache = {};
  function itemSprite(type, px) {
    const k = type + px;
    if (spriteCache[k]) return spriteCache[k];
    const c = makeCanvas(px, px), x = c.getContext('2d');
    x.translate(px / 2, px / 2);
    drawItem(x, type, px * 0.42);
    return (spriteCache[k] = c);
  }

  // ------------------------------------------------------------------ module state
  let root, cv, ctx, ui = {};
  let dpr = 1;
  const L = { W: 360, H: 640, cx: 0, cy: 0, cw: 300, ch: 500, sx: 1, sy: 1, aspect: 0.6 };
  let S = null;                 // level/simulation state
  let carpetCanvas = null;      // clean carpet, device px
  let filmC, filmX, filmImg, wetC, wetX, wetImg, fmC, fmX, fmImg, fdC, fdX, fdImg;
  let foamTmp, foamTmpX, bubbleTile, bubblePat, foamScale = 1;
  let tool = 'spray';
  let overlayOpen = false;
  let lastTs = 0, frameNo = 0, running = false;
  const particles = [];
  const P = { id: null, down: false, x: 0, y: 0, path: [], lastX: 0, lastY: 0, speed: 0 };
  const FX = { sprayOn: 0, scrubAmt: 0, sqSpeed: 0, sqWet: 0, lastVib: 0, lastHint: -99, hintCount: 0, lastPop: 0, brushRot: 0, scrubBoost: 0, dirX: 0, dirY: 0, shake: 0 };
  const blade = { nx: 0, ny: 1, vx: 0, vy: 1, x: 0, y: 0, active: false, K: 0, wl: null, dl: null, tmp: null, half: 10, strokeId: 1, unfoamed: 0, removed: 0, lastDump: 0 };

  // ------------------------------------------------------------------ tool sizes (css px)
  const sqHalfCss = () => 44 + 11 * save.up.squeegee;
  const sprayRCss = () => 15 + 3.5 * save.up.spray;
  const sprayPow = () => 1 + 0.3 * save.up.spray;
  const brushRCss = () => 21 + 5 * save.up.brush;

  // ------------------------------------------------------------------ DOM
  function el(tag, cls, html, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  function buildUI() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root.innerHTML = '';
    const wrap = el('div', 'cw-root', null, root);
    ui.wrap = wrap;
    cv = el('canvas', 'cw-canvas', null, wrap);
    ctx = cv.getContext('2d');

    const top = el('div', 'cw-top', null, wrap); ui.top = top;
    ui.level = el('div', 'cw-pill', '第 1 张', top);
    const prog = el('div', 'cw-prog', null, top);
    ui.progFill = el('div', 'cw-prog-fill', null, prog);
    for (const m of MILESTONES) { const mk = el('div', 'cw-prog-mark', null, prog); mk.style.left = (m * 100) + '%'; }
    ui.progText = el('div', 'cw-prog-text', '0%', prog);
    ui.coinPill = el('div', 'cw-pill cw-coinpill', '<span class="cw-coin"></span><span>0</span>', top);
    ui.coinText = ui.coinPill.lastChild;
    ui.mute = el('button', 'cw-ibtn', ICON.sound, top);
    ui.mute.setAttribute('aria-label', '静音');
    ui.mute.addEventListener('click', () => {
      save.muted = !save.muted; store();
      try { audio().setMuted(save.muted); } catch (e) { /* ignore */ }
      ui.mute.innerHTML = save.muted ? ICON.mute : ICON.sound;
      if (!save.muted) aCall('tap');
    });

    const bar = el('div', 'cw-bar', null, wrap); ui.bar = bar;
    ui.upBtn = el('button', 'cw-side', ICON.up + '<span>升级</span><i class="cw-dot"></i>', bar);
    ui.upDot = ui.upBtn.querySelector('.cw-dot');
    ui.tools = {};
    for (const [id, name] of [['spray', '喷枪'], ['brush', '刷子'], ['squeegee', '刮板']]) {
      const b = el('button', 'cw-tool', ICON[id] + '<span>' + name + '</span>', bar);
      b.addEventListener('click', () => { setTool(id); aCall('tap'); });
      ui.tools[id] = b;
    }
    ui.bookBtn = el('button', 'cw-side', ICON.book + '<span>收藏</span>', bar);
    ui.upBtn.addEventListener('click', () => { aCall('tap'); openUpgrades(); });
    ui.bookBtn.addEventListener('click', () => { aCall('tap'); openBook(); });

    ui.done = el('button', 'cw-done', '完成 ✓', wrap);
    ui.done.addEventListener('click', () => { aCall('tap'); finishLevel(true); });
    ui.hint = el('div', 'cw-hint', '', wrap);

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('lostpointercapture', onUp);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
  }
  function setTool(id) {
    if (!ui.tools || !ui.tools[id]) return;
    if (P.id !== null) endStroke();
    tool = id;
    for (const k in ui.tools) ui.tools[k].classList.toggle('on', k === id);
  }
  function refreshHud() {
    if (!S) return;
    ui.level.textContent = '第 ' + S.level + ' 张';
    ui.coinText.textContent = String(save.coins);
    let canBuy = false;
    for (const u of UPGRADES) { const lv = save.up[u.id]; if (lv < u.costs.length && save.coins >= u.costs[lv]) canBuy = true; }
    ui.upDot.classList.toggle('show', canBuy);
  }
  function bumpCoins() {
    refreshHud();
    ui.coinPill.classList.add('bump');
    setTimeout(() => ui.coinPill.classList.remove('bump'), 180);
  }
  let hintTimer = 0;
  function showHint(text, ms) {
    ui.hint.textContent = text; ui.hint.classList.add('show');
    clearTimeout(hintTimer); hintTimer = setTimeout(() => ui.hint.classList.remove('show'), ms || 2200);
  }
  function floatText(text, x, y, small) {
    const f = el('div', 'cw-float' + (small ? ' small' : ''), null, ui.wrap);
    f.textContent = text; f.style.left = x + 'px'; f.style.top = y + 'px';
    setTimeout(() => f.remove(), 1450);
  }

  // ------------------------------------------------------------------ layout
  function measure() {
    const W = root.clientWidth || window.innerWidth || 360;
    const H = root.clientHeight || window.innerHeight || 640;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    L.W = W; L.H = H;
    const tb = ui.top.getBoundingClientRect(), bb = ui.bar.getBoundingClientRect();
    const topY = (tb.bottom > 0 ? tb.bottom : 54) + 6;
    const botY = (bb.top > 0 && bb.top < H ? bb.top : H - 104) - 8;
    return { W, H, topY, botY };
  }
  function fitCarpet(m) {
    const availW = m.W - 20, availH = Math.max(120, m.botY - m.topY);
    let cw = availW, ch = cw / L.aspect;
    if (ch > availH) { ch = availH; cw = ch * L.aspect; }
    L.cw = Math.round(cw); L.ch = Math.round(ch);
    L.cx = Math.round((m.W - L.cw) / 2); L.cy = Math.round(m.topY + (availH - L.ch) / 2);
    if (S) { L.sx = L.cw / S.gw; L.sy = L.ch / S.gh; }
  }
  function sizeCanvas() {
    cv.width = Math.round(L.W * dpr); cv.height = Math.round(L.H * dpr);
    cv.style.width = L.W + 'px'; cv.style.height = L.H + 'px';
  }
  function onResize() {
    if (!S) return;
    const oldW = L.cw, oldH = L.ch, oldD = dpr;
    const m = measure(); fitCarpet(m); sizeCanvas();
    if (Math.abs(L.cw - oldW) > 2 || Math.abs(L.ch - oldH) > 2 || oldD !== dpr) renderCarpetArt();
  }
  function renderCarpetArt() {
    const w = Math.round(L.cw * dpr), h = Math.round(L.ch * dpr);
    try { carpetCanvas = window.CarpetPatterns.render(S.patternId, w, h, S.seed); }
    catch (e) { carpetCanvas = makeCanvas(w, h); const x = carpetCanvas.getContext('2d'); x.fillStyle = '#7fc8d8'; x.fillRect(0, 0, w, h); }
    foamScale = Math.min(dpr, 1.5);
    foamTmp = makeCanvas(Math.round(L.cw * foamScale), Math.round(L.ch * foamScale));
    foamTmpX = foamTmp.getContext('2d');
    bubblePat = foamTmpX.createPattern(bubbleTile, 'repeat');
  }

  // ------------------------------------------------------------------ bubble texture
  function makeBubbleTile() {
    const T = 128, c = makeCanvas(T, T), x = c.getContext('2d');
    const r = mulberry(4242);
    x.fillStyle = 'rgba(250,253,255,0.80)'; x.fillRect(0, 0, T, T);
    const bubbles = [];
    for (let i = 0; i < 150; i++) bubbles.push([r() * T, r() * T, 1.2 + Math.pow(r(), 2.2) * 7.5]);
    bubbles.sort((a, b) => b[2] - a[2]);
    for (const [bx, by, br] of bubbles) {
      for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) {
        const px = bx + ox, py = by + oy;
        if (px + br < 0 || px - br > T || py + br < 0 || py - br > T) continue;
        // soft blue shadow (bottom-right)
        x.fillStyle = 'rgba(150,190,215,0.35)';
        x.beginPath(); x.arc(px + br * 0.18, py + br * 0.22, br, 0, Math.PI * 2); x.fill();
        const g = x.createRadialGradient(px - br * 0.3, py - br * 0.35, br * 0.1, px, py, br);
        g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(246,251,255,0.97)'); g.addColorStop(1, 'rgba(214,234,246,0.95)');
        x.fillStyle = g; x.beginPath(); x.arc(px, py, br, 0, Math.PI * 2); x.fill();
        if (br > 2.5) {
          x.strokeStyle = 'rgba(165,200,222,0.55)'; x.lineWidth = 0.8;
          x.beginPath(); x.arc(px, py, br - 0.4, 0.1, 2.0); x.stroke();
          x.fillStyle = 'rgba(255,255,255,0.95)';
          x.beginPath(); x.arc(px - br * 0.38, py - br * 0.4, Math.max(0.6, br * 0.2), 0, Math.PI * 2); x.fill();
        }
      }
    }
    return c;
  }

  // ------------------------------------------------------------------ level setup
  function newLevel() {
    const level = save.level;
    const m = measure();
    L.aspect = clamp((m.W - 20) / Math.max(120, m.botY - m.topY), 0.52, 0.8);
    fitCarpet(m); sizeCanvas();
    const gw = clamp(Math.round(L.cw / 2), 150, 220);
    const gh = Math.max(60, Math.round(gw * L.ch / L.cw));
    const n = gw * gh;
    const seed = ((level * 2654435761) ^ 0x5eed1234) >>> 0;
    let patternId = 'default';
    try { patternId = window.CarpetPatterns.pickForLevel(level); } catch (e) { /* stub-free fallback */ }
    S = {
      level, seed, patternId, gw, gh, n,
      grime: new Float32Array(n), stain: new Float32Array(n), loose: new Float32Array(n), foam: new Float32Array(n),
      water: new Float32Array(n), waterDirt: new Float32Array(n), damp: new Float32Array(n), sheen: new Float32Array(n),
      flash: new Float32Array(n), grime0: new Float32Array(n), floorF: new Float32Array(n), nz: new Float32Array(n), nz2: new Float32Array(n),
      wetCol: new Uint8ClampedArray(n * 3), stamp: new Uint32Array(n), carpetA: new Float32Array(n),
      rowDirty: new Uint8Array(gh), rowLive: new Uint8Array(gh), rowFoam: new Uint8Array(gh), dMin: 0, dMax: gh - 1,
      tint: [96, 84, 66], stainCol: [0, 0, 0], looseCol: [0, 0, 0], waterCol: [0, 0, 0],
      v0: 1, clean: 0, shownClean: 0, time: 0, milestones: 0, finished: false, sweep: null, result: false,
      items: [], foamSum: 0, waterSum: 0, anyWet: false, anyFoam: false, found: 0, coinsFound: 0, doneShown: false
    };
    L.sx = L.cw / gw; L.sy = L.ch / gh;
    let d = null;
    try { d = window.CarpetPatterns.dirt(gw, gh, seed, level); } catch (e) { d = null; }
    const rr = mulberry(seed ^ 0xabcdef);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      S.nz[i] = hash2(x, y + level * 977);
      S.nz2[i] = hash2(x * 7 + 13, y * 3 + 5);
      // smoothed-ish noise for floor variation
      S.floorF[i] = 0.35 + 0.1 * hash2((x >> 3) + level, (y >> 3) + 17);
    }
    if (d && d.grime && d.grime.length === n) {
      // level scaling: later levels are a bit dirtier overall
      const boost = Math.min(0.18, (level - 1) * 0.02);
      for (let i = 0; i < n; i++) {
        S.grime[i] = clamp(d.grime[i] * (1 + boost) + boost * 0.3, 0, 1);
        S.stain[i] = clamp(d.stain ? d.stain[i] : 0, 0, 1);
      }
      if (d.tint && d.tint.length >= 3) S.tint = [d.tint[0], d.tint[1], d.tint[2]];
    } else {
      for (let i = 0; i < n; i++) S.grime[i] = 0.5 + 0.3 * rr();
    }
    S.grime0.set(S.grime);
    const t = S.tint;
    // stains darker & a touch warmer but never reddish; loosened dirt lighter/greyer
    S.stainCol = [t[0] * 0.74 + 4, t[1] * 0.69 + 2, t[2] * 0.6];
    S.looseCol = [t[0] * 0.85 + 30, t[1] * 0.85 + 30, t[2] * 0.85 + 32];
    S.waterCol = [t[0] * 0.78 + 18, t[1] * 0.8 + 18, t[2] * 0.82 + 20];

    renderCarpetArt();
    // low-res carpet colours for the wet "multiply" layer (wet fibres look darker & richer)
    const small = makeCanvas(gw, gh), sx = small.getContext('2d');
    sx.imageSmoothingEnabled = true;
    sx.drawImage(carpetCanvas, 0, 0, gw, gh);
    const cd = sx.getImageData(0, 0, gw, gh).data;
    for (let i = 0; i < n; i++) {
      // carpet coverage of this cell (fringe gaps / rounded corners are transparent)
      const ca = cd[i * 4 + 3] / 255;
      S.carpetA[i] = ca < 0.04 ? 0 : ca > 0.96 ? 1 : ca;
      for (let k = 0; k < 3; k++) {
        const v = cd[i * 4 + k] / 255;
        S.wetCol[i * 3 + k] = Math.round(255 * lerp(1, 0.18 + 0.68 * Math.pow(v, 0.75), S.carpetA[i]));
      }
    }
    // overlay canvases (grid res)
    filmC = makeCanvas(gw, gh); filmX = filmC.getContext('2d'); filmImg = filmX.createImageData(gw, gh);
    wetC = makeCanvas(gw, gh); wetX = wetC.getContext('2d'); wetImg = wetX.createImageData(gw, gh);
    fmC = makeCanvas(gw, gh); fmX = fmC.getContext('2d'); fmImg = fmX.createImageData(gw, gh);
    fdC = makeCanvas(gw, gh); fdX = fdC.getContext('2d'); fdImg = fdX.createImageData(gw, gh);
    const wd = wetImg.data;
    for (let i = 0; i < n; i++) { wd[i * 4] = S.wetCol[i * 3]; wd[i * 4 + 1] = S.wetCol[i * 3 + 1]; wd[i * 4 + 2] = S.wetCol[i * 3 + 2]; }
    blade.K = 0;
    placeItems(rr);
    S.rowDirty.fill(1); S.dMin = 0; S.dMax = gh - 1;
    updateImages();
    S.v0 = Math.max(1e-3, totalDirt());
    S.clean = 0; S.shownClean = 0;
    // "before" snapshot for the result comparison
    const bs = Math.min(dpr, 1.5);
    S.before = makeCanvas(Math.round(L.cw * bs), Math.round(L.ch * bs));
    const bx = S.before.getContext('2d'); bx.scale(bs, bs);
    drawStack(bx, 0, 0, L.cw, L.ch, false);
    particles.length = 0;
    ui.done.classList.remove('show');
    updateProgress(true);
    refreshHud();
  }
  function placeItems(rr) {
    const { gw, gh, grime0 } = S;
    const count = 1 + Math.floor(rr() * 3);            // 1..3
    const cand = [];
    const m = Math.round(gw * 0.12);
    for (let k = 0; k < 400; k++) {
      const x = m + Math.floor(rr() * (gw - 2 * m)), y = m + Math.floor(rr() * (gh - 2 * m));
      let s = 0, c = 0;
      for (let yy = -3; yy <= 3; yy++) for (let xx = -3; xx <= 3; xx++) { s += grime0[(y + yy) * gw + x + xx]; c++; }
      cand.push([s / c, x, y]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    const pool = ITEMS.slice(1);
    for (const [, x, y] of cand) {
      if (S.items.length >= count) break;
      if (S.items.some(it => Math.hypot(it.gx - x, it.gy - y) < gw * 0.28)) continue;
      const isCoin = S.items.length === 0 ? rr() < 0.5 : rr() < 0.35;
      const type = isCoin ? 'coin' : pool[Math.floor(rr() * pool.length)].id;
      S.items.push({ type, gx: x + 0.5, gy: y + 0.5, rot: (rr() - 0.5) * 0.8, state: 0, t: 0 });
      // make sure it is under heavy grime
      for (let yy = -6; yy <= 6; yy++) for (let xx = -6; xx <= 6; xx++) {
        const d = Math.hypot(xx, yy); if (d > 6) continue;
        const i = (y + yy) * gw + x + xx;
        S.grime[i] = S.grime0[i] = Math.max(S.grime[i], 0.86 - d * 0.03);
      }
    }
  }

  // ------------------------------------------------------------------ sim helpers
  function mark(y0, y1) {
    y0 = Math.max(0, y0 | 0); y1 = Math.min(S.gh - 1, y1 | 0);
    if (y1 < y0) return;
    for (let y = y0; y <= y1; y++) S.rowDirty[y] = 1;
    if (y0 < S.dMin) S.dMin = y0;
    if (y1 > S.dMax) S.dMax = y1;
  }
  function live(y0, y1) {
    y0 = Math.max(0, y0 | 0); y1 = Math.min(S.gh - 1, y1 | 0);
    for (let y = y0; y <= y1; y++) S.rowLive[y] = 1;
  }
  function visibleAt(i) {
    let v = S.grime[i] * 0.9 + S.stain[i] + S.loose[i] * 0.8;
    const w = S.water[i];
    if (w > 0) v += Math.min(1, w) * (0.05 + 0.5 * S.waterDirt[i]);
    v += S.foam[i] * 0.03;
    return v > 1 ? 1 : v;
  }
  function totalDirt() {
    let s = 0, fs = 0, ws = 0;
    const n = S.n;
    const ca = S.carpetA;
    for (let i = 0; i < n; i++) { if (ca[i] > 0) s += visibleAt(i) * ca[i]; fs += S.foam[i]; ws += S.water[i]; }
    S.foamSum = fs; S.waterSum = ws;
    return s;
  }
  function addWaterAt(i, w, d) {
    // add w volume of water carrying d mass of dirt
    if (w <= 0 && d <= 0) return;
    const ow = S.water[i];
    let nw = ow + w;
    let dirt = ow * S.waterDirt[i] + d;
    if (dirt > nw) nw = dirt;            // thick sludge
    S.water[i] = nw;
    S.waterDirt[i] = nw > 1e-5 ? Math.min(1, dirt / nw) : 0;
  }
  function toGrid(px, py) { return [(px - L.cx) / L.sx, (py - L.cy) / L.sy]; }

  // ---- spray
  function sprayStamp(gx, gy, dt) {
    const R = sprayRCss() / L.sx, R2 = R * R, pow = sprayPow();
    const RO = R * 1.5, RO2 = RO * RO;          // splash ring: water wicks a bit wider than the jet
    const { gw, gh, grime, grime0, floorF, loose, foam, water, flash, damp } = S;
    const x0 = Math.max(0, Math.floor(gx - RO)), x1 = Math.min(gw - 1, Math.ceil(gx + RO));
    const y0 = Math.max(0, Math.floor(gy - RO)), y1 = Math.min(gh - 1, Math.ceil(gy + RO));
    let removed = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - gy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - gx, d2 = dx * dx + dy * dy;
        if (d2 > RO2) continue;
        const i = y * gw + x;
        if (d2 > R2) {
          const wr = (1 - (Math.sqrt(d2) - R) / (RO - R)) * 0.25;
          if (water[i] < wr) { const add = Math.min(wr - water[i], 10 * dt * pow * wr); addWaterAt(i, add, add * 0.25 * grime[i]); }
          continue;
        }
        let w = 1 - d2 / R2; w = w * (0.5 + 0.5 * w);
        let rem = 0;
        const fl = grime0[i] * floorF[i];
        const g = grime[i];
        if (g > fl) { const dg = (g - fl) * Math.min(1, 26 * dt * w * pow); grime[i] = g - dg; rem += dg; }
        const lo = loose[i];
        if (lo > 0) { const dl = lo * Math.min(1, 1.2 * dt * w); loose[i] = lo - dl; rem += dl; }
        const fo = foam[i];
        let addW = Math.min(0.6, 22 * dt * w * pow);
        if (fo > 0) { const df = fo * Math.min(1, 4 * dt * w); foam[i] = fo - df; addW += df * 0.25; }
        const ow = water[i];
        if (ow + addW > 1.15) addW = Math.max(0, 1.15 - ow);
        addWaterAt(i, addW, rem * 0.92);
        if (w > flash[i]) flash[i] = w;
        if (damp[i] < 0.9 * w) damp[i] = 0.9 * w;
        removed += rem;
      }
    }
    mark(y0, y1); live(y0, y1);
    S.anyWet = true;
    return removed;
  }
  function sprayPath(pts, dt) {
    // pts: list of [gx,gy] (at least one). Spread dt along the path.
    const R = sprayRCss() / L.sx;
    const stamps = [];
    if (pts.length === 1) stamps.push(pts[0]);
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
      const d = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(d / (R * 0.4)));
      for (let s = 1; s <= n; s++) stamps.push([lerp(ax, bx, s / n), lerp(ay, by, s / n)]);
    }
    const share = dt / stamps.length * Math.min(stamps.length, 1 + stamps.length * 0.5);
    let rem = 0;
    for (const [x, y] of stamps) rem += sprayStamp(x, y, share);
    return rem;
  }

  // ---- brush
  function brushStamp(gx, gy, e) {
    const R = brushRCss() / L.sx, R2 = R * R;
    const { gw, gh, grime, grime0, stain, loose, foam, damp } = S;
    const x0 = Math.max(0, Math.floor(gx - R)), x1 = Math.min(gw - 1, Math.ceil(gx + R));
    const y0 = Math.max(0, Math.floor(gy - R)), y1 = Math.min(gh - 1, Math.ceil(gy + R));
    let conv = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - gy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - gx, d2 = dx * dx + dy * dy;
        if (d2 > R2) continue;
        const i = y * gw + x;
        // soft but full-ish disc profile
        const q = d2 / R2, w = q < 0.55 ? 1 : 1 - (q - 0.55) / 0.45;
        const fo = foam[i];
        foam[i] = Math.min(1, fo + e * 0.018 * w * (0.6 + 0.8 * S.nz[i]));
        const st = stain[i];
        if (st > 0) { const c = st * Math.min(1, e * 0.022 * w * (0.35 + fo)); stain[i] = st - c; loose[i] += c; conv += c; }
        const fl = grime0[i] * 0.22, g = grime[i];
        if (g > fl) { const dg = (g - fl) * Math.min(1, e * 0.0045 * w); grime[i] = g - dg; loose[i] += dg * 0.85; }
        if (damp[i] < 0.45 * w) damp[i] = 0.45 * w;
      }
    }
    mark(y0, y1); live(y0, y1);
    for (let y = y0; y <= y1; y++) S.rowFoam[y] = 1;
    S.anyFoam = true; S.anyWet = true;
    return conv;
  }
  function brushPath(pts, dt) {
    const R = brushRCss() / L.sx;
    let conv = 0, moved = 0;
    if (pts.length === 1) {
      conv += brushStamp(pts[0][0], pts[0][1], 6 * dt);   // pressing still: a little foam
    }
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
      const d = Math.hypot(bx - ax, by - ay);
      if (d < 1e-4) continue;
      const ux = (bx - ax) / d, uy = (by - ay) / d;
      // back-and-forth detection: a direction reversal boosts scrubbing power
      if (FX.dirX * ux + FX.dirY * uy < -0.25 && d > 0.3) FX.scrubBoost = 1;
      FX.dirX = lerp(FX.dirX, ux, 0.5); FX.dirY = lerp(FX.dirY, uy, 0.5);
      const dl = Math.hypot(FX.dirX, FX.dirY) || 1; FX.dirX /= dl; FX.dirY /= dl;
      moved += d;
      const n = Math.max(1, Math.ceil(d / (R * 0.35)));
      const e = d * (1 + 0.9 * FX.scrubBoost) / n;
      for (let s = 1; s <= n; s++) conv += brushStamp(lerp(ax, bx, s / n), lerp(ay, by, s / n), e);
    }
    return { conv, moved };
  }

  // ---- squeegee
  function bladeHalfCells() { return sqHalfCss() / L.sx; }
  function bladeInit() {
    blade.half = bladeHalfCells();
    blade.K = Math.ceil(blade.half * 2 / 0.5) + 1;
    blade.wl = new Float32Array(blade.K); blade.dl = new Float32Array(blade.K); blade.tmp = new Float32Array(blade.K);
  }
  function squeegeeBegin(gx, gy) {
    if (!blade.K || Math.abs(blade.half - bladeHalfCells()) > 0.01) bladeInit();
    blade.wl.fill(0); blade.dl.fill(0);
    blade.x = gx; blade.y = gy; blade.active = true; blade.strokeId++; blade.removed = 0; blade.unfoamed = 0;
    blade.moved = 0;
  }
  function scrapeCell(i, k) {
    const s = S;
    if (s.stamp[i] === blade.strokeId) {
      // already scraped this stroke: only pick up new water (e.g. leaked/overflow)
      const w = s.water[i];
      if (w > 0) { blade.wl[k] += w; blade.dl[k] += w * s.waterDirt[i]; s.water[i] = 0; s.waterDirt[i] = 0; }
      return 0;
    }
    s.stamp[i] = blade.strokeId;
    const w0 = s.water[i], fo = s.foam[i];
    const wetted = w0 > 0.04 || fo > 0.04 || s.damp[i] > 0.3;
    let w = w0 + fo * 0.3;
    let d = w0 * s.waterDirt[i] + fo * 0.015 + s.loose[i];
    const g = s.grime[i];
    const keep = wetted ? g * 0.03 : g * 0.58;
    d += g - keep;
    const before = visibleAt(i);
    s.grime[i] = keep; s.loose[i] = 0; s.foam[i] = 0; s.water[i] = 0; s.waterDirt[i] = 0;
    if (s.stain[i] > 0.3) blade.unfoamed++;
    blade.wl[k] += w; blade.dl[k] += d;
    const rem = before - visibleAt(i);
    if (wetted || rem > 0.02) { s.sheen[i] = 1; s.damp[i] = wetted ? 0.55 : Math.max(s.damp[i], 0.2); }
    return rem;
  }
  function bladeSlotPos(k, cx, cy) {
    const off = -blade.half + k * 0.5;
    return [cx - blade.ny * off, cy + blade.nx * off];  // tangent = (-ny, nx)
  }
  function scrapeLine(cx, cy) {
    const { gw, gh } = S;
    const K = blade.K, wl = blade.wl, dl = blade.dl;
    let rem = 0, ymin = 1e9, ymax = -1e9;
    for (let k = 0; k < K; k++) {
      const [px, py] = bladeSlotPos(k, cx, cy);
      if (px < 0 || py < 0 || px >= gw || py >= gh) {
        if (wl[k] > 0.4 && Math.random() < 0.25) spawnDrip(px, py, 1);
        wl[k] = 0; dl[k] = 0;                     // pushed off the carpet edge
        continue;
      }
      const ix = px | 0, iy = py | 0;
      rem += scrapeCell(iy * gw + ix, k);
      if (iy < ymin) ymin = iy; if (iy > ymax) ymax = iy;
    }
    // load spreads along the blade
    const t = blade.tmp;
    for (let pass = 0; pass < 2; pass++) {
      const arr = pass ? dl : wl;
      for (let k = 0; k < K; k++) {
        const a = arr[k > 0 ? k - 1 : k], b = arr[k < K - 1 ? k + 1 : k];
        t[k] = arr[k] * 0.8 + (a + b) * 0.1;
      }
      arr.set(t);
    }
    // a little leaks out at the blade ends -> thin streams behind
    for (const k of [0, K - 1]) {
      if (wl[k] > 0.05) {
        const [px, py] = bladeSlotPos(k, cx, cy);
        const bx = px - blade.nx * 1.2, by = py - blade.ny * 1.2;
        if (bx >= 0 && by >= 0 && bx < gw && by < gh) {
          const lw = wl[k] * 0.012, ld = dl[k] * 0.012;
          wl[k] -= lw; dl[k] -= ld;
          const i = (by | 0) * gw + (bx | 0);
          addWaterAt(i, lw, ld);
          mark(by, by);
        }
      }
    }
    // overflow: too much load spills just ahead of the blade (and is picked up again)
    for (let k = 0; k < K; k++) {
      if (wl[k] > 70) {
        const ex = wl[k] - 70, f = ex / wl[k];
        const ed = dl[k] * f;
        wl[k] -= ex; dl[k] -= ed;
        const [px, py] = bladeSlotPos(k, cx, cy);
        const th = bowThick(wl[k]);
        const ax = px + blade.nx * (th + 1.5), ay = py + blade.ny * (th + 1.5);
        if (ax >= 0 && ay >= 0 && ax < gw && ay < gh) { addWaterAt((ay | 0) * gw + (ax | 0), ex, ed); mark(ay, ay); }
      }
    }
    if (ymax >= ymin) { mark(ymin, ymax); live(ymin, ymax); }
    return rem;
  }
  function bowThick(w) { return Math.min(11, 1.3 * Math.sqrt(Math.max(0, w))); }
  function squeegeeMove(gx, gy) {
    let dx = gx - blade.x, dy = gy - blade.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-3) return 0;
    const ux = dx / dist, uy = dy / dist;
    // reversing direction: drop the bow wave as a puddle, flip which side leads
    if (blade.nx * ux + blade.ny * uy < -0.35 && dist > 0.6) {
      dumpLoads();
      blade.nx = -blade.nx; blade.ny = -blade.ny;
    }
    const steps = Math.max(1, Math.ceil(dist / 0.5));
    const sx = blade.x, sy = blade.y;
    let rem = 0;
    for (let s = 1; s <= steps; s++) {
      // blade normal smoothly follows motion (rotation feels heavy, not twitchy)
      const a = 1 - Math.exp(-0.5 / 7);
      let nx = lerp(blade.nx, ux, a), ny = lerp(blade.ny, uy, a);
      const nl = Math.hypot(nx, ny) || 1; blade.nx = nx / nl; blade.ny = ny / nl;
      rem += scrapeLine(sx + dx * s / steps, sy + dy * s / steps);
    }
    blade.x = gx; blade.y = gy; blade.moved += dist;
    blade.removed += rem;
    return rem;
  }
  function dumpLoads() {
    if (!blade.K) return 0;
    const { gw, gh } = S;
    let total = 0;
    for (let k = 0; k < blade.K; k++) {
      const w = blade.wl[k], d = blade.dl[k];
      if (w < 0.01 && d < 0.01) continue;
      total += w;
      const [px, py] = bladeSlotPos(k, blade.x, blade.y);
      const th = bowThick(w);
      const qx = px + blade.nx * (0.8 + th * 0.7), qy = py + blade.ny * (0.8 + th * 0.7);
      const r = 1 + Math.sqrt(w) * 0.5, r2 = r * r;
      const x0 = Math.floor(qx - r), x1 = Math.ceil(qx + r), y0 = Math.floor(qy - r), y1 = Math.ceil(qy + r);
      let ws = 0;
      const cells = [];
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const ddx = x + 0.5 - qx, ddy = y + 0.5 - qy, q = (ddx * ddx + ddy * ddy) / r2;
        if (q > 1) continue;
        const wt = 1 - q; ws += wt;
        if (x >= 0 && y >= 0 && x < gw && y < gh) cells.push(y * gw + x, wt);
      }
      if (ws <= 0) continue;
      for (let c = 0; c < cells.length; c += 2) {
        const f = cells[c + 1] / ws;
        addWaterAt(cells[c], w * f, d * f);
      }
      mark(y0, y1);
    }
    blade.wl.fill(0); blade.dl.fill(0);
    if (total > 6) { aCall('splash'); }
    return total;
  }
  function bladeLoad() {
    if (!blade.K) return 0;
    let s = 0; for (let k = 0; k < blade.K; k++) s += blade.wl[k];
    return s;
  }

  // ------------------------------------------------------------------ decay / ambient
  function decay(dt) {
    const { gw, gh, damp, sheen, flash, water, foam, rowLive, rowFoam } = S;
    const dDamp = dt * 0.38, dSheen = dt / 1.5, dFlash = dt * 2.2;
    for (let y = 0; y < gh; y++) {
      if (!rowLive[y]) continue;
      let any = false, ch = false;
      const o = y * gw;
      for (let x = 0; x < gw; x++) {
        const i = o + x;
        if (sheen[i] > 0) { sheen[i] = Math.max(0, sheen[i] - dSheen); ch = true; any = true; }
        if (flash[i] > 0) { flash[i] = Math.max(0, flash[i] - dFlash); ch = true; any = true; }
        if (damp[i] > 0 && water[i] < 0.03) { damp[i] = Math.max(0, damp[i] - dDamp); ch = true; any = true; }
      }
      if (ch) { S.rowDirty[y] = 1; if (y < S.dMin) S.dMin = y; if (y > S.dMax) S.dMax = y; }
      if (!any) rowLive[y] = 0;
    }
    // foam slowly settles (every 12 frames to keep overlay updates cheap)
    if (frameNo % 12 === 0) {
      const df = dt * 12 * 0.022;
      for (let y = 0; y < gh; y++) {
        if (!rowFoam[y]) continue;
        let any = false; const o = y * gw;
        for (let x = 0; x < gw; x++) {
          const i = o + x;
          if (foam[i] > 0) { foam[i] = Math.max(0, foam[i] - df * (0.6 + S.nz2[i] * 0.8)); any = true; }
        }
        if (any) { S.rowDirty[y] = 1; if (y < S.dMin) S.dMin = y; if (y > S.dMax) S.dMax = y; } else rowFoam[y] = 0;
      }
    }
    // tiny bubble pops on foamy areas
    if (S.foamSum > 1) {
      for (let k = 0; k < 4; k++) {
        const i = (Math.random() * S.n) | 0;
        if (foam[i] > 0.35) {
          const x = i % gw, y = (i / gw) | 0;
          spawn(4, L.cx + (x + 0.5) * L.sx, L.cy + (y + 0.5) * L.sy, 0, 0, 0.35, 1.5 + Math.random() * 2.5);
          foam[i] -= 0.06; mark(y, y);
          if (frameNo - FX.lastPop > 9 && Math.random() < 0.5) { FX.lastPop = frameNo; aCall('pop'); }
        }
      }
    }
  }

  // ------------------------------------------------------------------ overlay images (only dirty rows)
  function updateImages() {
    if (S.dMin > S.dMax) return;
    const { gw, grime, stain, loose, foam, water, waterDirt, damp, sheen, flash, nz, nz2, rowDirty, tint, stainCol, looseCol, waterCol } = S;
    const fd = filmImg.data, wd = wetImg.data, md = fmImg.data, dd = fdImg.data;
    const y0 = S.dMin, y1 = S.dMax;
    const cwR = 188, cwG = 214, cwB = 224;      // clean water tint (cool, light)
    for (let y = y0; y <= y1; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      const o = y * gw;
      for (let x = 0; x < gw; x++) {
        const i = o + x, p = i * 4;
        const g = grime[i], st = stain[i], lo = loose[i];
        // --- dirt
        const tw = g * 0.9, sw = st * 1.05, lw = lo * 0.8;
        let da = tw + sw + lw;
        let r = 0, gg = 0, b = 0, a = 0;
        if (da > 0.002) {
          const tot = da;
          if (da > 1) da = 1;
          const mott = 0.84 + 0.32 * nz[i];
          da = da * mott; if (da > 1) da = 1;
          da = 1 - (1 - da) * (1 - da) * (1 - 0.35 * da);   // heavy dirt nearly hides the pattern
          if (da > 0.95) da = 0.95;
          const shade = (0.9 + 0.2 * nz2[i]) * (1.1 - 0.24 * (tot > 1 ? 1 : tot)); // light dust vs dark caked dirt
          const dr = (tint[0] * tw + stainCol[0] * sw + looseCol[0] * lw) / tot * shade;
          const dg = (tint[1] * tw + stainCol[1] * sw + looseCol[1] * lw) / tot * shade;
          const db = (tint[2] * tw + stainCol[2] * sw + looseCol[2] * lw) / tot * shade;
          r = dr * da; gg = dg * da; b = db * da; a = da;
        }
        // --- dirty water film
        const w = water[i];
        if (w > 0.003) {
          const c = waterDirt[i], wm = w > 1 ? 1 : w;
          const wa = wm * (0.05 + 0.5 * c * c + 0.12 * c) + (w > 1 ? Math.min(0.2, (w - 1) * 0.06) : 0);
          const wr = lerp(cwR, waterCol[0], c), wg = lerp(cwG, waterCol[1], c), wb = lerp(cwB, waterCol[2], c);
          r = wr * wa + r * (1 - wa); gg = wg * wa + gg * (1 - wa); b = wb * wa + b * (1 - wa); a = wa + a * (1 - wa);
          // sheen: glints on puddle edges facing the light (top-left) + faint ripples
          const up = y > 0 && x > 0 ? water[i - gw - 1] : w;
          let h = (w - up) * 0.55; h = h < 0 ? 0 : h > 0.45 ? 0.45 : h;
          h += wm * 0.07 * (nz2[i] > 0.82 ? (nz2[i] - 0.82) * 5 : 0);
          if (h > 0) { r = 255 * h + r * (1 - h); gg = 255 * h + gg * (1 - h); b = 255 * h + b * (1 - h); a = h + a * (1 - h); }
        }
        // --- fresh jet streak / squeegee sheen (glossy, dries out)
        const hl = flash[i] * 0.16 + sheen[i] * (0.06 + 0.1 * (nz[i] > 0.75 ? (nz[i] - 0.75) * 4 : 0));
        if (hl > 0.004) { r = 255 * hl + r * (1 - hl); gg = 255 * hl + gg * (1 - hl); b = 255 * hl + b * (1 - hl); a = hl + a * (1 - hl); }
        const cov = S.carpetA[i];
        if (cov < 1) a *= cov;
        if (a > 0.002) {
          const ia = cov < 1 ? cov / a : 1 / a;
          fd[p] = r * ia; fd[p + 1] = gg * ia; fd[p + 2] = b * ia; fd[p + 3] = a * 255;
        } else fd[p + 3] = 0;
        // --- wet layer alpha (multiply)
        let wa2 = w * 0.9 + damp[i] * 0.62 + sheen[i] * 0.3 + foam[i] * 0.2;
        if (wa2 > 1) wa2 = 1;
        wd[p + 3] = wa2 * 150 * cov;
        // --- foam mask + foam dirt
        const f = foam[i];
        let fa = 0;
        if (f > 0.03) { const t = (f - 0.03) / 0.42; fa = t >= 1 ? 1 : t * t * (3 - 2 * t); }
        fa *= cov;
        md[p] = 255; md[p + 1] = 255; md[p + 2] = 255; md[p + 3] = fa * 245;
        if (fa > 0) {
          const fdA = Math.min(0.32, lo * 0.35 + g * 0.1 + (w > 0 ? waterDirt[i] * 0.12 : 0));
          dd[p] = looseCol[0]; dd[p + 1] = looseCol[1]; dd[p + 2] = looseCol[2]; dd[p + 3] = fdA * 255;
        } else dd[p + 3] = 0;
      }
    }
    const h = y1 - y0 + 1;
    filmX.putImageData(filmImg, 0, 0, 0, y0, gw, h);
    wetX.putImageData(wetImg, 0, 0, 0, y0, gw, h);
    fmX.putImageData(fmImg, 0, 0, 0, y0, gw, h);
    fdX.putImageData(fdImg, 0, 0, 0, y0, gw, h);
    S.dMin = S.gh; S.dMax = -1;
  }

  // ------------------------------------------------------------------ particles
  // types: 0 mist, 1 drip (dirty water), 2 bubble, 3 sparkle, 4 pop ring, 5 clean water droplet
  function spawn(type, x, y, vx, vy, life, size, color) {
    if (particles.length > 420) particles.shift();
    particles.push({ type, x, y, vx, vy, life, max: life, size, color });
  }
  function spawnDrip(gx, gy, n) {
    for (let k = 0; k < n; k++) {
      const x = L.cx + gx * L.sx, y = L.cy + gy * L.sy;
      const a = Math.random() * Math.PI * 2, s = 20 + Math.random() * 60;
      spawn(1, x, y, Math.cos(a) * s + blade.nx * 60, Math.sin(a) * s + blade.ny * 60, 0.25 + Math.random() * 0.25, 1 + Math.random() * 1.4);
    }
  }
  function stepParticles(dt) {
    for (let k = particles.length - 1; k >= 0; k--) {
      const p = particles[k];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(k, 1); continue; }
      const drag = p.type === 0 ? 3.2 : p.type === 3 ? 1.5 : 4;
      p.vx *= Math.exp(-drag * dt); p.vy *= Math.exp(-drag * dt);
      if (p.type === 2) p.vy -= 18 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
  }
  function drawParticles(c) {
    for (const p of particles) {
      const t = p.life / p.max;
      switch (p.type) {
        case 0: case 5: {
          c.globalAlpha = Math.min(1, t * 1.6) * (p.type === 0 ? 0.75 : 0.9);
          c.fillStyle = p.type === 0 ? '#f4fdff' : '#d6f3fb';
          c.beginPath(); c.arc(p.x, p.y, p.size * (0.6 + 0.4 * t), 0, Math.PI * 2); c.fill();
          if (p.type === 5 && p.size > 1.6) { c.fillStyle = '#ffffff'; c.beginPath(); c.arc(p.x - p.size * 0.3, p.y - p.size * 0.3, p.size * 0.35, 0, Math.PI * 2); c.fill(); }
          break;
        }
        case 1: {
          c.globalAlpha = Math.min(1, t * 2) * 0.8;
          const wc = S.waterCol;
          c.globalAlpha *= 0.7;
          c.fillStyle = `rgb(${(wc[0] + 150) / 2 | 0},${(wc[1] + 165) / 2 | 0},${(wc[2] + 175) / 2 | 0})`;
          c.beginPath(); c.arc(p.x, p.y, p.size, 0, Math.PI * 2); c.fill();
          c.fillStyle = 'rgba(255,255,255,.8)'; c.beginPath(); c.arc(p.x - p.size * 0.3, p.y - p.size * 0.3, p.size * 0.35, 0, Math.PI * 2); c.fill();
          break;
        }
        case 2: {
          c.globalAlpha = Math.min(1, t * 2) * 0.9;
          c.strokeStyle = 'rgba(150,200,225,0.9)'; c.lineWidth = 1;
          c.fillStyle = 'rgba(255,255,255,0.75)';
          c.beginPath(); c.arc(p.x, p.y, p.size, 0, Math.PI * 2); c.fill(); c.stroke();
          c.fillStyle = '#fff'; c.beginPath(); c.arc(p.x - p.size * 0.35, p.y - p.size * 0.35, p.size * 0.28, 0, Math.PI * 2); c.fill();
          break;
        }
        case 3: {
          c.globalAlpha = Math.sin(t * Math.PI);
          c.fillStyle = p.color || '#fff6c8';
          const s = p.size * (0.5 + 0.5 * Math.sin(t * Math.PI));
          c.beginPath();
          c.moveTo(p.x, p.y - s); c.quadraticCurveTo(p.x, p.y, p.x + s, p.y); c.quadraticCurveTo(p.x, p.y, p.x, p.y + s);
          c.quadraticCurveTo(p.x, p.y, p.x - s, p.y); c.quadraticCurveTo(p.x, p.y, p.x, p.y - s); c.fill();
          break;
        }
        case 4: {
          c.globalAlpha = t * 0.8;
          c.strokeStyle = '#ffffff'; c.lineWidth = 1;
          c.beginPath(); c.arc(p.x, p.y, p.size * (1.6 - t), 0, Math.PI * 2); c.stroke();
          break;
        }
      }
    }
    c.globalAlpha = 1;
  }
  function sparkleBurst(x, y, n, spread, color) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
      spawn(3, x + Math.cos(a) * r, y + Math.sin(a) * r, Math.cos(a) * 20, Math.sin(a) * 20 - 10, 0.6 + Math.random() * 0.6, 4 + Math.random() * 5, color);
    }
  }

  // ------------------------------------------------------------------ rendering
  function drawStack(c, x, y, w, h, withItems) {
    c.imageSmoothingEnabled = true;
    try { c.imageSmoothingQuality = 'low'; } catch (e) { /* older */ }
    c.drawImage(carpetCanvas, x, y, w, h);
    if (withItems !== false) drawHiddenItems(c, x, y, w / S.gw, h / S.gh);
    if (S.anyWet) {
      c.globalCompositeOperation = 'multiply';
      c.drawImage(wetC, x, y, w, h);
      c.globalCompositeOperation = 'source-over';
    }
    c.drawImage(filmC, x, y, w, h);
    if (S.anyFoam && S.foamSum > 0.05 && foamTmp) {
      const fx = foamTmpX, fw = foamTmp.width, fh = foamTmp.height;
      fx.globalCompositeOperation = 'source-over';
      fx.clearRect(0, 0, fw, fh);
      fx.imageSmoothingEnabled = true;
      fx.drawImage(fmC, 0, 0, fw, fh);
      fx.globalCompositeOperation = 'source-in';
      fx.fillStyle = bubblePat; fx.fillRect(0, 0, fw, fh);
      fx.globalCompositeOperation = 'source-atop';
      fx.drawImage(fdC, 0, 0, fw, fh);
      fx.globalCompositeOperation = 'source-over';
      c.drawImage(foamTmp, x, y, w, h);
    }
  }
  function drawHiddenItems(c, x, y, sx, sy) {
    for (const it of S.items) {
      if (it.state !== 0) continue;
      const px = x + it.gx * sx, py = y + it.gy * sy, size = 13 * sx / L.sx * 2;
      c.save(); c.translate(px, py); c.rotate(it.rot);
      const sp = itemSprite(it.type, 64);
      c.drawImage(sp, -size, -size, size * 2, size * 2);
      c.restore();
    }
  }
  function drawCarpetFrame(c) {
    // soft drop shadow (cheap: stacked translucent rounded rects)
    const { cx, cy, cw, ch } = L;
    for (let k = 4; k >= 1; k--) {
      c.fillStyle = `rgba(40,110,120,${0.035})`;
      rr(c, cx - k * 1.5, cy - k * 0.5 + 4, cw + k * 3, ch + k * 3, 8 + k * 2); c.fill();
    }
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function drawBow(c, cx, cy, nx, ny) {
    // dirty-water bow wave carried in front of the blade
    const K = blade.K;
    if (!K) return;
    let tw = 0, td = 0;
    const vol = blade.tmp;                       // visible volume: water + pushed dirt crumbs
    for (let k = 0; k < K; k++) { tw += blade.wl[k]; td += blade.dl[k]; vol[k] = blade.wl[k] + 0.6 * blade.dl[k]; }
    if (tw + td * 0.6 < 0.3) return;
    const conc = clamp(td / Math.max(tw, 1e-3), 0, 1);
    const wc = S.waterCol;
    const col = [lerp(196, wc[0], conc), lerp(220, wc[1], conc), lerp(228, wc[2], conc)];
    const front = [], back = [];
    const step = Math.max(1, Math.floor(K / 40));
    for (let k = 0; k < K; k += step) {
      // smooth the thickness with neighbours
      let s = 0, m = 0;
      for (let j = Math.max(0, k - 5); j <= Math.min(K - 1, k + 5); j++) { s += vol[j]; m++; }
      // taper towards the blade ends so the wave looks like a rounded lens of water
      const e = Math.min(k, K - 1 - k) / Math.max(1, K * 0.12);
      const th = bowThick(s / m) * (e < 1 ? 0.35 + 0.65 * Math.sqrt(e) : 1);
      const [px, py] = bladeSlotPos(k, cx, cy);
      const wob = Math.sin(k * 0.22 + frameNo * 0.12) * 0.08 * th;
      front.push([L.cx + (px + nx * (0.5 + th + wob)) * L.sx, L.cy + (py + ny * (0.5 + th + wob)) * L.sy]);
      back.push([L.cx + (px + nx * 0.25) * L.sx, L.cy + (py + ny * 0.25) * L.sy]);
    }
    const kLast = K - 1, [lx, ly] = bladeSlotPos(kLast, cx, cy);
    if ((K - 1) % step) {
      const th = bowThick(vol[kLast]) * 0.35;
      front.push([L.cx + (lx + nx * (0.5 + th)) * L.sx, L.cy + (ly + ny * (0.5 + th)) * L.sy]);
      back.push([L.cx + (lx + nx * 0.25) * L.sx, L.cy + (ly + ny * 0.25) * L.sy]);
    }
    const path = () => {
      c.beginPath();
      c.moveTo(back[0][0], back[0][1]);
      for (const p of front) c.lineTo(p[0], p[1]);
      for (let k = back.length - 1; k >= 0; k--) c.lineTo(back[k][0], back[k][1]);
      c.closePath();
    };
    c.save();
    c.lineJoin = 'round';
    path();
    let maxTh = 0;
    for (let k = 0; k < K; k++) maxTh = Math.max(maxTh, bowThick(vol[k]));
    const bx0 = L.cx + cx * L.sx, by0 = L.cy + cy * L.sy, mt = (maxTh + 0.6) * L.sx;
    const gr = c.createLinearGradient(bx0, by0, bx0 + nx * mt, by0 + ny * mt);
    const al = 0.55 + 0.35 * conc;
    gr.addColorStop(0, `rgba(${col[0] * 0.88 | 0},${col[1] * 0.88 | 0},${col[2] * 0.88 | 0},${al + 0.05})`);
    gr.addColorStop(0.65, `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${al})`);
    gr.addColorStop(1, `rgba(${Math.min(255, col[0] * 1.12) | 0},${Math.min(255, col[1] * 1.12) | 0},${Math.min(255, col[2] * 1.12) | 0},${al * 0.8})`);
    c.fillStyle = gr;
    c.fill();
    c.lineWidth = 3; c.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${0.3 + 0.2 * conc})`; c.stroke();
    // meniscus highlight along the front edge
    c.beginPath();
    for (let k = 0; k < front.length; k++) {
      const p = front[k], fx = p[0] - nx * 1.6, fy = p[1] - ny * 1.6;
      k ? c.lineTo(fx, fy) : c.moveTo(fx, fy);
    }
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.4; c.stroke();
    // glints / tiny bubbles riding on the wave
    c.fillStyle = 'rgba(255,255,255,0.75)';
    for (let k = 1; k < front.length - 1; k += 3) {
      const h = hash2(k, 7), p = front[k], q = back[k];
      if (h < 0.45) continue;
      const t = 0.35 + 0.4 * hash2(k, 3);
      c.beginPath(); c.arc(lerp(q[0], p[0], t), lerp(q[1], p[1], t), 0.8 + h * 1.2, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  function drawTool(c) {
    if (S.finished) return;
    const down = P.id !== null;
    if (!down) return;
    const x = P.x, y = P.y;
    c.save();
    if (tool === 'spray') drawSprayTool(c, x, y);
    else if (tool === 'brush') drawBrushTool(c, x, y);
    else drawSqueegeeTool(c, x, y, blade.nx, blade.ny, sqHalfCss());
    c.restore();
  }
  function drawSprayTool(c, x, y) {
    const nzX = x + 30, nzY = y - 118;            // nozzle tip, up-right of the impact point
    const R = sprayRCss();
    // jet: tapered fan from nozzle to impact (= touch point)
    const jitter = (Math.random() - 0.5) * 1.6;
    const g = c.createLinearGradient(nzX, nzY, x, y);
    g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(225,246,255,0.55)');
    c.fillStyle = g;
    const ang = Math.atan2(y - nzY, x - nzX), px = -Math.sin(ang), py = Math.cos(ang);
    const wEnd = R * 0.45 + jitter;
    c.beginPath();
    c.moveTo(nzX + px * 1.6, nzY + py * 1.6);
    c.lineTo(x + px * wEnd, y + py * wEnd);
    c.lineTo(x - px * wEnd, y - py * wEnd);
    c.lineTo(nzX - px * 1.6, nzY - py * 1.6);
    c.closePath(); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(nzX, nzY); c.lineTo(x + jitter, y); c.stroke();
    // impact splash ring
    c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 2;
    const pulse = 0.75 + 0.25 * Math.sin(frameNo * 0.9);
    c.beginPath(); c.ellipse(x, y, R * pulse, R * 0.8 * pulse, 0, 0, Math.PI * 2); c.stroke();
    c.fillStyle = 'rgba(240,252,255,0.35)';
    c.beginPath(); c.ellipse(x, y, R * 0.55, R * 0.45, 0, 0, Math.PI * 2); c.fill();
    // wand + gun body extending up-right (away from the effect)
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const bx = nzX - ux * 70, by = nzY - uy * 70;
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(30,70,80,0.18)'; c.lineWidth = 8;
    c.beginPath(); c.moveTo(nzX + 4, nzY + 5); c.lineTo(bx + 4, by + 5); c.stroke();
    c.strokeStyle = '#9fb6bb'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(nzX, nzY); c.lineTo(bx, by); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(nzX - 1, nzY - 1.5); c.lineTo(bx - 1, by - 1.5); c.stroke();
    // nozzle tip
    c.fillStyle = '#ffb86b';
    c.beginPath(); c.arc(nzX, nzY, 4.5, 0, Math.PI * 2); c.fill();
    // gun body
    c.save(); c.translate(bx, by); c.rotate(ang + Math.PI / 2);
    c.fillStyle = '#3cc0d4'; rr(c, -9, -30, 18, 36, 8); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.45)'; rr(c, -6, -26, 5, 26, 2.5); c.fill();
    c.fillStyle = '#2b4c59'; rr(c, 6, -8, 14, 8, 4); c.fill();
    c.restore();
  }
  function drawBrushTool(c, x, y) {
    const R = brushRCss();
    const rot = FX.brushRot;
    // handle (up-right)
    c.lineCap = 'round';
    const hx = x + 52, hy = y - 74;
    c.strokeStyle = 'rgba(30,70,80,0.15)'; c.lineWidth = 13;
    c.beginPath(); c.moveTo(x + 6, y + 4); c.lineTo(hx + 6, hy + 4); c.stroke();
    c.strokeStyle = '#3cc0d4'; c.lineWidth = 11;
    c.beginPath(); c.moveTo(x + R * 0.45, y - R * 0.6); c.lineTo(hx, hy); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x + R * 0.45 - 2, y - R * 0.6 - 2); c.lineTo(hx - 2, hy - 2); c.stroke();
    // head: translucent so the foam stays visible, bristle tufts on the rim
    c.save(); c.translate(x, y); c.rotate(rot);
    c.fillStyle = 'rgba(255,184,107,0.28)';
    c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(255,170,90,0.95)'; c.lineWidth = 4;
    c.beginPath(); c.arc(0, 0, R - 2, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.4;
    c.beginPath(); c.arc(0, 0, R - 3.5, 3.4, 4.9); c.stroke();
    const tufts = 14;
    for (let k = 0; k < tufts; k++) {
      const a = k / tufts * Math.PI * 2;
      c.fillStyle = k % 2 ? 'rgba(250,240,220,0.95)' : 'rgba(232,218,195,0.95)';
      c.beginPath(); c.arc(Math.cos(a) * (R - 7), Math.sin(a) * (R - 7), 2.3, 0, Math.PI * 2); c.fill();
    }
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2 + 0.5;
      c.fillStyle = 'rgba(240,228,205,0.7)';
      c.beginPath(); c.arc(Math.cos(a) * R * 0.38, Math.sin(a) * R * 0.38, 2, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  function drawSqueegeeTool(c, x, y, nx, ny, half) {
    const tx = -ny, ty = nx;                      // blade direction
    // handle points to the trailing side (opposite of motion), angled a bit to the right/up
    let hx = -nx, hy = -ny;
    hx = hx * 0.85 + 0.35; hy = hy * 0.85 - 0.35;
    const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
    const ex = x + hx * 78, ey = y + hy * 78;
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(30,70,80,0.16)'; c.lineWidth = 8;
    c.beginPath(); c.moveTo(x + 4, y + 6); c.lineTo(ex + 4, ey + 6); c.stroke();
    c.strokeStyle = '#a9bec2'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(x - nx * 6, y - ny * 6); c.lineTo(ex, ey); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(x - nx * 6 - 1, y - ny * 6 - 1.5); c.lineTo(ex - 1, ey - 1.5); c.stroke();
    c.fillStyle = '#ffb86b'; c.beginPath(); c.arc(ex, ey, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.5)'; c.beginPath(); c.arc(ex - 2, ey - 2, 2.4, 0, Math.PI * 2); c.fill();
    // holder (behind the blade, trailing side)
    const ax = x + tx * half, ay = y + ty * half, bx = x - tx * half, by = y - ty * half;
    const quad = (o0, o1, col) => {
      c.fillStyle = col; c.beginPath();
      c.moveTo(ax - nx * o0, ay - ny * o0); c.lineTo(bx - nx * o0, by - ny * o0);
      c.lineTo(bx - nx * o1, by - ny * o1); c.lineTo(ax - nx * o1, ay - ny * o1); c.closePath(); c.fill();
    };
    quad(1.5, 12, '#3cc0d4');
    quad(9, 11.5, 'rgba(255,255,255,0.45)');
    // rubber blade: its centre line passes exactly through the touch point
    c.strokeStyle = '#27424e'; c.lineWidth = 3.4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(ax - nx * 1.2, ay - ny * 1.2); c.lineTo(bx - nx * 1.2, by - ny * 1.2); c.stroke();
    // end caps
    c.fillStyle = '#2a9fb2';
    for (const [qx, qy] of [[ax, ay], [bx, by]]) { c.beginPath(); c.arc(qx - nx * 6, qy - ny * 6, 4, 0, Math.PI * 2); c.fill(); }
  }
  function render() {
    const c = ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCarpetFrame(c);
    drawStack(c, L.cx, L.cy, L.cw, L.ch, true);
    // bow wave in front of the blade
    if (P.id !== null && tool === 'squeegee' && blade.active) drawBow(c, blade.x, blade.y, blade.nx, blade.ny);
    if (S.sweep) drawSweep(c);
    drawPoppingItems(c);
    drawParticles(c);
    drawTool(c);
  }

  // ------------------------------------------------------------------ hidden items
  function checkItems() {
    for (const it of S.items) {
      if (it.state !== 0) continue;
      const { gw, gh } = S;
      let s = 0, n = 0;
      const R = 5;
      for (let y = Math.max(0, (it.gy - R) | 0); y <= Math.min(gh - 1, (it.gy + R) | 0); y++)
        for (let x = Math.max(0, (it.gx - R) | 0); x <= Math.min(gw - 1, (it.gx + R) | 0); x++) { s += visibleAt(y * gw + x); n++; }
      if (n && s / n < 0.16) revealItem(it);
    }
  }
  function revealItem(it) {
    it.state = 1; it.t = 0;
    const x = L.cx + it.gx * L.sx, y = L.cy + it.gy * L.sy;
    aCall('coin');
    vibrate(18);
    sparkleBurst(x, y, 12, 16, '#fff3b0');
    const name = (ITEMS.find(i => i.id === it.type) || {}).name || '';
    floatText(it.type === 'coin' ? '+15' : '发现 ' + name + '！', x, y - 26, true);
  }
  function drawPoppingItems(c) {
    for (const it of S.items) {
      if (it.state !== 1) continue;
      const t = it.t;
      const x = L.cx + it.gx * L.sx, y = L.cy + it.gy * L.sy;
      const s = 13 * (1 + 0.45 * Math.sin(Math.min(1, t / 0.45) * Math.PI)) * (t < 0.12 ? t / 0.12 * 0.4 + 0.6 : 1);
      c.save(); c.translate(x, y - Math.sin(Math.min(1, t / 0.45) * Math.PI) * 10);
      const glow = c.createRadialGradient(0, 0, s * 0.2, 0, 0, s * 1.9);
      glow.addColorStop(0, 'rgba(255,250,215,0.85)'); glow.addColorStop(1, 'rgba(255,250,215,0)');
      c.fillStyle = glow; c.beginPath(); c.arc(0, 0, s * 1.9, 0, Math.PI * 2); c.fill();
      c.rotate(it.rot * (1 - t));
      c.drawImage(itemSprite(it.type, 64), -s, -s, s * 2, s * 2);
      c.restore();
    }
  }
  function stepItems(dt) {
    for (const it of S.items) {
      if (it.state !== 1) continue;
      it.t += dt;
      if (it.t > 0.55) { it.state = 2; flyItem(it); }
    }
  }
  function flyItem(it) {
    const x = L.cx + it.gx * L.sx, y = L.cy + it.gy * L.sy;
    const target = it.type === 'coin' ? ui.coinPill : ui.bookBtn;
    const r = target.getBoundingClientRect(), rw = ui.wrap.getBoundingClientRect();
    const tx = (r.left - rw.left) + r.width / 2 || L.W - 60, ty = (r.top - rw.top) + r.height / 2 || 26;
    const f = itemSprite(it.type, 64);
    const node = makeCanvas(64, 64);
    node.getContext('2d').drawImage(f, 0, 0);
    node.className = 'cw-fly';
    node.style.width = '30px'; node.style.height = '30px';
    node.style.transform = `translate(${x - 15}px,${y - 15}px) scale(1.3)`;
    ui.wrap.appendChild(node);
    setTimeout(() => { node.style.transform = `translate(${tx - 15}px,${ty - 15}px) scale(0.6)`; node.style.opacity = '0.9'; }, 20);
    const add = it.type === 'coin' ? 15 : 5;
    save.coins += add; S.coinsFound += add;
    save.items[it.type] = (save.items[it.type] || 0) + 1;
    S.found++;
    store();
    setTimeout(() => { node.remove(); bumpCoins(); aCall('tap'); }, 780);
  }

  // ------------------------------------------------------------------ progress & milestones
  function updateProgress(force) {
    const tot = totalDirt();
    S.anyFoam = S.foamSum > 0.01;
    S.clean = clamp(1 - tot / S.v0, 0, 1);
    const pct = Math.floor(S.clean * 100);
    ui.progFill.style.width = 'calc(' + (S.clean * 100).toFixed(1) + '% - ' + (6 * S.clean).toFixed(1) + 'px)';
    ui.progText.textContent = pct + '%';
    if (force) return;
    while (S.milestones < MILESTONES.length && S.clean >= MILESTONES[S.milestones]) {
      const m = MILESTONES[S.milestones];
      aCall('reveal', m);
      floatText(MILESTONE_TEXT[S.milestones], L.W / 2, L.cy + L.ch * 0.42);
      for (let k = 0; k < 14; k++) sparkleBurst(L.cx + Math.random() * L.cw, L.cy + Math.random() * L.ch, 1, 0);
      vibrate(12);
      S.milestones++;
    }
    if (!S.finished && S.clean >= FINISH_BTN && !S.doneShown) { S.doneShown = true; ui.done.classList.add('show'); }
    if (!S.finished && S.clean >= FINISH_AUTO && P.id === null) finishLevel(false);
  }
  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* unsupported */ }
  }

  // ------------------------------------------------------------------ pointer input
  function onDown(e) {
    if (overlayOpen || !S || S.finished) return;
    if (P.id !== null) return;                    // ignore extra fingers
    if (!audioUnlocked) { audioUnlocked = true; aCall('unlock'); }
    e.preventDefault && e.preventDefault();
    P.id = e.pointerId != null ? e.pointerId : 1;
    try { cv.setPointerCapture && cv.setPointerCapture(P.id); } catch (err) { /* jsdom etc */ }
    const p = localPt(e);
    P.x = p[0]; P.y = p[1]; P.lastX = P.x; P.lastY = P.y;
    P.path = [[P.x, P.y]]; P.speed = 0;
    beginStroke();
  }
  function onMove(e) {
    if (P.id === null || (e.pointerId != null && e.pointerId !== P.id)) return;
    e.preventDefault && e.preventDefault();
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    if (evs.length > 1) for (const ce of evs) { const p = localPt(ce); P.path.push(p); }
    else P.path.push(localPt(e));
    const last = P.path[P.path.length - 1];
    P.x = last[0]; P.y = last[1];
  }
  function onUp(e) {
    if (P.id === null || (e.pointerId != null && e.pointerId !== P.id)) return;
    try { cv.releasePointerCapture && cv.releasePointerCapture(P.id); } catch (err) { /* ignore */ }
    endStroke();
  }
  let audioUnlocked = false;
  function localPt(e) {
    const r = cv.getBoundingClientRect();
    return [e.clientX - (r.left || 0), e.clientY - (r.top || 0)];
  }
  function beginStroke() {
    if (tool === 'squeegee') {
      const [gx, gy] = toGrid(P.x, P.y);
      squeegeeBegin(gx, gy);
    }
    FX.scrubBoost = 0;
  }
  function endStroke() {
    if (tool === 'squeegee' && blade.active) {
      processInput(0);                     // flush remaining path
      dumpLoads();
      blade.active = false;
    }
    P.id = null; P.path = [];
  }

  // consume queued pointer path for this frame and run the active tool
  function processInput(dt) {
    if (P.id === null) { FX.sprayOn = 0; FX.scrubAmt = 0; FX.sqSpeed = 0; return; }
    const pts = P.path.length ? P.path : [[P.x, P.y]];
    const start = [P.lastX, P.lastY];
    const all = [start].concat(pts);
    // remove duplicate consecutive points
    const css = [all[0]];
    for (let k = 1; k < all.length; k++) {
      const a = css[css.length - 1], b = all[k];
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 0.01) css.push(b);
    }
    let moved = 0;
    for (let k = 1; k < css.length; k++) moved += Math.hypot(css[k][0] - css[k - 1][0], css[k][1] - css[k - 1][1]);
    P.speed = dt > 0 ? lerp(P.speed, moved / dt, 0.3) : P.speed;
    const grid = css.map(p => toGrid(p[0], p[1]));
    if (tool === 'spray') {
      if (dt > 0) {
        sprayPath(grid, dt);
        FX.sprayOn = 1;
        // mist + droplets from the impact point
        const R = sprayRCss();
        for (let k = 0; k < 5; k++) {
          const a = Math.random() * Math.PI * 2, s = 50 + Math.random() * 140;
          spawn(k < 3 ? 0 : 5, P.x + Math.cos(a) * R * 0.4, P.y + Math.sin(a) * R * 0.4, Math.cos(a) * s, Math.sin(a) * s * 0.8 - 20, 0.25 + Math.random() * 0.35, 1 + Math.random() * 2.2);
        }
      }
    } else if (tool === 'brush') {
      const res = brushPath(grid, dt);
      FX.scrubAmt = clamp(P.speed / 700, 0, 1) * 0.9 + 0.1;
      FX.brushRot = lerp(FX.brushRot, Math.sin(S.time * 11) * 0.18 * clamp(P.speed / 600, 0, 1), 0.3);
      if (res.moved > 0.5 && Math.random() < 0.5) {
        const a = Math.random() * Math.PI * 2, R = brushRCss();
        spawn(2, P.x + Math.cos(a) * R * 0.9, P.y + Math.sin(a) * R * 0.9, Math.cos(a) * 30, Math.sin(a) * 30, 0.5 + Math.random() * 0.5, 1.5 + Math.random() * 3);
      }
      if (res.moved > 0.5 && frameNo - FX.lastPop > 6 && Math.random() < 0.35) { FX.lastPop = frameNo; aCall('pop'); }
    } else if (tool === 'squeegee' && blade.active) {
      let rem = 0;
      for (let k = 1; k < grid.length; k++) rem += squeegeeMove(grid[k][0], grid[k][1]);
      if (dt > 0) {
        FX.sqSpeed = clamp(P.speed / 900, 0, 1);
        const load = bladeLoad();
        FX.sqWet = clamp(load / 120, 0, 1);
        // haptic ticks while the stripe reveals
        if (rem > 2 && performance.now() - FX.lastVib > 75) { FX.lastVib = performance.now(); vibrate(6); }
        // droplets at the blade ends
        if (load > 5 && moved > 1 && Math.random() < 0.6) {
          const end = Math.random() < 0.5 ? 0 : blade.K - 1;
          const [px, py] = bladeSlotPos(end, blade.x, blade.y);
          spawnDrip(px, py, 1);
        }
        if (blade.unfoamed > 25) {
          if (S.time - FX.lastHint > 6 && FX.hintCount < 4) { FX.lastHint = S.time; FX.hintCount++; showHint('先用刷子打泡沫'); }
          blade.unfoamed = 0;
        }
      }
    }
    P.lastX = css[css.length - 1][0]; P.lastY = css[css.length - 1][1];
    P.path = [];
  }

  // ------------------------------------------------------------------ finish / sweep
  function finishLevel() {
    if (!S || S.finished) return;
    if (P.id !== null) endStroke();
    S.finished = true; S.cleanAtFinish = S.clean;
    ui.done.classList.remove('show');
    aCall('spray', 0); aCall('scrub', 0); aCall('squeegee', 0, 0);
    S.sweep = { t: 0, dur: 1.3, row: 0 };
  }
  function stepSweep(dt) {
    const sw = S.sweep;
    sw.t += dt;
    const p = Math.min(1, sw.t / sw.dur);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const target = Math.round(e * (S.gh + 8)) - 4;
    const { gw, gh } = S;
    while (sw.row <= Math.min(gh - 1, target)) {
      const y = sw.row, o = y * gw;
      for (let x = 0; x < gw; x++) {
        const i = o + x;
        S.grime[i] = 0; S.stain[i] = 0; S.loose[i] = 0; S.foam[i] = 0; S.water[i] = 0; S.waterDirt[i] = 0;
        S.sheen[i] = 1; S.damp[i] = 0.5;
      }
      mark(y, y); live(y, y);
      sw.row++;
    }
    for (const it of S.items) if (it.state === 0 && it.gy < target) revealItem(it);
    aCall('squeegee', p < 1 ? 0.7 : 0, 0.6);
    if (p < 1 && Math.random() < 0.7) sparkleBurst(L.cx + Math.random() * L.cw, L.cy + clamp(target, 0, gh) * L.sy, 1, 0);
    if (p >= 1 && !sw.done) {
      sw.done = true; sw.doneAt = sw.t;
      aCall('squeegee', 0, 0); aCall('splash');
      for (let k = 0; k < 26; k++) sparkleBurst(L.cx + Math.random() * L.cw, L.cy + Math.random() * L.ch, 1, 0);
      aCall('win');
    }
    if (sw.done && sw.t - sw.doneAt > 1.1 && !S.result) { S.result = true; showResult(); }
  }
  function drawSweep(c) {
    const sw = S.sweep;
    if (sw.done) return;
    const y = L.cy + clamp(sw.row, 0, S.gh) * L.sy;
    // full-width bow + blade
    const th = 4 + 10 * Math.min(1, sw.t / sw.dur);
    const wc = S.waterCol;
    c.fillStyle = `rgba(${wc[0] | 0},${wc[1] | 0},${wc[2] | 0},0.75)`;
    c.beginPath(); c.moveTo(L.cx, y);
    for (let k = 0; k <= 24; k++) { const x = L.cx + L.cw * k / 24; c.lineTo(x, y + th + Math.sin(k * 1.3 + sw.t * 9) * 1.6); }
    c.lineTo(L.cx + L.cw, y); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1.4;
    c.beginPath();
    for (let k = 0; k <= 24; k++) { const x = L.cx + L.cw * k / 24, yy = y + th - 1.6 + Math.sin(k * 1.3 + sw.t * 9) * 1.6; k ? c.lineTo(x, yy) : c.moveTo(x, yy); }
    c.stroke();
    c.fillStyle = '#3cc0d4'; c.fillRect(L.cx - 6, y - 12, L.cw + 12, 10);
    c.fillStyle = 'rgba(255,255,255,0.45)'; c.fillRect(L.cx - 6, y - 10, L.cw + 12, 2.5);
    c.fillStyle = '#27424e'; c.fillRect(L.cx - 6, y - 2, L.cw + 12, 3.4);
  }
  function computeStars() {
    const t = S.time, lv = S.level;
    const t3 = 55 + 6 * lv, t2 = 100 + 10 * lv;
    let stars = 1;
    if (t <= t2) stars++;
    if (t <= t3 && S.cleanAtFinish >= 0.95) stars++;
    else if (t <= t3) stars = Math.max(stars, 2);
    return stars;
  }

  // ------------------------------------------------------------------ overlays
  function overlay() {
    overlayOpen = true;
    const ov = el('div', 'cw-ov', null, ui.wrap);
    return ov;
  }
  function closeOverlay(ov) { ov.remove(); overlayOpen = !!ui.wrap.querySelector('.cw-ov,.cw-tutbg'); }
  function showResult() {
    const stars = computeStars();
    const earned = 20 + 6 * S.level + stars * 10;
    save.coins += earned;
    const prev = save.best[S.level] | 0;
    if (stars > prev) save.best[S.level] = stars;
    save.level = S.level + 1;
    save.cleaned = (save.cleaned | 0) + 1;
    store(); refreshHud();
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, '洗干净啦！', card);
    const sr = el('div', 'cw-stars', null, card);
    for (let k = 0; k < 3; k++) {
      const s = el('span', null, ICON.star(k < stars), sr).firstChild;
      setTimeout(() => s.classList.add('in'), 250 + k * 220);
    }
    // before / after comparison
    const maxW = Math.min(320, (L.W * 0.9) - 32), maxH = L.H * 0.42;
    let cw = maxW, ch = cw / L.aspect;
    if (ch > maxH) { ch = maxH; cw = ch * L.aspect; }
    cw = Math.round(cw); ch = Math.round(ch);
    const box = el('div', 'cw-cmp', null, card);
    box.style.width = cw + 'px'; box.style.height = ch + 'px';
    const cc = makeCanvas(cw * dpr, ch * dpr); box.appendChild(cc);
    el('div', 'cw-cmp-l', '之前', box); el('div', 'cw-cmp-r', '之后', box);
    const cx = cc.getContext('2d');
    let div = 1, animT = 0;
    const draw = () => {
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.imageSmoothingEnabled = true;
      cx.drawImage(carpetCanvas, 0, 0, cw, ch);
      const dx = Math.round(div * cw);
      cx.save(); cx.beginPath(); cx.rect(0, 0, dx, ch); cx.clip();
      cx.drawImage(S.before, 0, 0, cw, ch); cx.restore();
      cx.fillStyle = '#fff'; cx.fillRect(dx - 1.5, 0, 3, ch);
      cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(dx, ch / 2, 15, 0, Math.PI * 2); cx.fill();
      cx.strokeStyle = '#3cc0d4'; cx.lineWidth = 2.4; cx.lineCap = 'round'; cx.lineJoin = 'round';
      cx.beginPath(); cx.moveTo(dx - 4, ch / 2 - 5); cx.lineTo(dx - 9, ch / 2); cx.lineTo(dx - 4, ch / 2 + 5);
      cx.moveTo(dx + 4, ch / 2 - 5); cx.lineTo(dx + 9, ch / 2); cx.lineTo(dx + 4, ch / 2 + 5); cx.stroke();
    };
    draw();
    // intro: the divider sweeps from right to the middle
    let dragging = false;
    let wait = 30;
    const intro = () => {
      if (dragging || !cc.isConnected) return;
      if (wait-- > 0) { raf(intro); return; }
      animT += 1 / 60;
      const p = Math.min(1, animT / 0.9);
      div = 1 - 0.5 * (1 - Math.pow(1 - p, 3));
      draw();
      if (p < 1) raf(intro);
    };
    raf(intro);
    const setDiv = (e) => { const r = cc.getBoundingClientRect(); div = clamp((e.clientX - r.left) / (r.width || cw), 0, 1); draw(); };
    cc.style.touchAction = 'none';
    cc.addEventListener('pointerdown', (e) => { dragging = true; try { cc.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } setDiv(e); });
    cc.addEventListener('pointermove', (e) => { if (dragging) setDiv(e); });
    cc.addEventListener('pointerup', () => { dragging = false; });
    cc.addEventListener('pointercancel', () => { dragging = false; });
    const mm = Math.floor(S.time / 60), ss = Math.floor(S.time % 60);
    el('div', 'cw-stats', `<span>用时 ${mm}:${String(ss).padStart(2, '0')}</span><span><i class="cw-coin"></i>+${earned + S.coinsFound}</span>` + (S.found ? `<span>发现 ${S.found} 件宝物</span>` : ''), card);
    const btn = el('button', 'cw-btn', '下一张地毯', card);
    btn.addEventListener('click', () => { aCall('tap'); closeOverlay(ov); newLevel(); });
    ui.resultCanvas = cc;
    ui.resultOverlay = ov;
  }
  function openUpgrades() {
    if (overlayOpen) return;
    if (P.id !== null) endStroke();
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, '升级工具', card);
    const list = el('div', null, null, card);
    const coinLine = el('p', null, '', card);
    const render = () => {
      list.innerHTML = '';
      coinLine.innerHTML = '<span class="cw-coin"></span>' + save.coins;
      for (const u of UPGRADES) {
        const lv = save.up[u.id];
        const row = el('div', 'cw-row', null, list);
        el('div', 'ic', ICON[u.id], row);
        const tx = el('div', 'tx', `<b>${u.name}</b><small>${u.desc}</small>`, row);
        const lvr = el('div', 'cw-lv', null, tx);
        for (let k = 0; k < u.costs.length; k++) el('i', k < lv ? 'f' : '', null, lvr);
        const maxed = lv >= u.costs.length;
        const b = el('button', 'cw-btn', maxed ? '已满级' : `<span class="cw-coin"></span>${u.costs[lv]}`, row);
        b.disabled = maxed || save.coins < u.costs[lv];
        b.addEventListener('click', () => {
          if (maxed || save.coins < u.costs[lv]) return;
          save.coins -= u.costs[lv]; save.up[u.id] = lv + 1; store();
          aCall('coin'); refreshHud(); render();
          if (u.id === 'squeegee') blade.K = 0;
        });
      }
    };
    render();
    const close = el('button', 'cw-btn gray', '返回', card);
    close.addEventListener('click', () => { aCall('tap'); closeOverlay(ov); });
  }
  function openBook() {
    if (overlayOpen) return;
    if (P.id !== null) endStroke();
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, '收藏册', card);
    const got = ITEMS.filter(i => save.items[i.id] > 0).length;
    el('p', null, `已收集 ${got} / ${ITEMS.length} 种 · 洗净地毯 ${save.cleaned | 0} 张`, card);
    const grid = el('div', 'cw-grid', null, card);
    for (const it of ITEMS) {
      const n = save.items[it.id] | 0;
      const cell = el('div', 'cw-cell' + (n ? '' : ' lock'), null, grid);
      const c = makeCanvas(92, 92); cell.appendChild(c);
      const x = c.getContext('2d');
      if (n) { x.drawImage(itemSprite(it.id, 92), 0, 0); }
      else { x.fillStyle = '#e3f0f1'; x.beginPath(); x.arc(46, 46, 30, 0, Math.PI * 2); x.fill(); x.fillStyle = '#b5cfd2'; x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('?', 46, 48); }
      el('div', null, n ? `${it.name} ×${n}` : '？？？', cell);
    }
    const close = el('button', 'cw-btn gray', '返回', card);
    close.addEventListener('click', () => { aCall('tap'); closeOverlay(ov); });
  }
  function showTutorial() {
    overlayOpen = true;
    const bg = el('div', 'cw-tutbg', null, ui.wrap);
    let step = 0;
    const box = el('div', 'cw-tut', null, ui.wrap);
    const draw = () => {
      const s = TUTORIAL[step];
      setTool(s.tool);
      for (const k in ui.tools) ui.tools[k].classList.toggle('pulse', k === s.tool);
      box.innerHTML = `<h3>${s.title}</h3><p>${s.text}</p><div class="cw-dots">${TUTORIAL.map((_, k) => `<i class="${k === step ? 'f' : ''}"></i>`).join('')}</div><small>${step < TUTORIAL.length - 1 ? '点击继续' : '点击开始洗地毯'}</small>`;
    };
    const next = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      aCall('tap');
      step++;
      if (step >= TUTORIAL.length) {
        bg.remove(); box.remove();
        for (const k in ui.tools) ui.tools[k].classList.remove('pulse');
        save.tut = true; store();
        overlayOpen = !!ui.wrap.querySelector('.cw-ov');
        setTool('spray');
        return;
      }
      draw();
    };
    bg.addEventListener('click', next); box.addEventListener('click', next);
    draw();
    ui.tutBox = box;
  }

  // ------------------------------------------------------------------ main loop
  let raf = (f) => (window.requestAnimationFrame ? window.requestAnimationFrame(f) : setTimeout(() => f(performance.now()), 16));
  function step(dt, doRender) {
    frameNo++;
    if (!S) return;
    if (!S.finished) {
      if (!overlayOpen) S.time += dt;
      processInput(dt);
    }
    decay(dt);
    if (S.sweep) stepSweep(dt);
    stepParticles(dt);
    stepItems(dt);
    if (frameNo % 6 === 0 && !S.finished) updateProgress(false);
    if (frameNo % 10 === 0 && !S.finished) checkItems();
    // continuous audio: called every frame, 0 when idle
    if (!S.finished) {
      aCall('spray', tool === 'spray' && P.id !== null ? 0.75 + 0.25 * clamp(P.speed / 800, 0, 1) : 0);
      aCall('scrub', tool === 'brush' && P.id !== null ? FX.scrubAmt : 0);
      aCall('squeegee', tool === 'squeegee' && P.id !== null ? FX.sqSpeed : 0, tool === 'squeegee' && P.id !== null ? FX.sqWet : 0);
    }
    FX.scrubBoost = Math.max(0, FX.scrubBoost - dt * 2.2);
    if (doRender !== false) { updateImages(); render(); }
  }
  function loop(ts) {
    if (!running) return;
    const dt = lastTs ? clamp((ts - lastTs) / 1000, 0.001, 0.05) : 1 / 60;
    lastTs = ts;
    try { step(dt, true); } catch (e) { if (window.console) console.error(e); }
    raf(loop);
  }

  // ------------------------------------------------------------------ public API
  function start(rootEl) {
    root = rootEl || document.body;
    save = loadSave();
    bubbleTile = makeBubbleTile();
    buildUI();
    try { audio().setMuted(save.muted); } catch (e) { /* ignore */ }
    ui.mute.innerHTML = save.muted ? ICON.mute : ICON.sound;
    newLevel();
    setTool('spray');
    if (!save.tut) showTutorial();
    running = true;
    raf(loop);
  }

  const debug = {
    get state() { return S; },
    get level() { return S ? S.level : save.level; },
    get tool() { return tool; },
    get save() { return save; },
    get layout() { return L; },
    get blade() { return blade; },
    cleanPercent() { if (!S) return 0; const tot = totalDirt(); return Math.round(clamp(1 - tot / S.v0, 0, 1) * 1000) / 10; },
    setTool(name) { setTool(name); },
    finish() { finishLevel(true); for (let k = 0; k < 200 && !S.result; k++) step(1 / 60, false); updateImages(); render(); },
    // points: [[x,y],...] normalised to the carpet (0..1); simulates a full stroke at 60 fps
    stroke(points, toolName) {
      if (toolName) setTool(toolName);
      const toCss = (p) => [L.cx + p[0] * L.cw, L.cy + p[1] * L.ch];
      const [x0, y0] = toCss(points[0]);
      onDown({ pointerId: 99, clientX: x0, clientY: y0 });
      step(1 / 60, false);
      for (let k = 1; k < points.length; k++) {
        const [x, y] = toCss(points[k]);
        onMove({ pointerId: 99, clientX: x, clientY: y });
        step(1 / 60, false);
      }
      onUp({ pointerId: 99 });
      step(1 / 60, false);
      updateImages(); render();
    },
    step(n, dt) { for (let k = 0; k < (n || 1); k++) step(dt || 1 / 60, k === n - 1); },
    render() { updateImages(); render(); },
    closeOverlays() { ui.wrap.querySelectorAll('.cw-ov,.cw-tutbg,.cw-tut').forEach(e => e.remove()); overlayOpen = false; save.tut = true; },
    ui
  };

  window.CarpetGame = { start, debug };
})();
