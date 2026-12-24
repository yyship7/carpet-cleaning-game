/* 洗地毯 — CarpetAudio
 * All sounds synthesised with WebAudio (noise buffers, filters, oscillators, envelopes).
 * Classic script, attaches window.CarpetAudio. Every public method is no-op safe and never throws
 * (also when AudioContext is unavailable, e.g. Node/jsdom).
 */
(function (root) {
  'use strict';

  var AC = (typeof root.AudioContext !== 'undefined' && root.AudioContext) ||
           (typeof root.webkitAudioContext !== 'undefined' && root.webkitAudioContext) || null;

  var MASTER_LEVEL = 0.6;
  var MAX_VOICES = 8;        // one-shot polyphony
  var MAX_BLIPS = 6;         // foam bubble blips / squelches (separate pool)
  var POP_MIN_GAP = 0.04;    // s  -> max 25 pops/s

  var ctx = null, master = null, comp = null, dry = null, wet = null;
  var bufWhite = null, bufBrown = null, bufFlutter = null, bufCrackle = null;
  var muted = false;
  var voices = 0, blips = 0, lastPop = -1;

  // ---------------------------------------------------------------- helpers
  function safe(fn) {
    return function () {
      try { return fn.apply(null, arguments); } catch (e) { return undefined; }
    };
  }
  function clamp01(v) { v = +v; return v > 0 ? (v < 1 ? v : 1) : 0; }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function now() { return ctx ? ctx.currentTime : 0; }
  function setT(param, value, tc) {
    // smoothed, click-free parameter change
    param.setTargetAtTime(value, ctx.currentTime, tc || 0.05);
  }

  function makeBuffer(seconds, fill, channels) {
    var len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    var b = ctx.createBuffer(channels || 1, len, ctx.sampleRate);
    for (var c = 0; c < (channels || 1); c++) fill(b.getChannelData(c), len, ctx.sampleRate, c);
    return b;
  }

  function buildBuffers() {
    bufWhite = makeBuffer(2.5, function (d, n) {
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    });
    bufBrown = makeBuffer(3, function (d, n) {
      var last = 0;
      for (var i = 0; i < n; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = last * 3.5;
      }
    });
    // slowly varying random flutter, roughly -1..1 (value noise, ~25 Hz features)
    bufFlutter = makeBuffer(4, function (d, n, sr) {
      var step = Math.floor(sr / 25), a = Math.random() * 2 - 1, b = Math.random() * 2 - 1;
      for (var i = 0; i < n; i++) {
        var k = i % step;
        if (k === 0) { a = b; b = Math.random() * 2 - 1; }
        var t = k / step; t = t * t * (3 - 2 * t);
        d[i] = a + (b - a) * t;
      }
    });
    // sparse droplet splatter: short soft-decaying noise grains at random times
    bufCrackle = makeBuffer(3, function (d, n, sr) {
      var i = 0;
      while (i < n) {
        i += Math.floor(sr * rnd(0.002, 0.016));
        var amp = Math.pow(Math.random(), 2.2) * 0.9;
        var len = Math.floor(sr * rnd(0.0015, 0.006));
        var atk = Math.floor(sr * 0.0004);
        for (var j = 0; j < len && i + j < n; j++) {
          var env = j < atk ? j / atk : Math.exp(-(j - atk) / (len * 0.25));
          d[i + j] += (Math.random() * 2 - 1) * amp * env;
        }
      }
      // tame wrap-around click
      for (var z = 0; z < 64 && z < n; z++) { d[z] *= z / 64; d[n - 1 - z] *= z / 64; }
    });
  }

  function buildReverbIR() {
    // short, dark "wet room" impulse response
    return makeBuffer(0.9, function (d, n, sr, ch) {
      var lp = 0;
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var x = (Math.random() * 2 - 1) * Math.exp(-t * 5.5);
        lp += (x - lp) * (0.35 - 0.25 * (i / n)); // darker towards the tail
        d[i] = i < sr * 0.004 ? lp * (i / (sr * 0.004)) : lp;
      }
    }, 2);
  }

  function init() {
    if (ctx) return true;
    if (!AC) return false;
    try { ctx = new AC(); } catch (e) { ctx = null; return false; }

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.008;
    comp.release.value = 0.25;

    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_LEVEL;
    // gentle top-end softening so nothing gets harsh
    var soft = ctx.createBiquadFilter();
    soft.type = 'lowpass'; soft.frequency.value = 11000; soft.Q.value = 0.5;

    dry = ctx.createGain(); dry.gain.value = 1;
    wet = ctx.createGain(); wet.gain.value = 0.28;
    try {
      var conv = ctx.createConvolver();
      conv.buffer = buildReverbIR();
      wet.connect(conv); conv.connect(comp);
    } catch (e) {
      // fallback: short feedback delay as "wetness"
      var dl = ctx.createDelay(0.5), fb = ctx.createGain();
      dl.delayTime.value = 0.06; fb.gain.value = 0.3;
      wet.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(comp);
    }
    dry.connect(comp);
    comp.connect(soft); soft.connect(master); master.connect(ctx.destination);

    buildBuffers();

    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        try {
          if (!ctx) return;
          if (document.hidden) { stopAll(); if (ctx.suspend) ctx.suspend(); }
          else if (ctx.resume) ctx.resume();
        } catch (e) { /* ignore */ }
      });
    }
    return true;
  }

  function ready() {
    return !!(ctx && ctx.state !== 'closed');
  }

  function loopSrc(buf, rate) {
    var s = ctx.createBufferSource();
    s.buffer = buf; s.loop = true;
    if (rate) s.playbackRate.value = rate;
    return s;
  }
  function startLoop(s) { s.start(ctx.currentTime, Math.random() * s.buffer.duration * 0.9); }

  // send a node into dry + wet buses
  function out(node, wetAmt) {
    var g = ctx.createGain(); g.gain.value = 1;
    node.connect(g); g.connect(dry);
    if (wetAmt > 0) { var w = ctx.createGain(); w.gain.value = wetAmt; node.connect(w); w.connect(wet); }
    return g;
  }

  // one-shot voice bookkeeping (polyphony)
  function acquire(force) {
    if (!ready() || muted) return false;
    if (!force && voices >= MAX_VOICES) return false;
    voices++; return true;
  }
  function releaseAt(node, pool) {
    node.onended = function () {
      if (pool === 'blip') blips = Math.max(0, blips - 1); else voices = Math.max(0, voices - 1);
    };
  }

  // ---------------------------------------------------------- continuous voices
  // Generic continuous voice manager: builds lazily, tears down after idle.
  function Continuous(build) {
    this.build = build; this.nodes = null; this.idleTimer = null; this.lastT = 0;
  }
  Continuous.prototype.ensure = function () {
    if (!this.nodes) this.nodes = this.build();
    return this.nodes;
  };
  Continuous.prototype.active = function (on) {
    var self = this;
    if (on) {
      if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    } else if (this.nodes && !this.idleTimer && typeof setTimeout !== 'undefined') {
      this.idleTimer = setTimeout(function () { self.idleTimer = null; self.teardown(); }, 1200);
    }
  };
  Continuous.prototype.teardown = function () {
    var n = this.nodes; this.nodes = null;
    if (!n) return;
    var t = now();
    try { n.out.gain.cancelScheduledValues(t); n.out.gain.setTargetAtTime(0, t, 0.03); } catch (e) {}
    (n.srcs || []).forEach(function (s) { try { s.stop(t + 0.2); } catch (e) {} });
    typeof setTimeout !== "undefined" && setTimeout(function () {
      try { n.out.disconnect(); } catch (e) {}
    }, 400);
  };
  Continuous.prototype.dt = function () {
    var t = now(), d = t - this.lastT; this.lastT = t;
    return d > 0 && d < 0.25 ? d : 1 / 60;
  };

  // ---- spray: high-pressure jet hiss + droplet splatter
  var sprayV = new Continuous(function () {
    var n = { srcs: [] };
    var hiss = loopSrc(bufWhite, 1);
    var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900; hp.Q.value = 0.6;
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3500; bp.Q.value = 0.55;
    var shelf = ctx.createBiquadFilter(); shelf.type = 'lowpass'; shelf.frequency.value = 6000; shelf.Q.value = 0.4;
    var flutterGain = ctx.createGain(); flutterGain.gain.value = 0.75;
    var flut = loopSrc(bufFlutter, rnd(0.9, 1.1));
    var flutDepth = ctx.createGain(); flutDepth.gain.value = 0.22;
    flut.connect(flutDepth); flutDepth.connect(flutterGain.gain);
    hiss.connect(hp); hp.connect(bp); bp.connect(shelf); shelf.connect(flutterGain);

    // body: lower rushing component so it feels like water, not static
    var body = loopSrc(bufWhite, 0.73);
    var bodyBp = ctx.createBiquadFilter(); bodyBp.type = 'bandpass'; bodyBp.frequency.value = 900; bodyBp.Q.value = 0.7;
    var bodyG = ctx.createGain(); bodyG.gain.value = 0.35;
    body.connect(bodyBp); bodyBp.connect(bodyG); bodyG.connect(flutterGain);

    // splatter crackle
    var crk = loopSrc(bufCrackle, rnd(0.95, 1.05));
    var crkHp = ctx.createBiquadFilter(); crkHp.type = 'highpass'; crkHp.frequency.value = 1400;
    var crkLp = ctx.createBiquadFilter(); crkLp.type = 'lowpass'; crkLp.frequency.value = 7000;
    var crkG = ctx.createGain(); crkG.gain.value = 0;
    crk.connect(crkHp); crkHp.connect(crkLp); crkLp.connect(crkG);

    var vol = ctx.createGain(); vol.gain.value = 0;
    flutterGain.connect(vol); crkG.connect(vol);
    n.out = vol; out(vol, 0.25);
    [hiss, flut, body, crk].forEach(function (s) { startLoop(s); n.srcs.push(s); });
    n.vol = vol; n.bp = bp; n.shelf = shelf; n.crkG = crkG; n.bodyG = bodyG; n.last = -1;
    return n;
  });

  function spray(intensity) {
    if (!ready()) return;
    var i = clamp01(intensity);
    if (i <= 0.001) {
      if (sprayV.nodes && sprayV.nodes.last !== 0) { setT(sprayV.nodes.vol.gain, 0, 0.08); sprayV.nodes.last = 0; }
      sprayV.active(false); return;
    }
    var n = sprayV.ensure(); sprayV.active(true);
    if (Math.abs(n.last - i) < 0.01) return;  // cheap when called 60×/s with same value
    n.last = i;
    setT(n.vol.gain, 0.08 + 0.32 * i, 0.06);
    setT(n.bp.frequency, 2200 + 2600 * i, 0.08);
    setT(n.shelf.frequency, 4200 + 3800 * i, 0.08);
    setT(n.crkG.gain, 0.25 + 0.9 * i, 0.08);
    setT(n.bodyG.gain, 0.45 - 0.15 * i, 0.1);
  }

  // ---- scrub: bristles with tremolo + foam bubble blips
  var scrubV = new Continuous(function () {
    var n = { srcs: [] };
    var src = loopSrc(bufWhite, 1.13);
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3000; bp.Q.value = 0.9;
    var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500; lp.Q.value = 0.3;
    var trem = ctx.createGain(); trem.gain.value = 0.55;
    var lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 12;
    var lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0.45;
    lfo.connect(lfoDepth); lfoDepth.connect(trem.gain);
    // a little randomness on the stroke rhythm
    var flut = loopSrc(bufFlutter, 0.6);
    var flutDepth = ctx.createGain(); flutDepth.gain.value = 1.5;
    flut.connect(flutDepth); flutDepth.connect(lfo.frequency);

    // squishy foam layer: low-mid filtered noise
    var squish = loopSrc(bufBrown, 1);
    var sqBp = ctx.createBiquadFilter(); sqBp.type = 'bandpass'; sqBp.frequency.value = 500; sqBp.Q.value = 1.1;
    var sqG = ctx.createGain(); sqG.gain.value = 0.5;
    squish.connect(sqBp); sqBp.connect(sqG);

    src.connect(bp); bp.connect(lp); lp.connect(trem);
    var vol = ctx.createGain(); vol.gain.value = 0;
    trem.connect(vol); sqG.connect(vol);
    n.out = vol; out(vol, 0.2);
    lfo.start(); n.srcs.push(lfo);
    [src, flut, squish].forEach(function (s) { startLoop(s); n.srcs.push(s); });
    n.vol = vol; n.bp = bp; n.lfo = lfo; n.last = -1;
    return n;
  });

  function bubbleBlip(level) {
    if (!ready() || muted || blips >= MAX_BLIPS) return;
    blips++;
    var t = now() + rnd(0, 0.01);
    var f = rnd(800, 2500), d = rnd(0.025, 0.06);
    var o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * rnd(1.25, 1.6), t + d); // bubbles chirp upwards
    var g = ctx.createGain();
    var a = (0.025 + 0.04 * Math.random()) * (0.5 + 0.5 * level);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(a, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); out(g, 0.35);
    releaseAt(o, 'blip');
    o.start(t); o.stop(t + d + 0.02);
  }

  function scrub(intensity) {
    if (!ready()) return;
    var i = clamp01(intensity);
    if (i <= 0.001) {
      if (scrubV.nodes && scrubV.nodes.last !== 0) { setT(scrubV.nodes.vol.gain, 0, 0.07); scrubV.nodes.last = 0; }
      scrubV.active(false); scrubV.dt(); return;
    }
    var n = scrubV.ensure(); scrubV.active(true);
    var dt = scrubV.dt();
    if (Math.abs(n.last - i) >= 0.01) {
      n.last = i;
      setT(n.vol.gain, 0.06 + 0.26 * i, 0.06);
      setT(n.bp.frequency, 2300 + 1600 * i, 0.1);
      setT(n.lfo.frequency, 10 + 4 * i, 0.15);
    }
    var rate = 4 + 22 * i;   // bubbles per second
    if (Math.random() < rate * dt) bubbleBlip(i);
  }

  // ---- squeegee: wet rubber swish + gurgle + squelches
  var squeegeeV = new Continuous(function () {
    var n = { srcs: [] };
    var src = loopSrc(bufWhite, 0.9);
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 1.3;
    var bp2 = ctx.createBiquadFilter(); bp2.type = 'peaking'; bp2.frequency.value = 1200; bp2.Q.value = 1; bp2.gain.value = 3;
    var swG = ctx.createGain(); swG.gain.value = 0;
    src.connect(bp); bp.connect(bp2); bp2.connect(swG);

    var gsrc = loopSrc(bufBrown, 1);
    var glp = ctx.createBiquadFilter(); glp.type = 'lowpass'; glp.frequency.value = 550; glp.Q.value = 6;
    var gmod = loopSrc(bufFlutter, 0.18);       // slow random filter wobble -> gurgle
    var gmodD = ctx.createGain(); gmodD.gain.value = 260;
    gmod.connect(gmodD); gmodD.connect(glp.frequency);
    var gG = ctx.createGain(); gG.gain.value = 0;
    gsrc.connect(glp); glp.connect(gG);

    var vol = ctx.createGain(); vol.gain.value = 1;
    swG.connect(vol); gG.connect(vol);
    n.out = vol; out(vol, 0.3);
    [src, gsrc, gmod].forEach(function (s) { startLoop(s); n.srcs.push(s); });
    n.swG = swG; n.bp = bp; n.gG = gG; n.glp = glp; n.ls = -1; n.lw = -1;
    return n;
  });

  function squelch(level) {
    if (!ready() || muted || blips >= MAX_BLIPS) return;
    blips++;
    var t = now(), d = rnd(0.07, 0.13);
    var o = ctx.createOscillator(); o.type = 'sine';
    var f = rnd(280, 460);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.35, t + d);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.07 * level, t + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(og); out(og, 0.3);
    var ns = ctx.createBufferSource(); ns.buffer = bufWhite;
    var nlp = ctx.createBiquadFilter(); nlp.type = 'lowpass';
    nlp.frequency.setValueAtTime(1800, t); nlp.frequency.exponentialRampToValueAtTime(300, t + d);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.05 * level, t + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + d);
    ns.connect(nlp); nlp.connect(ng); out(ng, 0.3);
    releaseAt(o, 'blip');
    o.start(t); o.stop(t + d + 0.02);
    ns.start(t, Math.random() * 2); ns.stop(t + d + 0.02);
  }

  function squeegee(speed, wetness) {
    if (!ready()) return;
    var s = clamp01(speed), w = clamp01(wetness === undefined ? 0.5 : wetness);
    if (s <= 0.001) {
      var m = squeegeeV.nodes;
      if (m && m.ls !== 0) { setT(m.swG.gain, 0, 0.06); setT(m.gG.gain, 0, 0.15); m.ls = 0; m.lw = -1; }
      squeegeeV.active(false); squeegeeV.dt(); return;
    }
    var n = squeegeeV.ensure(); squeegeeV.active(true);
    var dt = squeegeeV.dt();
    if (Math.abs(n.ls - s) >= 0.01 || Math.abs(n.lw - w) >= 0.01) {
      n.ls = s; n.lw = w;
      setT(n.swG.gain, 0.05 + 0.3 * s, 0.05);
      setT(n.bp.frequency, 300 + 900 * s, 0.06);
      setT(n.bp.Q, 1.6 - 0.6 * w, 0.1);
      setT(n.gG.gain, w * (0.15 + 0.35 * s), 0.12);
      setT(n.glp.frequency, 380 + 300 * s, 0.15);
    }
    if (s > 0.45) {
      var rate = (s - 0.45) * 7 * (0.4 + 0.6 * w);  // squelches per second
      if (Math.random() < rate * dt) squelch(0.5 + 0.5 * s);
    }
  }

  function stopAll() {
    sprayV.teardown(); scrubV.teardown(); squeegeeV.teardown();
    [sprayV, scrubV, squeegeeV].forEach(function (v) {
      if (v.idleTimer) { clearTimeout(v.idleTimer); v.idleTimer = null; }
    });
  }

  // --------------------------------------------------------------- one-shots
  function env(g, t, peak, atk, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + atk + dec);
  }

  function pop() {
    if (!ready()) return;
    var t = now();
    if (lastPop >= 0 && t - lastPop < POP_MIN_GAP) return;
    if (!acquire()) return;
    lastPop = t;
    var f = rnd(500, 1000), d = rnd(0.04, 0.07);
    var o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.2, t + d * 0.6);
    var g = ctx.createGain(); env(g, t, rnd(0.07, 0.11), 0.002, d);
    o.connect(g); out(g, 0.35);
    // tiny wet 'tk' of the bubble membrane
    var ns = ctx.createBufferSource(); ns.buffer = bufWhite;
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rnd(2500, 4000); bp.Q.value = 1.5;
    var ng = ctx.createGain(); env(ng, t, 0.04, 0.001, 0.012);
    ns.connect(bp); bp.connect(ng); out(ng, 0.2);
    releaseAt(o);
    o.start(t); o.stop(t + d + 0.03);
    ns.start(t, Math.random() * 2); ns.stop(t + 0.03);
  }

  function bell(t, freq, peak, dur) {
    var g = ctx.createGain(); env(g, t, peak, 0.004, dur);
    var o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = freq;
    var o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.756;
    var g2 = ctx.createGain(); env(g2, t, peak * 0.25, 0.003, dur * 0.35);
    var o3 = ctx.createOscillator(); o3.type = 'triangle'; o3.frequency.value = freq * 2;
    var g3 = ctx.createGain(); env(g3, t, peak * 0.18, 0.004, dur * 0.6);
    o1.connect(g); o2.connect(g2); o3.connect(g3);
    out(g, 0.35); out(g2, 0.35); out(g3, 0.35);
    [o1, o2, o3].forEach(function (o) { o.start(t); o.stop(t + dur + 0.05); });
    return o1;
  }

  function coin() {
    if (!acquire(true)) return;
    var t = now() + 0.005;
    bell(t, 1318.5, 0.13, 0.35);                 // E6
    var last = bell(t + 0.085, 1975.5, 0.15, 0.7); // B6
    releaseAt(last);
  }

  function splash() {
    if (!acquire()) return;
    var t = now(), d = 0.55;
    var ns = ctx.createBufferSource(); ns.buffer = bufWhite;
    var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(3800, t); lp.frequency.exponentialRampToValueAtTime(450, t + d);
    var g = ctx.createGain(); env(g, t, 0.3, 0.012, d);
    ns.connect(lp); lp.connect(g); out(g, 0.45);
    // low "plunge" body
    var bs = ctx.createBufferSource(); bs.buffer = bufBrown;
    var blp = ctx.createBiquadFilter(); blp.type = 'lowpass'; blp.frequency.value = 400;
    var bg = ctx.createGain(); env(bg, t, 0.35, 0.02, 0.35);
    bs.connect(blp); blp.connect(bg); out(bg, 0.3);
    // splatter droplets
    var cs = ctx.createBufferSource(); cs.buffer = bufCrackle;
    var chp = ctx.createBiquadFilter(); chp.type = 'highpass'; chp.frequency.value = 1500;
    var cg = ctx.createGain(); env(cg, t + 0.03, 0.5, 0.02, 0.5);
    cs.connect(chp); chp.connect(cg); out(cg, 0.4);
    releaseAt(ns);
    ns.start(t, Math.random()); ns.stop(t + d + 0.05);
    bs.start(t, Math.random()); bs.stop(t + 0.45);
    cs.start(t, Math.random()); cs.stop(t + 0.6);
    for (var k = 0; k < 3; k++) {
      (function (delay) { typeof setTimeout !== "undefined" && setTimeout(function () { try { bubbleBlip(0.6); } catch (e) {} }, delay); })(120 + k * rnd(60, 110));
    }
  }

  // C major pentatonic, C5 upwards
  var PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];

  function reveal(progress) {
    if (!acquire()) return;
    var p = clamp01(progress);
    var f = PENTA[Math.min(PENTA.length - 1, Math.round(p * (PENTA.length - 1)))];
    var t = now() + 0.005, d = 0.9;
    var o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(f * 0.97, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
    var o2 = ctx.createOscillator(); o2.type = 'sine';
    o2.frequency.setValueAtTime(f * 2 * 0.97, t);
    o2.frequency.exponentialRampToValueAtTime(f * 2, t + 0.08);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.1, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    var g2 = ctx.createGain(); g2.gain.value = 0.25;
    o.connect(g); o2.connect(g2); g2.connect(g); out(g, 0.5);
    releaseAt(o);
    o.start(t); o.stop(t + d + 0.05);
    o2.start(t); o2.stop(t + d + 0.05);
  }

  function note(t, freq, peak, dur, type) {
    var o = ctx.createOscillator(); o.type = type || 'triangle'; o.frequency.value = freq;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.setTargetAtTime(peak * 0.6, t + 0.012, 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var s = ctx.createOscillator(); s.type = 'sine'; s.frequency.value = freq * 2;
    var sg = ctx.createGain(); sg.gain.value = 0.18;
    o.connect(g); s.connect(sg); sg.connect(g); out(g, 0.4);
    o.start(t); o.stop(t + dur + 0.05);
    s.start(t); s.stop(t + dur + 0.05);
    return o;
  }

  function win() {
    if (!acquire(true)) return;
    var t = now() + 0.02;
    // original little tune in F major: rising sparkle then settle on the tonic
    var mel = [
      [0.00, 698.46, 0.25], // F5
      [0.11, 880.00, 0.25], // A5
      [0.22, 1046.5, 0.25], // C6
      [0.33, 932.33, 0.22], // Bb5
      [0.44, 1174.66, 0.28],// D6
      [0.58, 1046.5, 0.22], // C6
      [0.72, 1396.91, 0.8]  // F6 (held)
    ];
    var last = null;
    mel.forEach(function (m) { last = note(t + m[0], m[1], 0.11, m[2] + (m === mel[mel.length - 1] ? 0.6 : 0.05)); });
    // soft pad chord under the end
    [349.23, 440.0, 523.25].forEach(function (f) { note(t + 0.72, f, 0.045, 1.0, 'sine'); });
    // shimmer
    bell(t + 0.74, 2093.0, 0.05, 0.6);
    releaseAt(last);
  }

  function tap() {
    if (!acquire()) return;
    var t = now();
    var o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(950, t);
    o.frequency.exponentialRampToValueAtTime(650, t + 0.05);
    var g = ctx.createGain(); env(g, t, 0.08, 0.003, 0.06);
    o.connect(g); out(g, 0.1);
    releaseAt(o);
    o.start(t); o.stop(t + 0.09);
  }

  // ------------------------------------------------------------ control
  function unlock() {
    if (!init()) return;
    if (ctx.state !== 'running' && ctx.resume) {
      var p = ctx.resume();
      if (p && p.catch) p.catch(function () {});
    }
    // iOS: play a silent buffer inside the gesture
    var b = ctx.createBuffer(1, 1, 22050);
    var s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination);
    s.start(0);
  }

  function setMuted(m) {
    muted = !!m;
    api.muted = muted;
    if (!ready()) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, ctx.currentTime, 0.08);
  }

  var api = {
    muted: false,
    unlock: safe(unlock),
    setMuted: safe(setMuted),
    spray: safe(spray),
    scrub: safe(scrub),
    squeegee: safe(squeegee),
    stopAll: safe(stopAll),
    pop: safe(pop),
    coin: safe(coin),
    splash: safe(splash),
    reveal: safe(reveal),
    win: safe(win),
    tap: safe(tap)
  };

  root.CarpetAudio = api;
})(typeof window !== 'undefined' ? window : globalThis);
