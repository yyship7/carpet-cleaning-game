/* 洗地毯 — CarpetHost for 小红书小工具, and the start of the page there.
 * Platform calls go through window.xhs.miniTool: check it exists, then the client version, then the method, then handle failure.
 * Docs: https://miniapp-sandbox.xiaohongshu.com/minitool/guide (storage, vibrate, window info, version)
 * The save is read once before the game starts and kept in memory; writes go out one at a time, newest last.
 * A save that could not be read is never overwritten, and browser storage is never used instead (platform rule).
 */
(function () {
  'use strict';
  var KEY = 'carpetwash.v1', V_STORAGE = 9460, V_WINDOW = 9490, V_VIBRATE = 9500;
  var text = null, canWrite = false, pending = null, busy = false, buzz = null, buzzAt = 0, buzzMs = 0;

  function api() { return (window.xhs && window.xhs.miniTool) || null; }
  function build(o) {
    var v = o && o.miniToolEnv && o.miniToolEnv.buildVersion;
    return /^[1-9]\d{6,}$/.test(String(v)) ? Math.floor(Number(v) / 1000) : 0;    // 9462004 -> 9462 (9.46.2)
  }
  function within(p, ms) {
    return new Promise(function (ok, no) { setTimeout(function () { no(new Error('timeout')); }, ms); Promise.resolve(p).then(ok, no); });
  }
  async function version() {
    var v = build(window.xhs && window.xhs.launchOptions), m = api();
    if (v || !m || typeof m.getLaunchOptions !== 'function') return v;
    try { return build(await within(m.getLaunchOptions(), 1500)); } catch (e) { return 0; }
  }

  // ---------------------------------------------------------------- save
  async function readSave() {
    var r = await within(api().getStorage({ key: KEY }), 2000), d = r ? r.data : undefined;
    if (d === null || d === '' ) return null;       // nothing saved yet
    if (typeof d !== 'string') throw new Error('no data');
    JSON.parse(d);                                  // unreadable: keep it, do not start over on top of it
    return d;
  }
  async function flush() {
    if (busy || !canWrite) return;
    busy = true;
    for (var tries = 0; pending !== null && tries < 3;) {
      var t = pending; pending = null;
      try {
        var r = await within(api().setStorage({ key: KEY, data: t }), 4000);
        if (!r || r.errMsg !== 'setStorage:ok') throw new Error('not confirmed');
        tries = 0;
      } catch (e) { tries++; if (pending === null) pending = t; }
    }
    busy = false;                                   // still pending after 3 failures: goes out with the next save
  }

  // ---------------------------------------------------------------- vibration
  // The game asks in milliseconds and, under the squeegee, many times a second. Here: three strengths, and less often.
  function vibrate(ms) {
    if (!buzz) return;
    var now = Date.now(), since = now - buzzAt;
    if (since < 60 || (since < 160 && ms <= buzzMs + 4)) return;
    buzzAt = now; buzzMs = ms;
    var p = buzz.vibrateShort({ type: ms < 10 ? 'light' : ms < 16 ? 'medium' : 'heavy' });
    if (p && p.catch) p.catch(function () {});
  }

  // ---------------------------------------------------------------- keep clear of the buttons 小红书 draws on top
  async function safeArea() {
    var i = await within(api().getWindowInfo(), 1500), b = i.menuButtons || {}, a = i.safeArea || {}, st = document.documentElement.style;
    var seen = function (r) { return r && r.width > 0 && r.height > 0; };
    var top = (seen(b.capsule) ? [b.capsule] : [b.back, b.me, b.share].filter(seen)).reduce(function (t, r) { return Math.max(t, r.bottom); }, a.top || 0);
    var css = [Math.max(0, Math.round(top)) + 'px', Math.max(0, Math.round((i.windowHeight || 0) - (a.bottom || i.windowHeight || 0))) + 'px'];
    var same = st.getPropertyValue('--sat') === css[0] && st.getPropertyValue('--sab') === css[1];
    st.setProperty('--sat', css[0]); st.setProperty('--sab', css[1]);
    return !same;
  }

  window.CarpetHost = {
    read: function () { return text; },
    write: function (key, t) { text = t; pending = t; flush(); },
    vibrate: vibrate
  };

  // not the game's own hint line: on the first carpet the lesson would replace it at once
  function notice(t) {
    var e = document.createElement('div');
    e.className = 'notice'; e.textContent = t;
    document.body.appendChild(e);
    setTimeout(function () { e.remove(); }, 7000);
  }

  async function boot() {
    var v = await version(), m = api() || {}, unread = false;
    var has = function (min, name) { return v >= min && typeof m[name] === 'function'; };
    if (has(V_VIBRATE, 'vibrateShort')) buzz = m;
    await Promise.all([
      (async function () {
        if (!has(V_STORAGE, 'getStorage') || !has(V_STORAGE, 'setStorage')) return;
        try { text = await readSave(); canWrite = true; } catch (e) {
          try { text = await readSave(); canWrite = true; } catch (e2) { unread = true; }
        }
      })(),
      has(V_WINDOW, 'getWindowInfo') ? safeArea().catch(function () {}) : null
    ]);
    window.CarpetGame.start(document.getElementById('app'));
    if (unread) notice('存档没读出来，这次先不存。退出再进一次试试');
    if (has(V_WINDOW, 'getWindowInfo')) {
      var timer = 0, again = function () {
        clearTimeout(timer);
        timer = setTimeout(function () { safeArea().then(function (moved) { if (moved) window.CarpetGame.relayout(); }).catch(function () {}); }, 200);
      };
      window.addEventListener('resize', again);
      again();                                      // the buttons may be laid out a little after the page
    }
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
