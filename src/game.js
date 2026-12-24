/* 洗地毯 — game core (look, input, UI). Classic script, attaches window.CarpetGame.
 * The cleaning physics live in window.CarpetSim; art + dirt maps in window.CarpetPatterns; synth audio in window.CarpetAudio.
 * Coordinates: "css" = CSS px relative to the canvas; "grid" = simulation cells (carpet-local).
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ constants
  // Chinese is the source text; the English page loads src/en.js, which fills window.CarpetText
  function T(zh, vars) {
    const t = (window.CarpetText || {})[zh] || zh;
    return vars ? t.replace(/\{(\w+)\}/g, (m, k) => vars[k]) : t;
  }
  const SAVE_KEY = 'carpetwash.v1';
  const MILESTONES = [0.25, 0.5, 0.75, 0.9, 0.95, 0.99];
  const MILESTONE_TEXT = [T('花纹露出来了'), T('洗掉一半脏了'), T('大半干净了'), T('达标！还能更干净'), T('★★ 很干净'), T('★★★ 一尘不染')];
  // progress bar: the last 10% gets a third of the width, that is where the effort goes
  const BAR = [[0, 0], [0.9, 0.62], [0.95, 0.78], [0.99, 0.93], [1, 1]];
  const UPGRADES = [
    { id: 'squeegee', name: T('宽刮板'), desc: T('刮板更宽，一次带走更多脏水'), costs: [60, 140, 260, 420] },
    { id: 'spray', name: T('强力喷枪'), desc: T('冲透更快，冲得更宽，更容易冲碎泥块'), costs: [50, 120, 230, 380] },
    { id: 'brush', name: T('大刷头'), desc: T('刷头更大，搓得更深（要先冲透）'), costs: [50, 120, 230, 380] }
  ];
  const ITEMS = [
    { id: 'coin', name: T('金币') }, { id: 'key', name: T('旧钥匙') }, { id: 'button', name: T('纽扣') },
    { id: 'car', name: T('玩具小车') }, { id: 'ring', name: T('小戒指') }, { id: 'marble', name: T('玻璃珠') },
    { id: 'clip', name: T('发夹') }, { id: 'dice', name: T('骰子') }, { id: 'pencil', name: T('铅笔头') }
  ];
  const TUTORIAL = [                               // shown one at a time while washing the first carpet
    { tool: 'spray', text: T('按住拖动，把地毯冲湿') },
    { tool: 'brush', text: T('换刷子，来回刷出泡沫') },
    { tool: 'squeegee', text: T('换刮板，从上往下刮，花纹就出来了') }
  ];
  const HINTS = {                                  // text, tool that helps
    dryBrush: [T('底下还是干的，泡沫洗不进去，先用喷枪冲透'), 'spray'],
    fullFoam: [T('泡沫吸满脏了，用喷枪冲开'), 'spray'],
    unflushed: [T('脏还藏在毛里，先冲再刮'), 'spray'],
    deepUnder: [T('底下还有一层脏，要用刷子搓'), 'brush'],
    dirtyWater: [T('水已经黑了，先用刮板刮走'), 'squeegee'],
    crust: [T('干泥块太硬，先用喷枪冲湿再搓'), 'spray'],
    oilWait: [T('油渍先让泡沫泡一会儿，再来回搓'), ''],
    tooSmall: [T('这点污渍太小，放大了再搓'), 'zoom']
  };
  const RESULT_TITLE = [T('洗好了，还留了点脏'), T('洗得很干净！'), T('一尘不染！')];
  const MAX_ZOOM = 4, BTN_ZOOM = 2.5;
  const FINE_ZOOM = 1.8, FINE_R = 20;              // from this zoom on the brush is a small detailing brush (radius in css px)
  const TAP_MS = 0.07, TAP_PX = 8;                 // a finger waits this long / moves this far before it washes: it may be half of a pinch
  const FIND_AFTER = 0.9;                          // from here on 找脏处 costs a use
  const STRIP_H = 46;                              // css px between carpet and tool bar (bucket, finish, find)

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
  const SILENT = { unlock: NOOP, setMuted: NOOP, muted: false };
  function audio() { return window.CarpetAudio || SILENT; }
  function aCall(name, a, b, c) { try { const A = audio(); if (A[name]) A[name](a, b, c); } catch (e) { /* audio must never break the game */ } }
  const Sim = () => window.CarpetSim;

  // ------------------------------------------------------------------ save
  function defaultSave() {
    return { level: 1, coins: 0, up: { squeegee: 0, spray: 0, brush: 0 }, best: {}, items: {}, tut: false, tut2: false, seen: {}, muted: false, cleaned: 0 };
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
    if (s.seen && typeof s.seen === 'object') d.seen = s.seen;
    d.tut = !!s.tut; d.tut2 = !!s.tut2; d.muted = !!s.muted; d.cleaned = s.cleaned | 0;
    return d;
  }
  let save = defaultSave();
  function storeObj(o) { try { window.localStorage.setItem(SAVE_KEY, JSON.stringify(o)); } catch (e) { /* private mode */ } }
  function store() { storeObj(save); }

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
.cw-prog-star{position:absolute;top:50%;width:13px;height:13px;margin:-6.5px 0 0 -6.5px;opacity:.95;transition:transform .3s cubic-bezier(.3,1.8,.6,1)}
.cw-prog-star svg{display:block;width:100%;height:100%}
.cw-prog-star.on{transform:scale(1.18)}
.cw-prog-text{position:absolute;left:0;top:0;bottom:0;width:58%;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;color:#1c5862;letter-spacing:.3px}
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
.cw-tool.need{animation:cwNeed .8s ease-in-out infinite}
.cw-strip{position:absolute;left:10px;right:10px;bottom:calc(env(safe-area-inset-bottom,0px) + 106px);height:40px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:6px;z-index:6;pointer-events:none}
.cw-right{justify-self:end;display:flex;align-items:center;gap:6px}
.cw-bucket{justify-self:start;display:flex;align-items:center;gap:4px;font-size:12px;font-weight:800;color:#2d6a74;line-height:1.15;white-space:nowrap}
.cw-bucket canvas{width:36px;height:38px;display:block}
.cw-bucket small{display:block;font-size:10px;font-weight:700;color:#6c9aa0}
.cw-done{opacity:0;transform:scale(.6);pointer-events:none;transition:opacity .25s,transform .25s;background:linear-gradient(180deg,#5fd9b6,#28a684);color:#fff;border:none;border-radius:20px;height:38px;padding:0 16px;font-size:16px;font-weight:900;white-space:nowrap;box-shadow:0 3px 0 #1f8f70,0 6px 14px rgba(40,170,140,.3);font-family:inherit}
.cw-done i{font-style:normal;color:#ffe27a;letter-spacing:1px}
.cw-done.show{opacity:1;transform:scale(1);pointer-events:auto}
.cw-done.show.best{animation:cwBob 1.4s ease-in-out infinite}
.cw-find,.cw-zoom{position:relative;border:none;background:rgba(255,255,255,.96);box-shadow:0 2px 10px rgba(40,120,130,.18);font-weight:800;color:#2d6a74;padding:0;display:flex;flex-direction:column;align-items:center;justify-content:center;white-space:nowrap;font-family:inherit;line-height:1.1}
.cw-find{opacity:0;pointer-events:none;transition:opacity .25s;height:40px;min-width:46px;border-radius:14px;padding:0 5px;font-size:11px;gap:1px}
.cw-find svg{width:18px;height:18px}
.cw-find.show{opacity:1;pointer-events:auto}
.cw-find b{position:absolute;right:-4px;top:-5px;min-width:17px;height:17px;border-radius:9px;background:#ff9a5a;color:#fff;font-size:11px;line-height:17px;text-align:center;box-shadow:0 0 0 2px #fff;display:none}
.cw-find.count b{display:block}
.cw-find.empty{color:#9db4b7;background:#edf3f3}
.cw-find.empty svg{filter:grayscale(1);opacity:.5}
.cw-find.empty b{background:#a9bcbf}
.cw-zoom{width:38px;height:38px;border-radius:50%;pointer-events:auto;font-size:11px}
.cw-zoom svg{width:23px;height:23px}
.cw-zoom i{display:block;width:10px;height:2.4px;border-radius:2px;background:#ffa04d;margin-bottom:3px}
.cw-zoom.in{box-shadow:0 0 0 2.5px #45c9c6,0 2px 10px rgba(40,120,130,.18)}
.cw-zoom.need{animation:cwNeed .8s ease-in-out infinite}
.cw-hid{position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 47px);transform:translateX(-50%);height:19px;padding:0 10px;border-radius:10px;background:#2d8f9c;color:#fff;font-size:12px;line-height:19px;font-weight:800;white-space:nowrap;box-shadow:0 0 0 2px rgba(255,255,255,.9),0 2px 8px rgba(40,120,130,.25);opacity:0;transition:opacity .25s,background .25s;pointer-events:none;z-index:6}
.cw-hid.show{opacity:1}
.cw-hid.all{background:#28a684}
.cw-hunt .cw-hint{top:calc(env(safe-area-inset-top,0px) + 72px)}
@media (max-width:350px){.cw-bucket{gap:3px}.cw-bucket canvas{width:30px;height:32px}.cw-done{font-size:14px;padding:0 11px}}
.cw-hint{position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 56px);transform:translate(-50%,-8px);background:rgba(255,255,255,.97);padding:8px 16px;border-radius:16px;opacity:0;transition:opacity .25s,transform .25s;pointer-events:none;font-size:14px;line-height:1.4;font-weight:800;width:max-content;max-width:88vw;text-align:center;box-shadow:0 4px 14px rgba(40,120,130,.18);z-index:7;color:#2a7480}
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
.cw-btns{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
.cw-btns .cw-btn{padding:12px 18px}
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
.cw-dots{display:flex;gap:6px;justify-content:center;margin:6px 0}.cw-dots i{width:8px;height:8px;border-radius:4px;background:#d4ebed}.cw-dots i.f{background:#3cc0d4;width:18px}
@keyframes cwFloat{0%{opacity:0;transform:translate(-50%,-30%) scale(.6)}15%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}100%{opacity:0;transform:translate(-50%,-160%) scale(1)}}
@keyframes cwPulse{0%,100%{transform:translateY(-5px) scale(1)}50%{transform:translateY(-5px) scale(1.07)}}
@keyframes cwBob{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
@keyframes cwNeed{0%,100%{box-shadow:0 0 0 3px #ffb45e,0 4px 14px rgba(200,130,40,.2)}50%{box-shadow:0 0 0 7px rgba(255,180,94,.45),0 4px 14px rgba(200,130,40,.2)}}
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
    find: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.2" fill="#e4f7fa" stroke="#3cc0d4" stroke-width="2.4"/><path d="M15.3 15.3l5 5" stroke="#ffb86b" stroke-width="3.4" stroke-linecap="round"/></svg>',
    oil: '<svg viewBox="0 0 48 48"><path d="M10 27c-3-8 4-14 12-13 5-6 17-3 17 6 5 6 1 15-8 15-7 5-19 1-21-8z" fill="#8d7746"/><path d="M15 23c1-4 5-6 9-5" stroke="#f3e6b8" stroke-width="3" stroke-linecap="round" fill="none"/><circle cx="33" cy="27" r="3" fill="#f6f1dc" opacity=".8"/><circle cx="27" cy="31" r="2" fill="#f6f1dc" opacity=".7"/></svg>',
    crust: '<svg viewBox="0 0 48 48"><path d="M8 26l6-11 13-4 12 7 2 12-9 9-15 1z" fill="#8f7f63"/><path d="M8 24l6-11 13-4 12 7 2 11-9 9-15 1z" fill="#c9b894"/><path d="M14 13l13-4 12 7" stroke="#efe4c8" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M22 10l2 11-8 6M24 21l10 3 5-6M34 24l-2 11" stroke="#7d6e54" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    zoom: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7" fill="#fff6ea" stroke="#ffa04d" stroke-width="2.2"/><path d="M15.8 15.8l4.6 4.6" stroke="#ffa04d" stroke-width="3.2" stroke-linecap="round"/><path d="M10.5 7.4v6.2M7.4 10.5h6.2" stroke="#2d6a74" stroke-width="2" stroke-linecap="round"/></svg>',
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
  // L = where the carpet is drawn right now (zoomed), BASE = the same at 1x, VP = the part of the screen the carpet may use
  const L = { W: 360, H: 640, cx: 0, cy: 0, cw: 300, ch: 500, sx: 1, sy: 1, aspect: 0.6 };
  const BASE = { cx: 0, cy: 0, cw: 300, ch: 500 }, VP = { x0: 0, y0: 56, x1: 360, y1: 490 };
  const V = { z: 1, anim: null, stale: false };    // zoom; its pan is L.cx/L.cy
  let S = null;                 // CarpetSim state + game-only fields (see newLevel)
  let carpetCanvas = null;      // clean carpet, device px
  let filmC, filmX, filmImg, wetC, wetX, wetImg, fmC, fmX, fmImg, fdC, fdX, fdImg;
  let foamTmp, foamTmpX, bubbleTile, bubblePat, foamScale = 1, foamStale = true, glowTile;
  let waterLUT = null;          // clear -> brown -> near black, 65 steps of [r,g,b,alpha]
  let tool = 'spray';
  let overlayOpen = false;
  let lastTs = 0, frameNo = 0, running = false;
  const particles = [];
  const P = { id: null, down: false, x: 0, y: 0, path: [], lastX: 0, lastY: 0, speed: 0 };
  // fingers: idle | wait (first finger, may become a pinch) | wash | pinch | pan (mouse) | dead (nothing until all fingers are up)
  const F = { mode: 'idle', pts: new Map(), wait: null, space: false, hover: null, last: null };
  const FX = { sprayLoad: 0, scrubAmt: 0, lather: 0, sqSpeed: 0, sqWet: 0, sqDirt: 0, lastVib: 0, lastPop: 0, lastCrack: -9, brushRot: 0, wetFade: 1 };

  // ------------------------------------------------------------------ tool sizes (css px)
  // zoomed in, tools grow on screen with sqrt(zoom), so they cover less carpet and work finer
  const sizes = () => Sim().toolSizes(save.up);
  const zk = () => Math.sqrt(V.z);
  const fine = () => V.z >= FINE_ZOOM;
  const sqHalfCss = () => sizes().blade * zk();
  const sprayRCss = () => sizes().spray * zk();
  const brushRCss = () => fine() ? FINE_R : sizes().brush * zk();
  function applyTools() {
    if (!S) return;
    V.stale = false;
    const k = 2 / (L.sx + L.sy);                  // css px -> cells
    Sim().setTools(S, {
      sprayR: sprayRCss() * k, sprayPow: sizes().sprayPow,
      brushR: brushRCss() * k, brushPow: sizes().brushPow,
      bladeHalf: sqHalfCss() * k
    });
  }

  // ------------------------------------------------------------------ DOM
  function el(tag, cls, html, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  function barPos(c) {
    for (let k = 1; k < BAR.length; k++) if (c <= BAR[k][0]) {
      const a = BAR[k - 1], b = BAR[k];
      return a[1] + (b[1] - a[1]) * (c - a[0]) / (b[0] - a[0]);
    }
    return 1;
  }
  function buildUI() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root.innerHTML = '';
    const wrap = el('div', 'cw-root', null, root);
    ui.wrap = wrap;
    cv = el('canvas', 'cw-canvas', null, wrap);
    ctx = cv.getContext('2d');

    const top = el('div', 'cw-top', null, wrap); ui.top = top;
    ui.level = el('div', 'cw-pill', T('第 {n} 张', { n: 1 }), top);
    const prog = el('div', 'cw-prog', null, top);
    ui.progFill = el('div', 'cw-prog-fill', null, prog);
    ui.progStars = [0.9, 0.95, 0.99].map((m) => {
      const mk = el('div', 'cw-prog-star', ICON.star(false), prog);
      mk.style.left = (barPos(m) * 100) + '%';
      return mk;
    });
    ui.progText = el('div', 'cw-prog-text', '0%', prog);
    ui.coinPill = el('div', 'cw-pill cw-coinpill', '<span class="cw-coin"></span><span>0</span>', top);
    ui.coinText = ui.coinPill.lastChild;
    ui.mute = el('button', 'cw-ibtn', ICON.sound, top);
    ui.mute.setAttribute('aria-label', T('静音'));
    ui.mute.addEventListener('click', () => {
      save.muted = !save.muted; store();
      try { audio().setMuted(save.muted); } catch (e) { /* ignore */ }
      ui.mute.innerHTML = save.muted ? ICON.mute : ICON.sound;
      if (!save.muted) aCall('tap');
    });

    const bar = el('div', 'cw-bar', null, wrap); ui.bar = bar;
    ui.upBtn = el('button', 'cw-side', ICON.up + '<span>' + T('升级') + '</span><i class="cw-dot"></i>', bar);
    ui.upDot = ui.upBtn.querySelector('.cw-dot');
    ui.tools = {};
    for (const [id, name] of [['spray', T('喷枪')], ['brush', T('刷子')], ['squeegee', T('刮板')]]) {
      const b = el('button', 'cw-tool', ICON[id] + '<span>' + name + '</span>', bar);
      b.addEventListener('click', () => { b.classList.remove('need'); setTool(id); aCall('tap'); });
      ui.tools[id] = b;
    }
    ui.bookBtn = el('button', 'cw-side', ICON.book + '<span>' + T('收藏') + '</span>', bar);
    ui.upBtn.addEventListener('click', () => { aCall('tap'); openUpgrades(); });
    ui.bookBtn.addEventListener('click', () => { aCall('tap'); openBook(); });

    // strip between carpet and tools: dirty-water bucket | finish | find dirt
    const strip = el('div', 'cw-strip', null, wrap); ui.strip = strip;
    ui.bucket = el('div', 'cw-bucket', null, strip);
    ui.bucketCv = makeCanvas(72, 76); ui.bucket.appendChild(ui.bucketCv);
    ui.bucketText = el('div', null, '', ui.bucket);
    ui.done = el('button', 'cw-done', T('收工'), strip);
    ui.done.addEventListener('click', () => { if (!ui.done.classList.contains('show')) return; aCall('tap'); finishLevel(false); });
    const right = el('div', 'cw-right', null, strip);
    ui.find = el('button', 'cw-find', ICON.find + '<span>' + T('找脏处') + '</span><b></b>', right);
    ui.findNum = ui.find.lastChild;
    ui.find.addEventListener('click', () => { if (!ui.find.classList.contains('show')) return; aCall('tap'); findDirt(); });
    ui.zoom = el('button', 'cw-zoom', ICON.zoom, right);
    ui.zoom.setAttribute('aria-label', T('放大'));
    ui.zoom.addEventListener('click', () => { aCall('tap'); toggleZoom(); });
    ui.hid = el('div', 'cw-hid', '', wrap);
    ui.hint = el('div', 'cw-hint', '', wrap);

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('lostpointercapture', onUp);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', onWheel, { passive: false });
    let gz = 1;                                    // trackpad pinch in desktop Safari
    cv.addEventListener('gesturestart', (e) => { e.preventDefault(); gz = V.z; });
    cv.addEventListener('gesturechange', (e) => { e.preventDefault(); if (S && !S.finished && F.mode === 'idle') { const p = localPt(e); zoomAt(gz * e.scale, p[0], p[1], 0); } });
    for (const n of ['touchend', 'touchcancel']) window.addEventListener(n, (e) => { if (e.touches && !e.touches.length) forgetFingers(); });
    window.addEventListener('blur', () => { F.space = false; forgetFingers(); });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', (e) => { if (e.key === ' ') { F.space = false; cv.style.cursor = ''; } });
    // a button clicked with the mouse must not keep the focus, or Space would press it again instead of panning
    wrap.addEventListener('click', (e) => { const b = document.activeElement; if (e.detail && b && b !== document.body && b.blur) b.blur(); });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
  }
  function setTool(id) {
    if (!ui.tools || !ui.tools[id]) return;
    dropInput();
    tool = id;
    for (const k in ui.tools) ui.tools[k].classList.toggle('on', k === id);
  }
  let needTimer = 0;
  function nudgeTool(id, ms) {
    for (const k in ui.tools) ui.tools[k].classList.toggle('need', k === id);
    clearTimeout(needTimer);
    needTimer = setTimeout(() => { for (const k in ui.tools) ui.tools[k].classList.remove('need'); }, ms);
  }
  function refreshHud() {
    if (!S) return;
    ui.level.textContent = T('第 {n} 张', { n: S.level });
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
    const barY = bb.top > 0 && bb.top < H ? bb.top : H - 104;
    ui.strip.style.bottom = Math.round(H - barY) + 'px';
    VP.x0 = 0; VP.x1 = W; VP.y0 = topY; VP.y1 = barY - STRIP_H;
    return { W, H, topY, botY: barY - STRIP_H };
  }
  function fitCarpet(m) {
    const availW = m.W - 20, availH = Math.max(120, m.botY - m.topY);
    let cw = availW, ch = cw / L.aspect;
    if (ch > availH) { ch = availH; cw = ch * L.aspect; }
    BASE.cw = Math.round(cw); BASE.ch = Math.round(ch);
    BASE.cx = Math.round((m.W - BASE.cw) / 2); BASE.cy = Math.round(m.topY + (availH - BASE.ch) / 2);
    resetView();
  }

  // ------------------------------------------------------------------ zoom and pan
  function resetView() { V.anim = null; setView(1, BASE.cx, BASE.cy); }
  // pan limits: a zoomed carpet may be pulled in from its edge by about a third of the screen
  function clampPan(z, x, y) {
    const lim = (v, len, a, b) => {
      const m = (b - a) * 0.35 * Math.min(1, (z - 1) * 2);
      return clamp(v, Math.min(b - m - len, a), Math.max(a + m, b - len));
    };
    return z <= 1 ? [BASE.cx, BASE.cy] : [lim(x, BASE.cw * z, VP.x0, VP.x1), lim(y, BASE.ch * z, VP.y0, VP.y1)];
  }
  function setView(z, x, y) {
    z = clamp(z, 1, MAX_ZOOM);
    const c = clampPan(z, x, y), ox = L.cx, oy = L.cy, k = BASE.cw * z / L.cw;
    V.z = z; L.cx = c[0]; L.cy = c[1]; L.cw = BASE.cw * z; L.ch = BASE.ch * z;
    if (S) { L.sx = L.cw / S.gw; L.sy = L.ch / S.gh; }
    for (const p of particles) { p.x = L.cx + (p.x - ox) * k; p.y = L.cy + (p.y - oy) * k; }   // drops and sparkles stay on their spot
    V.stale = true;                                // tools are re-measured when the next stroke starts
  }
  // zoom by keeping the carpet point under screen point (px, py) where it is
  function zoomAt(z, px, py, secs) {
    z = clamp(z, 1, MAX_ZOOM);
    const from = V.anim || { z1: V.z, x1: L.cx, y1: L.cy }, k = z / from.z1;
    goView(z, px - (px - from.x1) * k, py - (py - from.y1) * k, secs);
  }
  // zoom so that a cell comes to the middle of the play area
  function centreOn(z, gx, gy, secs) {
    z = clamp(z, 1, MAX_ZOOM);
    goView(z, (VP.x0 + VP.x1) / 2 - gx / S.gw * BASE.cw * z, (VP.y0 + VP.y1) / 2 - gy / S.gh * BASE.ch * z, secs);
  }
  function goView(z, x, y, secs) {
    const c = clampPan(z, x, y);
    if (!secs) { V.anim = null; setView(z, c[0], c[1]); return; }
    V.anim = { t: 0, dur: secs, z0: V.z, x0: L.cx, y0: L.cy, z1: z, x1: c[0], y1: c[1] };
  }
  function stepView(dt) {
    const a = V.anim;
    if (a) {
      a.t += dt;
      const p = clamp(a.t / a.dur, 0, 1), e = 1 - Math.pow(1 - p, 3), z = a.z0 * Math.pow(a.z1 / a.z0, e);
      const u = Math.abs(a.z1 - a.z0) > 1e-4 ? (z - a.z0) / (a.z1 - a.z0) : e;    // position follows the scale: no sideways drift
      if (p >= 1) V.anim = null;
      setView(p >= 1 ? a.z1 : z, lerp(a.x0, a.x1, u), lerp(a.y0, a.y1, u));
    }
    updateZoomBtn();
  }
  function updateZoomBtn() {
    const z = V.anim ? V.anim.z1 : V.z, t = z > 1.04 ? '<i></i>' + (Math.round(z * 10) / 10) + '×' : '';
    if (ui.zoomTxt === t) return;
    ui.zoomTxt = t;
    ui.zoom.innerHTML = t || ICON.zoom;
    ui.zoom.classList.toggle('in', !!t);
    if (t) ui.zoom.classList.remove('need');
  }
  function toggleZoom() {
    if (!S || S.finished || overlayOpen) return;
    dropInput();
    const p = F.last || [S.gw / 2, S.gh / 2];
    centreOn((V.anim ? V.anim.z1 : V.z) > 1.04 ? 1 : BTN_ZOOM, p[0], p[1], 0.24);
  }
  let zoomNudge = 0;
  function nudgeZoom(ms) {
    if (V.z > 1.04) return;
    ui.zoom.classList.add('need');
    clearTimeout(zoomNudge); zoomNudge = setTimeout(() => ui.zoom.classList.remove('need'), ms);
  }
  function sizeCanvas() {
    cv.width = Math.round(L.W * dpr); cv.height = Math.round(L.H * dpr);
    cv.style.width = L.W + 'px'; cv.style.height = L.H + 'px';
  }
  function onResize() {
    if (!S) return;
    const oldW = BASE.cw, oldH = BASE.ch, oldD = dpr, z = V.anim ? V.anim.z1 : V.z;
    const mid = toGrid((VP.x0 + VP.x1) / 2, (VP.y0 + VP.y1) / 2);
    if (root.clientWidth !== L.W || root.clientHeight !== L.H) dropInput();
    const m = measure(); fitCarpet(m); sizeCanvas();
    if (z > 1) centreOn(z, mid[0], mid[1]);        // keep looking at the same spot
    applyTools();
    if (Math.abs(BASE.cw - oldW) > 2 || Math.abs(BASE.ch - oldH) > 2 || oldD !== dpr) { renderCarpetArt(S.patternId, S.artSeed); prepareSpecks(); }
  }
  function prepareSpecks() {
    const C = window.CarpetClose;
    try { S.spotsArt = C ? C.prepare(carpetCanvas, S.hid, S.gw, S.gh, Sim().params(S.level).sneak) : null; }
    catch (e) { S.spotsArt = null; if (window.console) console.error(e); }
  }
  function renderCarpetArt(patternId, seed) {
    const w = Math.round(BASE.cw * dpr), h = Math.round(BASE.ch * dpr);
    try { carpetCanvas = window.CarpetPatterns.render(patternId, w, h, seed); }
    catch (e) { carpetCanvas = makeCanvas(w, h); const x = carpetCanvas.getContext('2d'); x.fillStyle = '#7fc8d8'; x.fillRect(0, 0, w, h); }
    foamScale = Math.min(dpr, 1.5);
    foamTmp = makeCanvas(Math.round(BASE.cw * foamScale), Math.round(BASE.ch * foamScale));
    foamTmpX = foamTmp.getContext('2d'); foamStale = true;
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
  // soft-edged white square, used for "this section is clean" shines
  function makeGlowTile() {
    const T = 48, c = makeCanvas(T, T), x = c.getContext('2d'), im = x.createImageData(T, T);
    for (let y = 0; y < T; y++) for (let k = 0; k < T; k++) {
      const u = Math.min(k, T - 1 - k) / (T * 0.28), v = Math.min(y, T - 1 - y) / (T * 0.28);
      const a = Math.min(1, u) * Math.min(1, v), i = (y * T + k) * 4;
      im.data[i] = im.data[i + 1] = 255; im.data[i + 2] = 250; im.data[i + 3] = 255 * a * a * (3 - 2 * a);
    }
    x.putImageData(im, 0, 0);
    return c;
  }
  // crack lines for dry mud clods: distance to the nearest cell border of a small wrapped Worley tile, 0 = crack
  const CT = 64;
  let crackTile = null;
  function makeCrackTile() {
    const r = mulberry(99), n = 9, pts = [], t = new Float32Array(CT * CT);
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) pts.push([(gx + 0.15 + 0.7 * r()) * CT / n, (gy + 0.15 + 0.7 * r()) * CT / n]);
    for (let y = 0; y < CT; y++) for (let x = 0; x < CT; x++) {
      let a = 1e9, b = 1e9;
      for (const p of pts) {
        let dx = Math.abs(x - p[0]), dy = Math.abs(y - p[1]);
        if (dx > CT / 2) dx = CT - dx; if (dy > CT / 2) dy = CT - dy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      t[y * CT + x] = Math.min(1, (b - a) / 1.5);
    }
    return t;
  }

  // ------------------------------------------------------------------ level setup
  function newLevel() {
    const level = save.level;
    dropInput(); S = null; F.last = null;
    const m = measure();
    L.aspect = clamp((m.W - 20) / Math.max(120, m.botY - m.topY), 0.52, 0.8);
    fitCarpet(m); sizeCanvas();
    const gw = clamp(Math.round(BASE.cw / 2), 150, 220);
    const gh = Math.max(60, Math.round(gw * BASE.ch / BASE.cw));
    const n = gw * gh;
    const seed = ((level * 2654435761) ^ 0x5eed1234) >>> 0;
    let patternId = 'default';
    try { patternId = window.CarpetPatterns.pickForLevel(level); } catch (e) { /* fallback colour */ }
    renderCarpetArt(patternId, seed);

    // carpet coverage per cell (fringe gaps / rounded corners are transparent) + wet fibre colours for the multiply layer
    const small = makeCanvas(gw, gh), sx = small.getContext('2d');
    sx.imageSmoothingEnabled = true;
    sx.drawImage(carpetCanvas, 0, 0, gw, gh);
    const cd = sx.getImageData(0, 0, gw, gh).data;
    const mask = new Float32Array(n), wetCol = new Uint8ClampedArray(n * 3);
    for (let i = 0; i < n; i++) {
      const ca = cd[i * 4 + 3] / 255;
      mask[i] = ca < 0.04 ? 0 : ca > 0.96 ? 1 : ca;
      for (let k = 0; k < 3; k++) {
        const v = cd[i * 4 + k] / 255;
        wetCol[i * 3 + k] = Math.round(255 * lerp(1, 0.18 + 0.68 * Math.pow(v, 0.75), mask[i]));
      }
    }
    let d = null;
    try { d = window.CarpetPatterns.dirt(gw, gh, seed, level); } catch (e) { d = null; }
    if (!d || !d.grime || d.grime.length !== n) d = { grime: new Float32Array(n).fill(0.7), stain: new Float32Array(n), tint: [96, 84, 66] };
    let detail = null;                            // how busy the pattern is, so that hidden specks can hide in it
    try { if (window.CarpetClose && Sim().params(level).hidden) detail = window.CarpetClose.detail(carpetCanvas, gw, gh); } catch (e) { detail = null; }
    S = Sim().create({ gw, gh, level, seed, dirt: d, mask, detail });
    Object.assign(S, {
      gw, gh, n, level, patternId, artSeed: seed, wetCol, cover: mask,
      time: 0, milestones: 0, finished: false, ending: null, result: false,
      items: [], found: 0, coinsFound: 0,
      secQ: [], secN: 0, shines: [], spots: null,
      finds: level >= 12 ? 2 : 3, hinted: null,    // 找脏处 uses left once 90 % is reached; the speck it circled last
      hidFound: 0, huntSaid: false, pickT: -9, hidTxt: null,
      hintT: 0, hintLast: -99, hintN: {},
      bucketC: 0, bucketL: 0, bucketKey: '', outSeen: 0, drainAcc: 0, drainT: -9
    });
    FX.wetFade = 1;
    resetView();
    applyTools();
    prepareSpecks();
    waterLUT = makeWaterLUT(S.waterCol);

    // overlay canvases (grid res)
    filmC = makeCanvas(gw, gh); filmX = filmC.getContext('2d'); filmImg = filmX.createImageData(gw, gh);
    wetC = makeCanvas(gw, gh); wetX = wetC.getContext('2d'); wetImg = wetX.createImageData(gw, gh);
    fmC = makeCanvas(gw, gh); fmX = fmC.getContext('2d'); fmImg = fmX.createImageData(gw, gh);
    fdC = makeCanvas(gw, gh); fdX = fdC.getContext('2d'); fdImg = fdX.createImageData(gw, gh);
    const wd = wetImg.data, md = fmImg.data;
    for (let i = 0; i < n; i++) {
      wd[i * 4] = wetCol[i * 3]; wd[i * 4 + 1] = wetCol[i * 3 + 1]; wd[i * 4 + 2] = wetCol[i * 3 + 2];
      md[i * 4] = md[i * 4 + 1] = md[i * 4 + 2] = 255;
    }
    placeItems(mulberry(seed ^ 0xabcdef));
    Sim().measure(S);
    markAll();
    updateImages();
    S.before = snapshot(false);                   // "before" picture for the result comparison
    particles.length = 0;
    updateProgress(true);
    updateBucket(true);
    refreshHud();
    if (window.Plat) window.Plat.levelStart(level, 'level');
  }
  function markAll() { S.rowDirty.fill(1); S.dMin = 0; S.dMax = S.gh - 1; }
  function snapshot(withItems) {
    const bs = Math.min(dpr, 1.5);
    const c = makeCanvas(Math.round(BASE.cw * bs), Math.round(BASE.ch * bs)), x = c.getContext('2d');
    x.scale(bs, bs);
    drawStack(x, 0, 0, BASE.cw, BASE.ch, withItems, 1);
    return c;
  }
  function placeItems(rr) {
    const { gw, gh, deep0 } = S;
    const count = 1 + Math.floor(rr() * 3);            // 1..3, always under the deepest dirt
    const cand = [];
    const m = Math.round(gw * 0.12);
    for (let k = 0; k < 400; k++) {
      const x = m + Math.floor(rr() * (gw - 2 * m)), y = m + Math.floor(rr() * (gh - 2 * m));
      let s = 0, lo = 9;
      for (let yy = -4; yy <= 4; yy += 2) for (let xx = -4; xx <= 4; xx += 2) { const v = deep0[(y + yy) * gw + x + xx]; s += v; if (v < lo) lo = v; }
      cand.push([s / 25 + lo, x, y]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    const pool = ITEMS.slice(1);
    for (const [, x, y] of cand) {
      if (S.items.length >= count) break;
      if (S.items.some(it => Math.hypot(it.gx - x, it.gy - y) < gw * 0.28)) continue;
      const isCoin = S.items.length === 0 ? rr() < 0.5 : rr() < 0.35;
      const type = isCoin ? 'coin' : pool[Math.floor(rr() * pool.length)].id;
      S.items.push({ type, gx: x + 0.5, gy: y + 0.5, rot: (rr() - 0.5) * 0.8, state: 0, t: 0 });
    }
  }
  function toGrid(px, py) { return [(px - L.cx) / L.sx, (py - L.cy) / L.sy]; }
  function cellAt(gx, gy) { const x = gx | 0, y = gy | 0; return gx < 0 || gy < 0 || x >= S.gw || y >= S.gh ? -1 : y * S.gw + x; }

  // ------------------------------------------------------------------ dirty-water colour: clear -> beige brown -> near black
  const LN = 64;
  function makeWaterLUT(wc) {
    const mid = [wc[0] * 0.9, wc[1] * 0.87, wc[2] * 0.8];
    const dark = [wc[0] * 0.58, wc[1] * 0.54, wc[2] * 0.48];
    const stops = [[0, 186, 216, 228, 0.07], [0.08, 178, 176, 160, 0.26], [0.26, mid[0], mid[1], mid[2], 0.62], [0.6, dark[0], dark[1], dark[2], 0.84], [1, dark[0] * 0.8, dark[1] * 0.8, dark[2] * 0.8, 0.92]];
    const t = new Float32Array((LN + 1) * 4);
    for (let k = 0; k <= LN; k++) {
      const c = k / LN; let j = 1; while (j < stops.length - 1 && c > stops[j][0]) j++;
      const a = stops[j - 1], b = stops[j], f = (c - a[0]) / (b[0] - a[0]);
      for (let q = 0; q < 4; q++) t[k * 4 + q] = lerp(a[q + 1], b[q + 1], f);
    }
    return t;
  }
  function waterRGB(c, light) {
    const k = Math.round(clamp(c, 0, 1) * LN) * 4, m = light || 0;
    return [lerp(waterLUT[k], 255, m) | 0, lerp(waterLUT[k + 1], 255, m) | 0, lerp(waterLUT[k + 2], 255, m) | 0];
  }

  // ------------------------------------------------------------------ overlay images (only dirty rows)
  // Per cell, bottom to top: deep dirt, stain/oil, loosened dirt, dry dust, mud clods, water, highlights. Foam is a separate layer.
  const DN = 255, DMAX = 3.6;
  const deepA = new Float32Array(DN + 1);
  for (let k = 0; k <= DN; k++) deepA[k] = 1 - Math.exp(-1.9 * Math.pow(k / DN * DMAX, 0.8));
  function updateImages() {
    if (S.dMin > S.dMax) return;
    const { gw, surf, deep, stain, kind, soft, crust, loose, foam, soak, water, waterDirt, sheen, flash, nz, nz2, rowDirty, tint, stainCol, oilCol, crustCol, looseCol } = S;
    const cover = S.cover, lut = waterLUT;
    const fd = filmImg.data, wd = wetImg.data, md = fmImg.data, dd = fdImg.data;
    const y0 = Math.max(0, S.dMin), y1 = Math.min(S.gh - 1, S.dMax), sh = gw * 2 + 2;
    for (let y = y0; y <= y1; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      const o = y * gw, cty = (y % CT) * CT;
      for (let x = 0; x < gw; x++) {
        const i = o + x, p = i * 4, cov = cover[i];
        if (cov <= 0) { fd[p + 3] = 0; wd[p + 3] = 0; md[p + 3] = 0; dd[p + 3] = 0; continue; }
        const w = water[i], f = foam[i], lo = loose[i], n1 = nz[i], n2 = nz2[i];
        let so = soak[i]; if (so > 1) so = 1;
        // "soaked through" reads as a clear step around 0.5
        let wet = (so - 0.22) / 0.34; wet = wet <= 0 ? 0 : wet >= 1 ? 1 : wet * wet * (3 - 2 * wet);
        let r = 0, g = 0, b = 0, a = 0;
        // --- deep dirt soaked into the pile: thicker = darker and more opaque, wet = darker still
        const d = deep[i];
        if (d > 0.01) {
          let k = d / DMAX * DN | 0; if (k > DN) k = DN;
          let al = deepA[k] * (0.93 + 0.14 * n1); if (al > 0.97) al = 0.97;
          const q = d > 3 ? 1 : d / 3;
          const sd = (1.08 - 0.3 * q) * (1.06 - 0.38 * wet) * (0.9 + 0.2 * n2);
          r = (tint[0] + 6) * sd * al; g = (tint[1] + 6) * sd * al; b = (tint[2] + 10) * sd * al; a = al;
        }
        // --- stains
        const st = stain[i];
        if (st > 0.01) {
          if (kind[i] === 2) {
            // oil: glossy yellow-brown patch; soaking in foam makes it paler and bubbly
            const s = soft[i];
            let al = st * 2; al = al / (0.4 + al) * 1.08; if (al > 0.95) al = 0.95; al *= 1 - 0.26 * s;
            const sp = (0.92 + 0.16 * n2) * (1 - 0.16 * wet * (1 - s));
            let cr = lerp(oilCol[0], 206, s * 0.6) * sp, cg = lerp(oilCol[1], 190, s * 0.6) * sp, cb = lerp(oilCol[2], 138, s * 0.6) * sp;
            const up = x > 1 && y > 1 ? stain[i - sh] : 0;
            let h = (st - up) * 0.4; h = h < 0 ? 0 : h > 0.24 ? 0.24 : h;
            const wv = Math.sin(x * 0.16 + y * 0.1 + Math.sin(y * 0.13) * 1.4);
            if (wv > 0.72) h += (wv - 0.72) * 0.9 * (st > 0.6 ? 1 : st / 0.6) * (1 - 0.6 * s);
            if (s > 0.15 && n1 > 0.72) h += (n1 - 0.72) * 2.2 * s;
            if (h > 0.7) h = 0.7;
            cr += (255 - cr) * h; cg += (250 - cg) * h; cb += (225 - cb) * h;
            r = cr * al + r * (1 - al); g = cg * al + g * (1 - al); b = cb * al + b * (1 - al); a = al + a * (1 - al);
          } else {
            let al = deepA[Math.min(DN, st * 1.35 / DMAX * DN | 0)]; al *= 0.9 + 0.12 * n1; if (al > 0.96) al = 0.96;
            const sd = (1.12 - 0.27 * (st > 1.5 ? 1 : st / 1.5)) * (1.06 - 0.22 * wet) * (0.92 + 0.16 * n2);
            r = stainCol[0] * sd * al + r * (1 - al); g = stainCol[1] * sd * al + g * (1 - al); b = stainCol[2] * sd * al + b * (1 - al); a = al + a * (1 - al);
          }
        }
        // --- loosened dirt lying in the pile (murky haze when there is no foam over it)
        if (lo > 0.01) {
          const al = lo * (0.5 + 0.18 * n2) * (f > 0.3 ? 0.6 : 1), sd = 1.05 - 0.25 * lo;
          r = looseCol[0] * sd * al + r * (1 - al); g = looseCol[1] * sd * al + g * (1 - al); b = looseCol[2] * sd * al + b * (1 - al); a = al + a * (1 - al);
        }
        // --- caked grime on top: dark brown, nearly hides the pattern, the first thing to lift
        const su = surf[i];
        if (su > 0.01) {
          const al = su * (0.62 + 0.2 * n1) * (1 - 0.35 * wet) * (1 - 0.55 * (st > 1 ? 1 : st)), v = 0.86 + 0.2 * n2;
          r = tint[0] * v * al + r * (1 - al); g = tint[1] * v * al + g * (1 - al); b = tint[2] * v * al + b * (1 - al); a = al + a * (1 - al);
        }
        // --- dry mud clods: raised, lit from the top-left, cracked
        const c = crust[i];
        const cu = x > 0 && y > 0 ? crust[i - gw - 1] : 0;
        if (c > 0.02) {
          let al = c / 0.3; al = al > 1 ? 1 : al * al * (3 - 2 * al);
          const cd2 = x < gw - 1 && y < S.gh - 1 ? crust[i + gw + 1] : 0;
          let li = 0.98 + 0.12 * (n2 - 0.5) + (c - cu) * 0.6 + (cd2 - c) * 0.45;
          const ck = crackTile[cty + x % CT];
          if (ck < 1) li *= 0.62 + 0.38 * ck;
          if (li < 0.55) li = 0.55; else if (li > 1.28) li = 1.28;
          li *= 1 - 0.2 * wet;
          let cr = crustCol[0] * li, cg = crustCol[1] * li, cb = crustCol[2] * li;
          if (cr > 246) cr = 246; if (cg > 238) cg = 238; if (cb > 222) cb = 222;
          r = cr * al + r * (1 - al); g = cg * al + g * (1 - al); b = cb * al + b * (1 - al); a = al + a * (1 - al);
        }
        if (cu > 0.2 && c < 0.2) {                   // little cast shadow
          const al = (cu > 1 ? 1 : cu) * 0.4 * (1 - c * 5);
          r = 40 * al + r * (1 - al); g = 38 * al + g * (1 - al); b = 34 * al + b * (1 - al); a = al + a * (1 - al);
        }
        // --- water film: clear glass when clean, near black when loaded
        if (w > 0.004) {
          const wm = w > 1 ? 1 : w, wq = wm * (2 - wm);
          let k = waterDirt[i] * LN + 0.5 | 0; k = (k > LN ? LN : k) * 4;
          const wa = wq * lut[k + 3];
          r = lut[k] * wa + r * (1 - wa); g = lut[k + 1] * wa + g * (1 - wa); b = lut[k + 2] * wa + b * (1 - wa); a = wa + a * (1 - wa);
          const up = y > 0 && x > 0 ? water[i - gw - 1] : w;
          let h = (w - up) * 0.55; h = h < 0 ? 0 : h > 0.45 ? 0.45 : h;
          if (n2 > 0.84) h += wm * (n2 - 0.84) * 0.5;
          if (h > 0) { r = 255 * h + r * (1 - h); g = 255 * h + g * (1 - h); b = 255 * h + b * (1 - h); a = h + a * (1 - h); }
        }
        // --- fresh jet streak / squeegee sheen
        const hl = flash[i] * 0.14 + sheen[i] * (0.05 + (n1 > 0.75 ? (n1 - 0.75) * 0.4 : 0));
        if (hl > 0.004) { r = 255 * hl + r * (1 - hl); g = 255 * hl + g * (1 - hl); b = 255 * hl + b * (1 - hl); a = hl + a * (1 - hl); }
        if (a > 0.003) { const ia = 1 / a; fd[p] = r * ia; fd[p + 1] = g * ia; fd[p + 2] = b * ia; fd[p + 3] = a * cov * 255; } else fd[p + 3] = 0;
        // --- wet fibres (multiply): saturated and darker once soaked through
        let wa2 = so * 0.18 + wet * 0.5 + (w > 1 ? 1 : w) * 0.22;
        if (wa2 > 1) wa2 = 1;
        wd[p + 3] = wa2 * 190 * cov;
        // --- foam mask + how full of dirt the foam is (stays white for long, brown only when nearly full)
        let fa = 0;
        if (f > 0.03) { const t = (f - 0.03) / 0.3; fa = t >= 1 ? 1 : t * t * (3 - 2 * t); }
        fa *= cov;
        md[p + 3] = fa * 252;
        if (fa > 0) {
          let q = lo + (w > 0.1 ? waterDirt[i] * 0.12 : 0); if (q > 1) q = 1;
          const q2 = q * q;
          dd[p] = 214 - 100 * q2; dd[p + 1] = 190 - 108 * q2; dd[p + 2] = 150 - 104 * q2;
          dd[p + 3] = (0.1 * q + 0.46 * q2 * q2) * (0.86 + 0.14 * n1) * 255;
        } else dd[p + 3] = 0;
      }
    }
    const h = y1 - y0 + 1;
    filmX.putImageData(filmImg, 0, 0, 0, y0, gw, h);
    wetX.putImageData(wetImg, 0, 0, 0, y0, gw, h);
    fmX.putImageData(fmImg, 0, 0, 0, y0, gw, h);
    fdX.putImageData(fdImg, 0, 0, 0, y0, gw, h);
    S.dMin = S.gh; S.dMax = -1; foamStale = true;
  }

  // ------------------------------------------------------------------ particles
  // types: 0 mist, 1 drip (dirty water), 2 bubble, 3 sparkle, 4 pop ring, 5 water droplet, 6 mud crumb
  function spawn(type, x, y, vx, vy, life, size, color) {
    if (particles.length > 420) particles.shift();
    particles.push({ type, x, y, vx, vy, life, max: life, size, color });
  }
  function spawnDrip(gx, gy, vx, vy, dirt) {
    const x = L.cx + gx * L.sx, y = L.cy + gy * L.sy;
    const a = Math.random() * Math.PI * 2, s = 20 + Math.random() * 60, c = waterRGB(dirt, 0.1);
    spawn(1, x, y, Math.cos(a) * s + vx, Math.sin(a) * s + vy, 0.25 + Math.random() * 0.3, 1.1 + Math.random() * 1.7, `rgb(${c[0]},${c[1]},${c[2]})`);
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
          c.fillStyle = p.color || (p.type === 0 ? '#f4fdff' : '#d6f3fb');
          c.beginPath(); c.arc(p.x, p.y, p.size * (0.6 + 0.4 * t), 0, Math.PI * 2); c.fill();
          if (p.type === 5 && p.size > 1.6) { c.fillStyle = '#ffffff'; c.beginPath(); c.arc(p.x - p.size * 0.3, p.y - p.size * 0.3, p.size * 0.35, 0, Math.PI * 2); c.fill(); }
          break;
        }
        case 1: {
          c.globalAlpha = Math.min(1, t * 2) * 0.75;
          c.fillStyle = p.color || '#bfe3ee';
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
        case 6: {
          c.globalAlpha = Math.min(1, t * 2);
          c.fillStyle = p.color;
          const s = p.size;
          c.beginPath(); c.moveTo(p.x - s, p.y); c.lineTo(p.x - s * 0.2, p.y - s); c.lineTo(p.x + s, p.y - s * 0.2); c.lineTo(p.x + s * 0.3, p.y + s); c.closePath(); c.fill();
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
  function drawStack(c, x, y, w, h, withItems, zoom) {
    c.imageSmoothingEnabled = true;
    try { c.imageSmoothingQuality = 'low'; } catch (e) { /* older */ }
    c.drawImage(carpetCanvas, x, y, w, h);
    if (withItems !== false) drawHiddenItems(c, x, y, w / S.gw, h / S.gh);
    if (S.spotsArt) window.CarpetClose.drawSpots(c, S.spotsArt, { cx: x, cy: y, sx: w / S.gw, sy: h / S.gh }, zoom);   // under the dirt and water
    if (FX.wetFade > 0.01) {
      c.globalAlpha = FX.wetFade;
      c.globalCompositeOperation = 'multiply';
      c.drawImage(wetC, x, y, w, h);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    c.drawImage(filmC, x, y, w, h);
    if (foamTmp && (S.foamSum > 0.05 || (P.id !== null && tool === 'brush'))) {
      const fx = foamTmpX, fw = foamTmp.width, fh = foamTmp.height;
      if (foamStale) {
        foamStale = false;
        fx.globalCompositeOperation = 'source-over';
        fx.clearRect(0, 0, fw, fh);
        fx.imageSmoothingEnabled = true;
        fx.drawImage(fmC, 0, 0, fw, fh);
        fx.globalCompositeOperation = 'source-in';
        fx.fillStyle = bubblePat; fx.fillRect(0, 0, fw, fh);
        fx.globalCompositeOperation = 'source-atop';
        fx.drawImage(fdC, 0, 0, fw, fh);
        fx.globalCompositeOperation = 'source-over';
      }
      c.drawImage(foamTmp, x, y, w, h);
    }
  }
  function drawHiddenItems(c, x, y, sx, sy) {
    for (const it of S.items) {
      if (it.state !== 0) continue;
      const px = x + it.gx * sx, py = y + it.gy * sy, size = 26 * sx * S.gw / BASE.cw;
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
  let bowVol = new Float32Array(0);
  const bowThick = (w) => Math.min(12, 1.35 * Math.sqrt(Math.max(0, w)));
  function drawBow(c) {
    // dirty-water wave carried in front of the blade: thickness = load, colour = how black the water is
    const B = S.blade, K = B.K;
    if (!K || !B.wl) return;
    const cx = B.x, cy = B.y, nx = B.nx, ny = B.ny;
    if (bowVol.length < K) bowVol = new Float32Array(K);
    const vol = bowVol;
    let tw = 0, td = 0;
    for (let k = 0; k < K; k++) { tw += B.wl[k]; td += B.dl[k]; vol[k] = B.wl[k] + 0.3 * B.dl[k]; }
    if (tw < 0.4) return;
    const conc = clamp(td / Math.max(tw, 1e-3), 0, 1);
    const col = waterRGB(conc);
    const front = [], back = [];
    const step = Math.max(1, Math.floor(K / 40));
    const edge = (k, kk) => {
      let s = 0, m = 0;
      for (let j = Math.max(0, k - 5); j <= Math.min(K - 1, k + 5); j++) { s += vol[j]; m++; }
      const e = Math.min(k, K - 1 - k) / Math.max(1, K * 0.12);     // rounded towards the blade ends
      const th = bowThick(s / m) * (e < 1 ? 0.35 + 0.65 * Math.sqrt(e) : 1);
      const [px, py] = Sim().slotPos(S, k, cx, cy);
      const wob = Math.sin(kk * 0.22 + frameNo * 0.12) * 0.08 * th;
      front.push([L.cx + (px + nx * (0.5 + th + wob)) * L.sx, L.cy + (py + ny * (0.5 + th + wob)) * L.sy]);
      back.push([L.cx + (px + nx * 0.25) * L.sx, L.cy + (py + ny * 0.25) * L.sy]);
    };
    for (let k = 0; k < K; k += step) edge(k, k);
    if ((K - 1) % step) edge(K - 1, K - 1);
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
    const al = 0.55 + 0.38 * Math.sqrt(conc);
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
    else drawSqueegeeTool(c, x, y, S.blade.nx, S.blade.ny, sqHalfCss());
    c.restore();
  }
  // zoomed in, handles are short and see-through: the player is looking for something under them
  const near = () => clamp((V.z - 1) / 0.8, 0, 1);
  function drawSprayTool(c, x, y) {
    const near1 = near(), hk = 1 - 0.5 * near1;
    const nzX = x + 30 * hk, nzY = y - 118 * hk;            // nozzle tip, up-right of the impact point
    const R = sprayRCss();
    c.globalAlpha = 1 - 0.35 * near1;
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
    const bx = nzX - ux * 70 * hk, by = nzY - uy * 70 * hk;
    c.globalAlpha = 1 - 0.55 * near1;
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
    if (fine()) { drawFineBrush(c, x, y, R, rot); return; }
    // handle (up-right)
    const near1 = near(), hk = 1 - 0.4 * near1;
    c.lineCap = 'round'; c.globalAlpha = 1 - 0.5 * near1;
    const hx = x + Math.max(52 * hk, R * 0.8), hy = y - Math.max(74 * hk, R * 1.1);
    c.strokeStyle = 'rgba(30,70,80,0.15)'; c.lineWidth = 13;
    c.beginPath(); c.moveTo(x + 6, y + 4); c.lineTo(hx + 6, hy + 4); c.stroke();
    c.strokeStyle = '#3cc0d4'; c.lineWidth = 11;
    c.beginPath(); c.moveTo(x + R * 0.45, y - R * 0.6); c.lineTo(hx, hy); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x + R * 0.45 - 2, y - R * 0.6 - 2); c.lineTo(hx - 2, hy - 2); c.stroke();
    c.globalAlpha = 1;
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
  // detailing brush: a small open ring of bristles, so the speck under it stays in view
  function drawFineBrush(c, x, y, R, rot) {
    c.lineCap = 'round';
    const ex = x + R + 26, ey = y - R - 34, ax = x + R * 0.66, ay = y - R * 0.75;
    c.globalAlpha = 0.5;
    c.strokeStyle = '#3cc0d4'; c.lineWidth = 7; c.beginPath(); c.moveTo(ax, ay); c.lineTo(ex, ey); c.stroke();
    c.strokeStyle = '#ffffff'; c.lineWidth = 2; c.beginPath(); c.moveTo(ax - 1, ay - 1.5); c.lineTo(ex - 1, ey - 1.5); c.stroke();
    c.globalAlpha = 1;
    c.save(); c.translate(x, y); c.rotate(rot * 1.6);
    c.fillStyle = 'rgba(255,184,107,0.1)'; c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.fill();
    for (let k = 0; k < 20; k++) {
      const a = k / 20 * Math.PI * 2, u = Math.cos(a), v = Math.sin(a);
      c.strokeStyle = k % 2 ? 'rgba(255,250,238,0.95)' : 'rgba(228,208,176,0.95)'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(u * (R - 1), v * (R - 1)); c.lineTo(u * (R - 6.5), v * (R - 6.5)); c.stroke();
    }
    c.strokeStyle = 'rgba(255,160,77,0.95)'; c.lineWidth = 2.6; c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.stroke();
    c.restore();
  }
  function drawSqueegeeTool(c, x, y, nx, ny, half) {
    const tx = -ny, ty = nx;                      // blade direction
    // handle points to the trailing side (opposite of motion), angled a bit to the right/up
    let hx = -nx, hy = -ny;
    hx = hx * 0.85 + 0.35; hy = hy * 0.85 - 0.35;
    const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
    const near1 = near(), ex = x + hx * 78 * (1 - 0.4 * near1), ey = y + hy * 78 * (1 - 0.4 * near1);
    c.globalAlpha = 1 - 0.55 * near1;
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(30,70,80,0.16)'; c.lineWidth = 8;
    c.beginPath(); c.moveTo(x + 4, y + 6); c.lineTo(ex + 4, ey + 6); c.stroke();
    c.strokeStyle = '#a9bec2'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(x - nx * 6, y - ny * 6); c.lineTo(ex, ey); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(x - nx * 6 - 1, y - ny * 6 - 1.5); c.lineTo(ex - 1, ey - 1.5); c.stroke();
    c.fillStyle = '#ffb86b'; c.beginPath(); c.arc(ex, ey, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.5)'; c.beginPath(); c.arc(ex - 2, ey - 2, 2.4, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1 - 0.25 * near1;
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
    const zoomed = V.z > 1.001, clip = zoomed ? clipBox() : null;
    if (zoomed) { c.save(); rr(c, clip.x, clip.y, clip.w, clip.h, 14); c.clip(); }   // the bars above and below stay readable
    drawCarpetFrame(c);
    drawStack(c, L.cx, L.cy, L.cw, L.ch, true, V.z);
    if (S.spotsArt) window.CarpetClose.drawPile(c, L, V.z, clip);
    // bow wave in front of the blade
    if (P.id !== null && tool === 'squeegee' && S.blade.active) drawBow(c);
    drawShines(c);
    if (S.ending) drawEnding(c);
    drawPoppingItems(c);
    drawParticles(c);
    if (S.spots) drawSpots(c);
    drawTool(c);
    if (zoomed) {
      c.restore();
      c.strokeStyle = 'rgba(69,201,198,' + (0.55 * Math.min(1, (V.z - 1) * 4)).toFixed(2) + ')'; c.lineWidth = 2;
      rr(c, clip.x, clip.y, clip.w, clip.h, 14); c.stroke();
    }
  }
  function clipBox() { return { x: 3, y: VP.y0 - 3, w: L.W - 6, h: VP.y1 - VP.y0 + 4 }; }

  // ------------------------------------------------------------------ section shine, dirt finder, finishing glint
  function stepSectionsQueue() {
    const list = Sim().takeSections(S);
    if (list && list.length) for (const b of list) S.secQ.push(b);
  }
  function stepShines(dt) {
    S.secT = Math.max(0, (S.secT || 0) - dt);
    if (S.secQ.length && S.secT <= 0) {
      const b = S.secQ.shift();
      S.secT = 0.14;                               // several at once ring one after another
      S.shines.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, t: 0 });
      aCall('section', S.secN++);
      vibrate(4);
      const w = (b.x1 - b.x0) * L.sx, h = (b.y1 - b.y0) * L.sy;
      for (let k = 0; k < 4; k++) sparkleBurst(L.cx + b.x0 * L.sx + Math.random() * w, L.cy + b.y0 * L.sy + Math.random() * h, 1, 0);
    }
    for (let k = S.shines.length - 1; k >= 0; k--) if ((S.shines[k].t += dt / 0.8) >= 1) S.shines.splice(k, 1);
  }
  function drawShines(c) {
    for (const s of S.shines) {
      if (s.spot) {                                // a hidden speck came out: small clean flash
        const x = L.cx + s.spot.x * L.sx, y = L.cy + s.spot.y * L.sy, R = s.spot.r * L.sx * 2 + 8, a = 1 - s.t;
        c.globalAlpha = a * 0.7; c.drawImage(glowTile, x - R * 1.3, y - R * 1.3, R * 2.6, R * 2.6);
        c.globalAlpha = a; c.strokeStyle = '#ffffff'; c.lineWidth = 3 * a + 0.5;
        c.beginPath(); c.arc(x, y, R * (0.6 + 1.3 * s.t), 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1;
        continue;
      }
      const x = L.cx + s.x0 * L.sx, y = L.cy + s.y0 * L.sy, w = (s.x1 - s.x0) * L.sx, h = (s.y1 - s.y0) * L.sy;
      c.globalAlpha = Math.sin(Math.min(1, s.t) * Math.PI) * 0.5;
      c.drawImage(glowTile, x - w * 0.08, y - h * 0.08, w * 1.16, h * 1.16);
      c.globalAlpha = 1;
      glint(c, x, y, w, h, s.t, 0.5, 0.35);
    }
  }
  // diagonal band of light crossing a rectangle, t 0..1
  function glint(c, x, y, w, h, t, strength, width) {
    const len = w + h, p = t * (1 + width * 2) - width, ux = 0.5 * len, uy = 0.5 * len;
    const a = clamp(p - width / 2, 0, 1), b = clamp(p, 0, 1), d = clamp(p + width / 2, 0, 1);
    if (d <= 0 || a >= 1) return;
    const g = c.createLinearGradient(x, y, x + ux, y + uy);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(a, 'rgba(255,255,255,0)');
    g.addColorStop(b, `rgba(255,255,250,${strength})`);
    g.addColorStop(d, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; rr(c, x, y, w, h, 8); c.fill();
  }
  function findDirt() {
    if (!S || S.finished || overlayOpen) return;
    const limited = S.wash >= FIND_AFTER;
    if (limited && S.spots && S.spots.t < 0.7) return;                 // a double tap costs one use
    if (limited && S.finds <= 0) { showHint(T('这张的提示用完了')); return; }
    const list = Sim().hotspots(S, limited ? 3 : 5) || [], hid = limited ? circleSpeck() : null;
    if (!list.length && !hid) { showHint(T('找不到明显的脏处了')); return; }
    if (limited) S.finds--;
    S.spots = { list, hid, t: 0, dur: hid ? 6 : 2.5 };
    if (list.length) {
      const sum = {}; let best = list[0].need;
      for (const h of list) { sum[h.need] = (sum[h.need] || 0) + h.amount; if (sum[h.need] > sum[best]) best = h.need; }
      nudgeTool(best, 2500);
    } else { nudgeTool('brush', 2500); nudgeZoom(5000); }
    if (hid) F.last = [hid.x, hid.y];              // the zoom button goes there next
    // circles outside the zoomed view would be wasted: step back so all of them show
    if (V.z > 1.001 && list.concat(hid || []).some(h => { const x = L.cx + h.x * L.sx, y = L.cy + h.y * L.sy; return x < 20 || x > L.W - 20 || y < VP.y0 + 20 || y > VP.y1 - 20; })) goView(1, 0, 0, 0.25);
    updateFind();
  }
  // a wide ring around one hidden speck; asking again about the same one narrows it down
  function circleSpeck() {
    const c = Sim().hintHidden(S);
    if (!c) return null;
    const h = S.hid.find(q => !q.found), k = Math.pow(0.6, h.hinted | 0);   // asking again for the same speck gives a closer ring
    h.hinted = (h.hinted | 0) + 1;
    return { x: h.x + (c.x - h.x) * k, y: h.y + (c.y - h.y) * k, r: c.r * k, h };
  }
  function updateFind() {
    const lim = !!S && S.wash >= FIND_AFTER, key = lim + '|' + (S ? S.finds : 0);
    if (ui.findKey === key) return;
    ui.findKey = key;
    ui.find.classList.toggle('count', lim); ui.find.classList.toggle('empty', lim && S.finds <= 0);
    ui.findNum.textContent = lim ? String(S.finds) : '';
  }

  // ------------------------------------------------------------------ hidden specks: found one, counter, first hint
  function stepHidden() {
    if (!S.hid.length) return;
    for (const h of Sim().takeHidden(S)) {
      const x = L.cx + h.x * L.sx, y = L.cy + h.y * L.sy, n = Sim().hiddenLeft(S);
      S.hidFound++;
      S.shines.push({ spot: h, t: 0 });
      sparkleBurst(x, y, 16, 26, '#fff3b0');
      aCall('section', Math.min(23, 9 + S.hidFound * 2));
      vibrate(14);
      floatText(n ? T('找到一处！还剩 {n} 处', { n }) : T('全找到了！'), clamp(x, 100, L.W - 100), Math.max(VP.y0 + 40, y - 40), true);
      save.coins += 5; S.coinsFound += 5; store(); bumpCoins();
      if (S.spots && S.spots.hid) S.spots.hid = null;
      updateHidden();
    }
  }
  function updateHidden() {
    const all = S.hid.length, show = all > 0 && !S.finished && (S.wash >= FIND_AFTER || S.hidFound > 0), got = all - Sim().hiddenLeft(S);
    const key = show ? got + '/' + all : '';
    if (S.hidTxt !== key) {
      S.hidTxt = key;
      if (show) ui.hid.textContent = T('藏渍 {a}/{b}', { a: got, b: all });
      ui.hid.classList.toggle('show', show); ui.hid.classList.toggle('all', show && got === all);
      ui.wrap.classList.toggle('cw-hunt', show);
    }
    if (show && got < all && !S.huntSaid && S.wash >= FIND_AFTER) {
      S.huntSaid = true; S.hintLast = S.time;
      const first = !save.seen.hid, mouse = !!(window.matchMedia && window.matchMedia('(pointer:fine)').matches);
      showHint(mouse ? T('想拿三星？滚轮放大，找出藏着的小污渍') : T('想拿三星？双指放大，找出藏着的小污渍'), first ? 6000 : 3200);
      if (first) { save.seen.hid = true; store(); nudgeZoom(9000); }
    }
  }
  function drawSpots(c) {
    const t = S.spots.t, fade = Math.min(1, t / 0.2, (2.5 - t) / 0.4);
    if (S.spots.hid) drawSpeckRing(c, S.spots.hid, t, Math.min(1, t / 0.25, (S.spots.dur - t) / 0.5));
    if (fade <= 0) return;
    c.save();
    for (let k = 0; k < S.spots.list.length; k++) {
      const h = S.spots.list[k], x = L.cx + h.x * L.sx, y = L.cy + h.y * L.sy;
      if (x < 0 || x > L.W || y < VP.y0 || y > VP.y1) continue;     // zoomed in: not in view
      const pulse = 0.5 + 0.5 * Math.sin(t * 6 - k * 0.7), R = Math.max(18, h.r * L.sx) + 3 + pulse * 4;
      c.globalAlpha = fade * 0.35;
      c.strokeStyle = '#ffffff'; c.lineWidth = 8; c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = fade * (0.75 + 0.25 * pulse);
      c.strokeStyle = '#ff9f43'; c.lineWidth = 3; c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.stroke();
      // badge with the tool that is needed here, kept inside the carpet
      const right = x + R + 26 < L.W, bx = right ? x + R * 0.72 + 9 : x - R * 0.72 - 9, by = Math.max(VP.y0 + 14, y - R * 0.72 - 9);
      c.globalAlpha = fade;
      c.fillStyle = 'rgba(30,80,90,0.22)'; c.beginPath(); c.arc(bx, by + 2, 15, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#ffffff'; c.beginPath(); c.arc(bx, by, 14.5, 0, Math.PI * 2); c.fill();
      drawMiniTool(c, h.need, bx, by);
    }
    c.restore();
  }
  // "somewhere in here": wide, dashed, slowly turning, with a magnifier instead of a tool
  function drawSpeckRing(c, h, t, fade) {
    if (fade <= 0) return;
    const x = L.cx + h.x * L.sx, y = L.cy + h.y * L.sy, R = h.r * L.sx + 2 * Math.sin(t * 4);
    c.save(); c.lineCap = 'round';
    const dash = (off, w, col, al) => {
      c.globalAlpha = fade * al; c.strokeStyle = col; c.lineWidth = w;
      const n = 14, st = Math.PI * 2 / n;
      for (let k = 0; k < n; k++) { const a = off + k * st; c.beginPath(); c.arc(x, y, R, a, a + st * 0.55); c.stroke(); }
    };
    dash(t * 0.35, 7, '#ffffff', 0.75); dash(t * 0.35, 3.2, '#1fa3b5', 1);
    const bx = clamp(x + R * 0.72, 20, L.W - 20), by = clamp(y - R * 0.72, VP.y0 + 18, VP.y1 - 18);
    c.globalAlpha = fade;
    c.fillStyle = 'rgba(30,80,90,0.22)'; c.beginPath(); c.arc(bx, by + 2, 15.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(bx, by, 15, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#ffa04d'; c.lineWidth = 3.4; c.beginPath(); c.moveTo(bx + 2.6, by + 2.6); c.lineTo(bx + 7, by + 7); c.stroke();
    c.fillStyle = '#e4f7fa'; c.strokeStyle = '#1fa3b5'; c.lineWidth = 2.4; c.beginPath(); c.arc(bx - 2, by - 2, 5.6, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();
  }
  function drawMiniTool(c, id, x, y) {
    c.save(); c.translate(x, y); c.lineCap = 'round'; c.lineJoin = 'round';
    const line = (col, w, ...p) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(p[0], p[1]); for (let k = 2; k < p.length; k += 2) c.lineTo(p[k], p[k + 1]); c.stroke(); };
    const dot = (col, px, py, r) => { c.fillStyle = col; c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fill(); };
    if (id === 'spray') {
      line('#8fa9ae', 2.6, 3, -2, -2, 2); line('#3cc0d4', 5, 4, -5, 7, -5); line('#3cc0d4', 3.4, 7, -4, 5.5, 2);
      dot('#5cc6dc', -5, 5, 1.5); dot('#5cc6dc', -8, 3, 1.1); dot('#5cc6dc', -4, 8.5, 1.1);
    } else if (id === 'brush') {
      line('#3cc0d4', 3.2, 1, 0, 7, -6); line('#ffb86b', 5.5, -5, 1, 0.5, 5.5);
      line('#c9a77c', 1.5, -7.5, 4, -8.5, 6); line('#c9a77c', 1.5, -4.5, 6.5, -5.5, 8.5); line('#c9a77c', 1.5, -1.5, 8.5, -2.5, 10);
    } else {
      line('#9fb6bb', 2.6, 0, 3, 0, -8); dot('#ffb86b', 0, -8, 2.4); line('#3cc0d4', 4, -7.5, 4, 7.5, 4); line('#2b4c59', 1.8, -8, 7, 8, 7);
    }
    c.restore();
  }
  function drawEnding(c) {
    const e = S.ending, p = clamp(e.t / 1.2, 0, 1);
    c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, 8); c.clip();
    glint(c, L.cx, L.cy, L.cw, L.ch, p, 0.6, 0.3);
    c.restore();
  }

  // ------------------------------------------------------------------ hidden items
  function checkItems() {
    const { gw, gh, cover } = S, R = 5;
    for (const it of S.items) {
      if (it.state !== 0) continue;
      let s = 0, n = 0;
      for (let y = Math.max(0, (it.gy - R) | 0); y <= Math.min(gh - 1, (it.gy + R) | 0); y++)
        for (let x = Math.max(0, (it.gx - R) | 0); x <= Math.min(gw - 1, (it.gx + R) | 0); x++) {
          const i = y * gw + x;
          if (cover[i] > 0) { s += Sim().visible(S, i); n++; }
        }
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
    floatText(it.type === 'coin' ? '+15' : T('发现 {name}！', { name }), x, y - 26, true);
  }
  function drawPoppingItems(c) {
    for (const it of S.items) {
      if (it.state !== 1) continue;
      const t = it.t;
      const x = L.cx + it.gx * L.sx, y = L.cy + it.gy * L.sy;
      const s = 13 * V.z * (1 + 0.45 * Math.sin(Math.min(1, t / 0.45) * Math.PI)) * (t < 0.12 ? t / 0.12 * 0.4 + 0.6 : 1);
      c.save(); c.translate(x, y - Math.sin(Math.min(1, t / 0.45) * Math.PI) * 10 * V.z);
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

  // ------------------------------------------------------------------ progress, bucket, hints
  // rounded down, so 94.96 never reads as 95
  function pctText(c) { return c >= 0.9 ? (Math.floor(c * 1000 + 1e-6) / 10).toFixed(1) + '%' : Math.floor(c * 100 + 1e-6) + '%'; }
  function starsFor(c) { const A = Sim(); return c >= A.STAR3 ? 3 : c >= A.STAR2 ? 2 : c >= A.PASS ? 1 : 0; }
  function updateProgress(force) {
    Sim().measure(S);
    const c = S.clean, stars = starsFor(c);
    ui.progFill.style.width = 'calc(' + (barPos(c) * 100).toFixed(1) + '% - ' + (6 * barPos(c)).toFixed(1) + 'px)';
    ui.progText.textContent = pctText(c);
    if (S.barStars !== stars) {
      S.barStars = stars;
      ui.progStars.forEach((e, k) => { e.innerHTML = ICON.star(k < stars); e.classList.toggle('on', k < stars); });
    }
    // the finish button only changes between strokes, so it never flickers under the finger
    if (P.id === null || force) updateDone(stars);
    ui.find.classList.toggle('show', c >= 0.6 && !S.finished);
    updateFind(); updateHidden();
    if (force) return;
    while (S.milestones < MILESTONES.length && c >= MILESTONES[S.milestones]) {
      const m = MILESTONES[S.milestones];
      S.milestones++;
      if (S.milestones < MILESTONES.length && c >= MILESTONES[S.milestones]) continue;   // several at once: announce the highest
      aCall('reveal', m);
      floatText(MILESTONE_TEXT[S.milestones - 1], L.W / 2, lerp(VP.y0, VP.y1, 0.42));
      for (let k = 0; k < 14; k++) sparkleBurst(BASE.cx + Math.random() * BASE.cw, BASE.cy + Math.random() * BASE.ch, 1, 0);
      vibrate(12);
    }
  }
  function updateDone(stars) {
    const n = S.finished ? 0 : stars;
    if (ui.doneStars === n) return;
    ui.doneStars = n;
    if (n) ui.done.innerHTML = T('收工') + ' <i>' + '★'.repeat(n) + '</i>';
    ui.done.classList.toggle('show', n > 0);
    ui.done.classList.toggle('best', n === 3);
  }
  // sim water units -> litres shown to the player (grid-size independent)
  const LITRES = 14;
  const litres = () => S.out.water / S.n * LITRES;
  function updateBucket(force) {
    const st = S.stroke, lit = litres();
    if (st && st.water > 1) S.bucketC = lerp(S.bucketC, clamp(st.dirt / st.water, 0, 1), force ? 1 : 0.12);
    S.bucketL = lerp(S.bucketL, lit, force ? 1 : 0.15);
    const lv = 0.9 * (1 - Math.exp(-S.bucketL / 16));
    const key = Math.round(lv * 80) + '|' + Math.round(S.bucketC * 40);
    const txt = Math.round(lit);
    if (S.bucketTxt !== txt) { S.bucketTxt = txt; ui.bucketText.innerHTML = '<small>' + T('脏水') + '</small>' + T('{n} 升', { n: txt }); }
    if (key === S.bucketKey) return;
    S.bucketKey = key;
    const c = ui.bucketCv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 72, 76); c.setTransform(2, 0, 0, 2, 0, 0);
    // handle, body (tapered), liquid, rim
    c.lineCap = 'round';
    c.strokeStyle = '#a9bec2'; c.lineWidth = 2; c.beginPath(); c.arc(18, 13, 12.5, Math.PI * 1.08, Math.PI * 1.92); c.stroke();
    const body = () => { c.beginPath(); c.moveTo(4, 12); c.lineTo(7.5, 33); c.quadraticCurveTo(8, 36, 11, 36); c.lineTo(25, 36); c.quadraticCurveTo(28, 36, 28.5, 33); c.lineTo(32, 12); c.closePath(); };
    body(); c.fillStyle = 'rgba(255,255,255,0.92)'; c.fill();
    c.save(); body(); c.clip();
    const [r, g, b] = waterRGB(S.bucketC), top = 35.5 - lv * 22;
    if (lv > 0.01) {
      c.fillStyle = `rgb(${r},${g},${b})`; c.fillRect(0, top, 36, 40);
      const hi = waterRGB(S.bucketC, 0.35);
      c.fillStyle = `rgb(${hi[0]},${hi[1]},${hi[2]})`; c.beginPath(); c.ellipse(18, top, 14.5, 1.8, 0, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.moveTo(8, 15); c.lineTo(11, 15); c.lineTo(13, 33); c.lineTo(11, 33); c.closePath(); c.fill();
    c.restore();
    body(); c.strokeStyle = '#3cc0d4'; c.lineWidth = 2; c.stroke();
    c.strokeStyle = '#3cc0d4'; c.lineWidth = 3; c.beginPath(); c.moveTo(3.5, 12); c.lineTo(32.5, 12); c.stroke();
  }
  function stepDrain() {
    const out = S.out.water, d = out - S.outSeen;
    S.outSeen = out; S.drainAcc += d;
    const big = S.gw * 6;                          // a good blade-full
    if (S.drainAcc > big * 0.25 && (d < big * 0.02 || S.drainAcc > big) && S.time - S.drainT > 0.4) {
      aCall('drain', clamp(S.drainAcc / (big * 2.5), 0.15, 1));
      S.drainAcc = 0; S.drainT = S.time;
    }
  }
  function pollHint(dt) {
    if (S.coach != null || P.id === null || (S.hintT += dt) < 0.4) return;
    S.hintT = 0;
    const k = Sim().takeHint(S), h = HINTS[k];
    if (!h || (S.hintN[k] | 0) >= 4 || S.time - S.pickT < 1) return;
    if (k !== 'tooSmall' && (S.time - S.hintLast < 5 || (tool === 'brush' && S.hid.some(q => !q.found && q.dwell > 0.1)))) return;   // rubbing at a speck: wait for the hint about that
    S.hintLast = S.time; S.hintN[k] = (S.hintN[k] | 0) + 1;
    showHint(h[0], 2600);
    if (h[1] === 'zoom') nudgeZoom(4000);
    else if (h[1] && h[1] !== tool) nudgeTool(h[1], 2600);
  }
  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* unsupported */ }
  }

  // ------------------------------------------------------------------ pointer input
  // One finger always washes. Two fingers zoom and move the carpet, and never wash: the first finger waits a moment
  // before it starts, and after a pinch nothing washes until every finger is up. Mouse: left washes, right / middle / Space drags.
  const evId = (e) => e.pointerId != null ? e.pointerId : 1;
  function onDown(e) {
    if (overlayOpen || !S || S.finished) return;
    if (!audioUnlocked) { audioUnlocked = true; aCall('unlock'); }
    e.preventDefault && e.preventDefault();
    const id = evId(e), p = localPt(e), touch = e.pointerType === 'touch';
    if (F.mode !== 'idle' && !touch) return;       // a mouse or pen does not join in with fingers
    try { cv.setPointerCapture && cv.setPointerCapture(id); } catch (err) { /* jsdom etc */ }
    F.pts.delete(id); F.pts.set(id, p); F.hover = null;
    if (F.pts.size > 1) {
      if (F.mode === 'wash') endStroke();
      F.wait = null;
      if (F.mode !== 'pinch') { F.mode = 'pinch'; V.anim = null; }     // third and later fingers change nothing
      return;
    }
    if (!touch && (F.space || e.button === 1 || e.button === 2)) { F.mode = 'pan'; V.anim = null; cv.style.cursor = 'grabbing'; return; }
    // zoomed in, the carpet ends at the bars: a touch between the buttons must not wash what cannot be seen
    if (V.z > 1.001 && (p[1] < VP.y0 - 3 || p[1] > VP.y1 + 3)) { F.mode = 'dead'; return; }
    F.wait = { id, path: [p], t: 0 }; F.mode = 'wait';
    if (!touch) startWash();
  }
  function startWash() {
    const w = F.wait, a = w.path[0], b = w.path[w.path.length - 1];
    F.wait = null; F.mode = 'wash';
    if (V.anim) { V.anim = null; }                 // the carpet must not slide under the finger
    if (V.stale) applyTools();
    P.id = w.id; P.x = b[0]; P.y = b[1]; P.lastX = a[0]; P.lastY = a[1];
    P.path = w.path; P.speed = 0; P.held = w.t;
    if (tool === 'squeegee') { const [gx, gy] = toGrid(a[0], a[1]); Sim().bladeBegin(S, gx, gy); }
  }
  function onMove(e) {
    const id = evId(e), p = localPt(e), q = F.pts.get(id);
    if (!q) { F.hover = e.pointerType === 'mouse' ? p : null; return; }
    e.preventDefault && e.preventDefault();
    if (F.mode === 'pinch') { pinch(id, p); return; }
    F.pts.set(id, p);
    if (F.mode === 'pan') { V.anim = null; setView(V.z, L.cx + p[0] - q[0], L.cy + p[1] - q[1]); return; }
    const path = F.mode === 'wait' ? F.wait.path : F.mode === 'wash' && P.id === id ? P.path : null;
    if (!path) return;
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    if (evs.length > 1) for (const ce of evs) path.push(localPt(ce));
    else path.push(p);
    const last = path[path.length - 1];
    if (F.mode === 'wash') { P.x = last[0]; P.y = last[1]; }
    else if (Math.hypot(last[0] - path[0][0], last[1] - path[0][1]) > TAP_PX) startWash();
  }
  function pinch(id, p) {
    const two = [...F.pts.keys()].slice(0, 2), k = two.indexOf(id);
    const old = F.pts.get(id);
    F.pts.set(id, p);                              // keeps its place in the order
    if (k < 0) return;
    const o = F.pts.get(two[1 - k]);
    const d0 = Math.max(24, Math.hypot(old[0] - o[0], old[1] - o[1])), d1 = Math.max(24, Math.hypot(p[0] - o[0], p[1] - o[1]));
    const z = clamp(V.z * d1 / d0, 1, MAX_ZOOM), r = z / V.z;
    // the carpet point between the fingers stays between the fingers
    const mx0 = (old[0] + o[0]) / 2, my0 = (old[1] + o[1]) / 2, mx1 = (p[0] + o[0]) / 2, my1 = (p[1] + o[1]) / 2;
    setView(z, mx1 - (mx0 - L.cx) * r, my1 - (my0 - L.cy) * r);
  }
  function onUp(e) {
    const id = evId(e);
    if (!F.pts.has(id)) return;
    F.pts.delete(id);                              // first, because releasing the capture reports back here
    try { cv.releasePointerCapture && cv.releasePointerCapture(id); } catch (err) { /* ignore */ }
    if (F.mode === 'wait') { if (e.type === 'pointercancel') F.wait = null; else { F.wait.t = Math.max(F.wait.t, 1 / 60); startWash(); } }   // a quick tap still counts
    if (F.mode === 'wash' && P.id !== null) endStroke();
    if (F.mode === 'pinch' && F.pts.size < 2) gestureEnd();
    if (F.mode === 'pan') cv.style.cursor = F.space ? 'grab' : '';
    if (F.mode !== 'pinch') F.mode = F.pts.size ? 'dead' : 'idle';
  }
  function gestureEnd() {
    F.mode = 'dead';
    if (V.z > 1 && V.z < 1.12) goView(1, 0, 0, 0.15);                  // almost back: snap
  }
  // stop whatever the fingers are doing; they have to be lifted before they wash again
  function dropInput() {
    if (P.id !== null) endStroke();
    F.wait = null; F.mode = F.pts.size ? 'dead' : 'idle';
  }
  function forgetFingers() { dropInput(); F.pts.clear(); F.mode = 'idle'; }
  function onWheel(e) {
    e.preventDefault && e.preventDefault();
    if (overlayOpen || !S || S.finished || F.mode !== 'idle') return;
    const u = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1, dx = e.deltaX * u, dy = e.deltaY * u, p = localPt(e);
    if (e.ctrlKey) { zoomAt(V.z * Math.exp(-clamp(dy, -60, 60) * 0.01), p[0], p[1], 0); return; }                                    // trackpad pinch
    if (Math.abs(dx) > Math.abs(dy)) { if (V.z > 1) { V.anim = null; setView(V.z, L.cx - dx, L.cy - dy); } return; }
    const z0 = V.anim ? V.anim.z1 : V.z, z = clamp(z0 * Math.exp(-clamp(dy, -200, 200) * 0.0025), 1, MAX_ZOOM);
    zoomAt(z < 1.04 ? 1 : z, p[0], p[1], 0.14);
  }
  function onKey(e) {
    if (overlayOpen || !S || S.finished) return;
    const b = document.activeElement;
    if (e.key === ' ') { if (b && b.tagName === 'BUTTON') return; e.preventDefault(); if (!F.space) { F.space = true; if (F.mode === 'idle') cv.style.cursor = 'grab'; } return; }
    if (e.ctrlKey || e.metaKey || e.altKey || F.mode !== 'idle') return;
    const z0 = V.anim ? V.anim.z1 : V.z, f = e.key === '+' || e.key === '=' ? 1.4 : e.key === '-' || e.key === '_' ? 1 / 1.4 : e.key === '0' ? 0 : -1;
    if (f < 0) return;
    e.preventDefault();
    const p = F.hover || (F.last ? [L.cx + F.last[0] * L.sx, L.cy + F.last[1] * L.sy] : [(VP.x0 + VP.x1) / 2, (VP.y0 + VP.y1) / 2]);
    zoomAt(z0 * f < 1.04 ? 1 : z0 * f, p[0], p[1], 0.16);
  }
  let audioUnlocked = false;
  function localPt(e) {
    const r = cv.getBoundingClientRect();
    return [e.clientX - (r.left || 0), e.clientY - (r.top || 0)];
  }
  function endStroke() {
    processInput(tool === 'spray' && P.path.length ? 1 / 60 : 0);   // flush the last bit of path (the jet needs time to act)
    if (tool === 'squeegee' && S.blade.active) {
      if (Sim().bladeEnd(S) > S.gw * 0.08) aCall('splash');
    }
    P.id = null; P.path = [];
    if (F.mode === 'wash') F.mode = 'dead';
  }

  // consume queued pointer path for this frame and run the active tool
  function processInput(dt) {
    if (F.wait && (F.wait.t += dt) >= TAP_MS) startWash();
    if (P.id === null) { FX.scrubAmt = 0; FX.sqSpeed = 0; return; }
    if (P.held) { dt += P.held; P.held = 0; }      // the moment the finger had to wait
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
    if (tool === 'spray') { if (dt > 0) useSpray(grid, dt); }
    else if (tool === 'brush') { if (dt > 0 || grid.length > 1) useBrush(grid, dt); }
    else if (S.blade.active) useBlade(grid, dt, moved);
    P.lastX = css[css.length - 1][0]; P.lastY = css[css.length - 1][1];
    F.last = grid[grid.length - 1];
    P.path = [];
  }

  const PROBE = [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]];
  function crustUnder(gx, gy, rg) {
    let watch = null;
    for (const [u, v] of PROBE) { const i = cellAt(gx + u * rg, gy + v * rg); if (i >= 0 && S.crust[i] >= 0.15) (watch = watch || []).push(i); }
    return watch;
  }
  function crackBroken(watch) {
    if (!watch) return;
    for (const i of watch) if (S.crust[i] < 0.15 && S.time - FX.lastCrack > 0.13) {
      FX.lastCrack = S.time; aCall('crack'); vibrate(10);
      const cc = S.crustCol;
      for (let k = 0; k < 7; k++) {
        const a = Math.random() * Math.PI * 2, s = 50 + Math.random() * 110, m = 0.8 + Math.random() * 0.35;
        spawn(6, L.cx + (i % S.gw) * L.sx, L.cy + (i / S.gw | 0) * L.sy, Math.cos(a) * s, Math.sin(a) * s, 0.3 + Math.random() * 0.3, 1.5 + Math.random() * 2.2, `rgb(${Math.min(255, cc[0] * m) | 0},${Math.min(255, cc[1] * m) | 0},${Math.min(255, cc[2] * m) | 0})`);
      }
      return;
    }
  }
  function useSpray(grid, dt) {
    const R = sprayRCss(), rg = R / L.sx, [gx, gy] = grid[grid.length - 1];
    // which mud clods are under the jet, to hear them break
    const watch = crustUnder(gx, gy, rg);
    const res = Sim().spray(S, grid, dt);
    // "very dirty" is measured against the strongest lift seen lately, so it fits any level and upgrade
    const rate = (res && res.lifted || 0) / (dt * rg * rg);
    S.liftPeak = Math.max(rate, 0.3, (S.liftPeak || 0) * (1 - dt * 0.02));
    const load = clamp(rate / (S.liftPeak * 0.7), 0, 1);
    FX.sprayLoad = lerp(FX.sprayLoad, load, 0.2);
    crackBroken(watch);
    // mist + droplets from the impact point; they turn brown while the jet is lifting a lot of dirt
    const dirtyCol = waterRGB(0.25 + 0.5 * FX.sprayLoad, 0.25), css = `rgb(${dirtyCol[0]},${dirtyCol[1]},${dirtyCol[2]})`;
    for (let k = 0; k < 5; k++) {
      const a = Math.random() * Math.PI * 2, s = 50 + Math.random() * 140, brown = Math.random() < FX.sprayLoad * 0.85;
      spawn(k < 3 ? 0 : 5, P.x + Math.cos(a) * R * 0.4, P.y + Math.sin(a) * R * 0.4, Math.cos(a) * s, Math.sin(a) * s * 0.8 - 20, 0.25 + Math.random() * 0.35, 1 + Math.random() * 2.2, brown ? css : undefined);
    }
  }
  function useBrush(grid, dt) {
    const R = brushRCss(), rg = R / L.sx, [gx, gy] = grid[grid.length - 1], watch = crustUnder(gx, gy, rg);
    const res = Sim().brush(S, grid, dt);
    let on = null;
    if (S.hid.length) {
      if (fine()) on = Sim().pick(S, grid, rg); else Sim().pickTooBig(S, gx, gy, dt);
      if (on) { S.pickT = S.time; partFoam(on, rg); }
    }
    crackBroken(watch);
    let f = 0, n = 0;
    for (const [u, v] of PROBE) { const i = cellAt(gx + u * rg, gy + v * rg); if (i >= 0) { f += S.foam[i]; n++; } }
    FX.lather = lerp(FX.lather, n ? clamp(f / n * 1.3, 0, 1) : 0, 0.25);
    if (S.time - S.pickT < 0.15) FX.lather = 0.4;  // drier, scratchier sound while a hidden speck is coming out
    FX.scrubAmt = clamp(P.speed / 700, 0, 1) * 0.9 + 0.1;
    FX.brushRot = lerp(FX.brushRot, Math.sin(S.time * 11) * 0.18 * clamp(P.speed / 600, 0, 1), 0.3);
    if (res.moved > 0.5 && FX.lather > 0.15) {
      if (Math.random() < 0.5 * FX.lather + 0.1) {
        const a = Math.random() * Math.PI * 2;
        spawn(2, P.x + Math.cos(a) * R * 0.9, P.y + Math.sin(a) * R * 0.9, Math.cos(a) * 30, Math.sin(a) * 30, 0.5 + Math.random() * 0.5, 1.5 + Math.random() * 3);
      }
      if (frameNo - FX.lastPop > 6 && Math.random() < 0.35 * FX.lather) { FX.lastPop = frameNo; aCall('pop'); }
    }
  }
  // the fine brush pushes the foam off the speck it is rubbing, so you can see it come out
  function partFoam(h, rg) {
    const R = h.r * 1.9 + 1, y0 = Math.max(0, Math.floor(h.y - R)), y1 = Math.min(S.gh - 1, Math.ceil(h.y + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = Math.max(0, Math.floor(h.x - R)); x <= Math.min(S.gw - 1, Math.ceil(h.x + R)); x++) {
        const d = Math.hypot(x + 0.5 - h.x, y + 0.5 - h.y) / R;
        if (d < 1) S.foam[y * S.gw + x] = Math.min(S.foam[y * S.gw + x], 0.3 * d * d);
      }
      S.rowDirty[y] = 1;
    }
    S.dMin = Math.min(S.dMin, y0); S.dMax = Math.max(S.dMax, y1);
  }
  function useBlade(grid, dt, moved) {
    let rem = 0;
    for (let k = 1; k < grid.length; k++) rem += Sim().bladeMove(S, grid[k][0], grid[k][1]) || 0;
    if (dt <= 0) return;
    const B = S.blade, K = B.K | 0;
    let w = 0, d = 0;
    for (let k = 0; k < K; k++) { w += B.wl[k]; d += B.dl[k]; }
    const conc = w > 0.5 ? clamp(d / w, 0, 1) : 0;
    FX.sqSpeed = clamp(P.speed / 900, 0, 1);
    FX.sqWet = lerp(FX.sqWet, clamp(w / (K * 2), 0, 1), 0.3);
    FX.sqDirt = lerp(FX.sqDirt, conc, 0.25);
    // haptic ticks: the blacker and heavier the load, the stronger
    if (rem > 1 && performance.now() - FX.lastVib > 75) { FX.lastVib = performance.now(); vibrate(Math.round(4 + 14 * conc * clamp(w / (K * 1.5), 0, 1))); }
    // water running off the carpet edge
    const edge = Sim().takeEdge(S), vx = B.nx * 60, vy = B.ny * 60;
    for (let k = 0; k < edge.length && k < 6; k++) spawnDrip(edge[k][0], edge[k][1], vx, vy, conc);
    if (w > 5 && moved > 1 && Math.random() < 0.4) {
      const [px, py] = Sim().slotPos(S, Math.random() < 0.5 ? 0 : K - 1, B.x, B.y);
      spawnDrip(px, py, vx, vy, conc);
    }
  }

  // ------------------------------------------------------------------ finishing (never cleans anything for the player)
  function finishLevel(force) {
    if (!S || S.finished) return false;
    dropInput();
    Sim().measure(S);
    if (!force && S.clean < Sim().PASS) { updateDone(0); showHint(T('还差一点，要洗到 90% 才能收工')); return false; }
    S.finished = true; S.spots = null;
    if (window.Plat) window.Plat.stop();
    S.finalClean = S.clean; S.finalStars = Math.max(1, starsFor(S.clean));
    if (window.Plat) window.Plat.levelEnd(true, { stars: S.finalStars });
    S.ending = { t: 0, dur: 1.5, won: false };
    if (V.z > 1) goView(1, 0, 0, 0.25);            // step back to see the whole rug
    updateHidden(); updateDone(0); ui.find.classList.remove('show'); ui.hint.classList.remove('show');
    aCall('spray', 0); aCall('scrub', 0); aCall('squeegee', 0, 0);
    return true;
  }
  function stepEnding(dt) {
    const e = S.ending;
    e.t += dt;
    if (!e.won) { e.won = true; aCall('win'); vibrate(20); }
    // wet fibres dry to their bright colour; whatever dirt is left stays exactly where it is
    FX.wetFade = 1 - clamp(e.t / 1.1, 0, 1) * 0.85;
    if (e.t < 1.2 && Math.random() < 0.6) {
      const p = clamp(e.t / 1.2, 0, 1) * 2, u = Math.random(), v = clamp(p - u, 0, 1);
      sparkleBurst(L.cx + u * L.cw, L.cy + v * L.ch, 1, 0);
    }
    if (e.t >= e.dur && !S.result) { S.result = true; showResult(); }
  }
  function resumeLevel() {
    S.finished = false; S.result = false; S.ending = null; FX.wetFade = 1;
    if (window.Plat) window.Plat.play();
    updateProgress(true);
  }
  // deeper and more thorough = worth more
  function reward(level, stars) { return Math.round((18 + 9 * Math.min(25, level)) * [1, 1.5, 2.4][stars - 1]); }
  function settle(o, coins, stars) {
    o.coins += coins;
    if (stars > (o.best[S.level] | 0)) o.best[S.level] = stars;
    o.level = S.level + 1;
    o.cleaned = (o.cleaned | 0) + 1;
    storeObj(o);
  }

  // ------------------------------------------------------------------ overlays
  function overlay() {
    overlayOpen = true;
    const ov = el('div', 'cw-ov', null, ui.wrap);
    return ov;
  }
  function closeOverlay(ov) { ov.remove(); overlayOpen = !!ui.wrap.querySelector('.cw-ov,.cw-tutbg'); }
  function showResult() {
    const stars = S.finalStars, coins = reward(S.level, stars);
    // 3 stars: nothing left to improve, pay now. Fewer: pay when the player moves on, but store the paid
    // version already so closing the page here does not lose the reward.
    let paid = false, left = false;
    const pay = () => { if (paid) return; paid = true; settle(save, coins, stars); refreshHud(); };
    if (stars === 3) pay(); else settle(JSON.parse(JSON.stringify(save)), coins, stars);
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, RESULT_TITLE[stars - 1], card);
    const sr = el('div', 'cw-stars', null, card);
    for (let k = 0; k < 3; k++) {
      const s = el('span', null, ICON.star(k < stars), sr).firstChild;
      setTimeout(() => s.classList.add('in'), 250 + k * 220);
    }
    // before / after: "after" is the carpet exactly as the player left it, dried
    updateImages();
    const fade = FX.wetFade; FX.wetFade = 0;
    const after = snapshot(true);
    FX.wetFade = fade;
    const maxW = Math.min(320, (L.W * 0.9) - 32), maxH = L.H * 0.42;
    let cw = maxW, ch = cw / L.aspect;
    if (ch > maxH) { ch = maxH; cw = ch * L.aspect; }
    cw = Math.round(cw); ch = Math.round(ch);
    const box = el('div', 'cw-cmp', null, card);
    box.style.width = cw + 'px'; box.style.height = ch + 'px';
    const cc = makeCanvas(cw * dpr, ch * dpr); box.appendChild(cc);
    el('div', 'cw-cmp-l', T('之前'), box); el('div', 'cw-cmp-r', T('之后'), box);
    const cx = cc.getContext('2d'), before = S.before, k0 = dpr;
    let div = 1, animT = 0;
    const draw = () => {
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.clearRect(0, 0, cc.width, cc.height);
      cx.setTransform(k0, 0, 0, k0, 0, 0);
      cx.imageSmoothingEnabled = true;
      const dx = Math.round(div * cw);
      cx.save(); cx.beginPath(); cx.rect(dx, 0, cw - dx, ch); cx.clip();
      cx.drawImage(after, 0, 0, cw, ch); cx.restore();
      cx.save(); cx.beginPath(); cx.rect(0, 0, dx, ch); cx.clip();
      cx.drawImage(before, 0, 0, cw, ch); cx.restore();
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
    el('div', 'cw-stats', `<span>${T('干净度 {p}', { p: pctText(S.finalClean) })}</span><span>${T('刮出脏水 {n} 升', { n: Math.round(litres()) })}</span><span>${T('用时 {t}', { t: mm + ':' + String(ss).padStart(2, '0') })}</span><span><i class="cw-coin"></i>+${coins}</span>` + (S.found ? `<span>${T('发现 {n} 件宝物 +{c}', { n: S.found, c: S.coinsFound - 5 * S.hidFound })}</span>` : '') + (S.hidFound ? `<span>${T('藏渍 {a}/{b}', { a: S.hidFound, b: S.hid.length })} +${5 * S.hidFound}</span>` : ''), card);
    const hidden = Sim().hiddenLeft(S);
    if (stars < 3) el('p', null, hidden ? T('还有 {n} 处藏渍没找到，放大看看', { n: hidden }) : stars === 1 ? T('洗到 95% 有两颗星，金币更多') : T('洗到 99% 有三颗星，金币最多'), card);
    const btns = el('div', 'cw-btns', null, card);
    if (stars < 3) {
      const more = el('button', 'cw-btn gray', T('再洗一会儿'), btns);
      more.addEventListener('click', () => {
        if (left) return;
        left = true;
        aCall('tap'); store();                     // back to the unpaid save
        closeOverlay(ov); resumeLevel();
      });
    }
    const btn = el('button', 'cw-btn', T('下一张地毯'), btns), Pl = window.Plat;
    const go = () => { closeOverlay(ov); newLevel(); maybeIntro(); if (Pl) Pl.play(); };
    btn.addEventListener('click', () => {
      if (left) return;
      left = true;
      aCall('tap'); pay();
      if (Pl) Pl.next(go); else go();
    });
    // 平台版：看完广告金币翻倍，每张地毯一次。网站版没有 Plat，不会出现
    if (Pl && Pl.canReward) {
      const dbl = el('button', 'cw-btn gray', T('🎬 金币 ×2（+{c}）', { c: coins }), btns);
      dbl.addEventListener('click', () => {
        if (left || dbl.disabled) return;
        dbl.disabled = true;
        Pl.reward('double_coins', () => {
          pay(); save.coins += coins; store(); refreshHud(); aCall('coin');
          btns.querySelectorAll('.gray').forEach(b => b.remove());   // 已经结算，不能再回去洗
          el('p', null, T('金币翻倍！+{c}', { c: coins }), card);
        }, () => { dbl.disabled = false; });
      });
    }
    ui.resultCanvas = cc;
    ui.resultOverlay = ov;
  }
  function openUpgrades() {
    if (overlayOpen) return;
    dropInput();
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, T('升级工具'), card);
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
        const b = el('button', 'cw-btn', maxed ? T('已满级') : `<span class="cw-coin"></span>${u.costs[lv]}`, row);
        b.disabled = maxed || save.coins < u.costs[lv];
        b.addEventListener('click', () => {
          if (maxed || save.coins < u.costs[lv]) return;
          save.coins -= u.costs[lv]; save.up[u.id] = lv + 1; store();
          aCall('coin'); refreshHud(); render();
          applyTools();
        });
      }
    };
    render();
    const close = el('button', 'cw-btn gray', T('返回'), card);
    close.addEventListener('click', () => { aCall('tap'); closeOverlay(ov); });
  }
  function openBook() {
    if (overlayOpen) return;
    dropInput();
    const ov = overlay();
    const card = el('div', 'cw-card', null, ov);
    el('h2', null, T('收藏册'), card);
    const got = ITEMS.filter(i => save.items[i.id] > 0).length;
    el('p', null, T('已收集 {got} / {all} 种 · 洗净地毯 {n} 张', { got, all: ITEMS.length, n: save.cleaned | 0 }), card);
    const grid = el('div', 'cw-grid', null, card);
    for (const it of ITEMS) {
      const n = save.items[it.id] | 0;
      const cell = el('div', 'cw-cell' + (n ? '' : ' lock'), null, grid);
      const c = makeCanvas(92, 92); cell.appendChild(c);
      const x = c.getContext('2d');
      if (n) { x.drawImage(itemSprite(it.id, 92), 0, 0); }
      else { x.fillStyle = '#e3f0f1'; x.beginPath(); x.arc(46, 46, 30, 0, Math.PI * 2); x.fill(); x.fillStyle = '#b5cfd2'; x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('?', 46, 48); }
      el('div', null, n ? `${it.name} ×${n}` : T('？？？'), cell);
    }
    const close = el('button', 'cw-btn gray', T('返回'), card);
    close.addEventListener('click', () => { aCall('tap'); closeOverlay(ov); });
  }
  // something new on this carpet: one line above the rug, never a card, so the washing is not interrupted
  function maybeIntro() {
    if (S.level === 1 && !save.tut2) { startCoach(); return; }
    const pr = Sim().params(S.level);
    const news = [
      ['soak', !pr.dryHelp, T('这张更厚：先冲到颜色变深，再刷')],
      ['rinse', !pr.rinseHelp, T('脏变多了：刷完再冲一遍，然后刮')],
      ['oil', pr.oil > 0, T('有油渍：打上泡沫泡一会儿，再来回搓')],
      ['crust', pr.crust > 0, T('有干泥块：先用喷枪冲湿，再搓开')]
    ].filter(r => r[1] && !save.seen[r[0]]);
    if (!news.length) { nudgeUpgrade(); return; }
    for (const r of news) save.seen[r[0]] = true;
    store();
    showHint(news[news.length - 1][2], 4500);
  }
  // coins waiting to be spent make the next carpets needlessly tiring: say so once per carpet
  function nudgeUpgrade() {
    if (S.level > 1 && UPGRADES.some(u => save.up[u.id] < u.costs.length && save.coins >= u.costs[save.up[u.id]])) showHint(T('金币够升级工具了，升级后洗得更省力'), 4000);
  }
  // ------------------------------------------------------------------ first carpet: learn by doing
  // The next tool glows and one line says what to do; it moves on when enough of the rug is wet / foamy / wiped.
  function startCoach() { S.coach = 0; S.coachAt = -1; }
  function stepCoach() {
    if (S.coach == null) return;
    let n = 0, wet = 0, foam = 0;
    for (let i = 7; i < S.n; i += 41) { n++; if (S.soak[i] > 0.45) wet++; if (S.foam[i] > 0.25) foam++; }
    if (S.coach === 0 && (wet > n * 0.7 || foam > n * 0.3)) S.coach = 1;
    if (S.coach === 1 && foam > n * 0.65) S.coach = 2;
    if (S.clean > 0.45) {                         // the pattern is showing: they have got it
      S.coach = null; save.tut = save.tut2 = true; store();
      ui.hint.classList.remove('show');
      for (const k in ui.tools) ui.tools[k].classList.remove('pulse');
      return;
    }
    const s = TUTORIAL[S.coach];
    if (S.coachAt !== S.coach || !ui.hint.classList.contains('show')) { S.coachAt = S.coach; showHint(s.text, 60000); }
    for (const k in ui.tools) ui.tools[k].classList.toggle('pulse', k === s.tool && k !== tool);
  }

  // ------------------------------------------------------------------ main loop
  let raf = (f) => (window.requestAnimationFrame ? window.requestAnimationFrame(f) : setTimeout(() => f(performance.now()), 16));
  function step(dt, doRender) {
    frameNo++;
    if (!S) return;
    stepView(dt);
    const play = !S.finished && !overlayOpen;
    if (play) {
      S.time += dt;
      processInput(dt);
      stepHidden();
      Sim().tick(S, dt);
      ambientPops();
      pollHint(dt);
      stepDrain();
      if (frameNo % 6 === 0) { updateProgress(false); stepSectionsQueue(); }
      if (frameNo % 10 === 0) { checkItems(); stepCoach(); }
    }
    stepShines(dt);
    if (S.spots && (S.spots.t += dt) > (S.spots.hid ? S.spots.dur : 2.5)) S.spots = null;
    if (S.ending) stepEnding(dt);
    stepParticles(dt);
    stepItems(dt);
    updateBucket(false);
    // continuous audio: called every frame, 0 when idle
    if (!S.finished) {
      const down = play && P.id !== null;
      aCall('spray', down && tool === 'spray' ? 0.75 + 0.25 * clamp(P.speed / 800, 0, 1) : 0, FX.sprayLoad);
      aCall('scrub', down && tool === 'brush' ? FX.scrubAmt : 0, FX.lather);
      aCall('squeegee', down && tool === 'squeegee' ? FX.sqSpeed : 0, down && tool === 'squeegee' ? FX.sqWet : 0, FX.sqDirt);
    }
    if (doRender !== false) { updateImages(); render(); }
  }
  // now and then a bubble pops in the resting foam (looks and sound only)
  function ambientPops() {
    if (!(S.foamSum > 1)) return;
    for (let k = 0; k < 4; k++) {
      const i = (Math.random() * S.n) | 0;
      if (S.foam[i] <= 0.35) continue;
      spawn(4, L.cx + (i % S.gw + 0.5) * L.sx, L.cy + ((i / S.gw | 0) + 0.5) * L.sy, 0, 0, 0.35, 1.5 + Math.random() * 2.5);
      if (frameNo - FX.lastPop > 9 && Math.random() < 0.5) { FX.lastPop = frameNo; aCall('pop'); }
    }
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
    bubbleTile = makeBubbleTile(); glowTile = makeGlowTile(); crackTile = makeCrackTile();
    buildUI();
    try { audio().setMuted(save.muted); } catch (e) { /* ignore */ }
    ui.mute.innerHTML = save.muted ? ICON.mute : ICON.sound;
    newLevel();
    setTool('spray');
    maybeIntro();
    if (window.Plat) window.Plat.play();
    running = true;
    raf(loop);
  }

  const debug = {
    get state() { return S; },
    get level() { return S ? S.level : save.level; },
    get tool() { return tool; },
    get save() { return save; },
    get layout() { return L; },
    get blade() { return S && S.blade; },
    cleanPercent() { if (!S) return 0; Sim().measure(S); return Math.round(clamp(S.clean, 0, 1) * 1000) / 10; },
    setTool(name) { setTool(name); },
    findDirt() { findDirt(); },
    gotoLevel(n) { debug.closeOverlays(); save.level = Math.max(1, n | 0); newLevel(); },
    // forced finish for tests: plays the ending and opens the result card whatever the cleanliness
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
    zoom(z, gx, gy) { dropInput(); centreOn(z, gx == null ? S.gw / 2 : gx, gy == null ? S.gh / 2 : gy, 0); applyTools(); updateZoomBtn(); },
    get view() { return { z: V.z }; },
    get findLeft() { return S ? S.finds : 0; },
    closeOverlays() { ui.wrap.querySelectorAll('.cw-ov,.cw-tutbg,.cw-tut').forEach(e => e.remove()); overlayOpen = false; for (const k in ui.tools) ui.tools[k].classList.remove('pulse'); save.tut = save.tut2 = true; if (S) S.coach = null; },
    ui
  };

  window.CarpetGame = { start, debug };
})();
