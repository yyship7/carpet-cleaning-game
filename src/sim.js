/* 洗地毯 — cleaning simulation. Pure computation, no DOM. Attaches window.CarpetSim (API: CONTRACT.md).
 *
 * Dirt moves through the carpet in units of mass and is never deleted except by being pushed off the edge:
 *   surf --spray--> water            loose dust, only wetting + jet needed
 *   deep, stain --brush+foam--> loose   needs a soaked pile; `loose` holds at most 1 per cell, so deep dirt takes rounds
 *   loose --spray--> water           water saturates, so black water must be squeegeed before more comes out
 *   water --squeegee--> off the carpet
 */
(function (root) {
  'use strict';

  const PASS = 0.90, STAR2 = 0.95, STAR3 = 0.99;
  const SEC_X = 4, SEC_Y = 6;
  const WATER_MAX = 1.2;         // surface water a cell can hold
  const LATHER = 0.5;            // soak needed before the foam gets into the pile and cleans
  const FOAM_SPREAD = 1.25;      // foam spreads this much wider than the bristles
  const SLICE = 24;              // slow processes run on 1/SLICE of the rows per tick
  // how much each kind of dirt counts in the clean % (moving dirt along its way already earns part of the credit)
  const W_SURF = 0.3, W_LOOSE = 0.88, W_WATER = 0.7;

  const T = {                    // rates per second (spray) or per cell of travel (brush)
    surf: 34, soak: 17, flush: 24, water: 26, crust: 3.2,
    foam: 0.030, deep: 0.031, stain: 0.030
  };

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

  // ------------------------------------------------------------------ difficulty
  // Learning curve: one new idea at a time, each given a few carpets to sink in.
  //   1-2  spray, brush, squeegee in any order works, one round is enough
  //   3    the pile has to be wet before the foam cleans        4    foam has to be rinsed before the squeegee
  //   5    hidden specks to find by zooming in (only for the stars, never for the 90 % pass)
  //   6    oil                                                  8    dried mud
  // From 7 on every fourth carpet is a breather, so effort rises in waves instead of a straight climb.
  function params(level) {
    const L = Math.max(1, level | 0);
    const k = 1 - Math.exp(-(L - 1) / 14), rest = L >= 7 && L % 4 === 3;
    return {
      level: L, rest,
      depth: (0.26 + 1.62 * k) * (rest ? 0.6 : 1),           // average layers of embedded dirt
      hard: 0.65 + 0.6 * k,                                  // how firmly it sits (more scrubbing, more soaking)
      stain: Math.min(1.6, 0.4 + 0.11 * (L - 1)) * (rest ? 0.7 : 1), // stain strength
      dryHelp: L < 3 ? 1 : 0,                                // 1 = foam cleans even where the pile is not soaked
      rinseHelp: L < 4 ? 1 : 0,                              // 1 = the squeegee takes scrubbed dirt without rinsing first
      oil: L < 6 || rest ? 0 : Math.min(0.55, 0.25 + 0.025 * (L - 6)),   // share of stains that are oil
      crust: L < 8 || rest ? 0 : Math.min(9, 2 + Math.floor((L - 8) / 3)), // number of dried mud lumps
      hidden: L < 5 ? 0 : L < 6 ? 1 : rest ? 2 : Math.min(6, 2 + Math.floor((L - 5) / 3)),   // hidden specks
      sneak: clamp((L - 5) / 20, 0, 1)                       // how well they blend in: 0 easy .. 1 hard
    };
  }
  // tool sizes in css px for the bought upgrades; the only place they are defined
  function toolSizes(up) {
    return {
      spray: 34 + 3 * up.spray, brush: 42 + 3.5 * up.brush, blade: 66 + 8 * up.squeegee,
      sprayPow: 1.5 + 0.12 * up.spray, brushPow: 1.4 + 0.12 * up.brush
    };
  }

  // ------------------------------------------------------------------ setup
  function create(o) {
    const gw = o.gw | 0, gh = o.gh | 0, n = gw * gh, level = Math.max(1, o.level | 0), p = params(level);
    const F = () => new Float32Array(n);
    const s = {
      gw, gh, n, level, p, seed: o.seed >>> 0,
      surf: F(), deep: F(), stain: F(), soft: F(), crust: F(), loose: F(), foam: F(), soak: F(),
      water: F(), waterDirt: F(), sheen: F(), flash: F(), nz: F(), nz2: F(),
      surf0: null, deep0: null, stain0: null, crust0: null, kind: new Uint8Array(n),
      mask: o.mask && o.mask.length === n ? o.mask : F().fill(1),
      stamp: new Uint32Array(n),
      rowDirty: new Uint8Array(gh).fill(1), rowLive: new Uint8Array(gh), dMin: 0, dMax: gh - 1,
      tint: [96, 84, 66], stainCol: null, oilCol: null, crustCol: null, looseCol: null, waterCol: null,
      clean: 0, stars: 0, foamSum: 0, waterSum: 0, total0: 1, sec: [], secNew: [],
      out: { water: 0, dirt: 0 }, stroke: { water: 0, dirt: 0 }, edge: [], ev: {},
      tools: { sprayR: 9.5, sprayPow: 1, brushR: 12, brushPow: 1, bladeHalf: 22 },
      blade: { x: gw / 2, y: 0, nx: 0, ny: 1, half: 22, K: 0, wl: null, dl: null, tmp: null, strokeId: 0, active: false },
      rub: { x: 0, y: 0, b: 0 }, phase: 0,
      wash: 0, hid: [], hidNew: []
    };
    const rnd = mulberry((o.seed ^ 0x51f15e) >>> 0);
    const d = o.dirt || {}, g = d.grime && d.grime.length === n ? d.grime : null, st = d.stain && d.stain.length === n ? d.stain : null;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      s.nz[i] = hash2(x, y + level * 977); s.nz2[i] = hash2(x * 7 + 13, y * 3 + 5);
      const v = g ? g[i] : 0.7, t = clamp((v - 0.45) / 0.55, 0, 1);
      s.surf[i] = clamp(0.35 + 0.65 * v, 0, 1);
      // light areas have one thin layer; edges, walking path and footprints are packed deep
      s.deep[i] = Math.min(3.2, p.depth * (0.42 + 1.25 * Math.pow(t, 1.4)) * (0.92 + 0.16 * s.nz[i]));
      if (st && st[i] > 0.02) { s.stain[i] = st[i] * p.stain; s.kind[i] = 1; }
    }
    if (p.oil > 0) pickOil(s, p, rnd);
    if (p.crust > 0) addCrust(s, p, rnd);
    placeHidden(s, p, o.detail && o.detail.length === n ? o.detail : null);
    for (const k of ['surf', 'deep', 'stain', 'crust']) s[k + '0'] = s[k].slice();
    if (d.tint && d.tint.length >= 3) s.tint = [d.tint[0], d.tint[1], d.tint[2]];
    const c = s.tint;
    s.stainCol = [c[0] * 0.72 + 4, c[1] * 0.68 + 2, c[2] * 0.6];
    s.oilCol = [c[0] * 0.70 + 8, c[1] * 0.70 + 4, c[2] * 0.42];
    s.crustCol = [c[0] * 0.9 + 62, c[1] * 0.9 + 58, c[2] * 0.9 + 50];
    s.looseCol = [c[0] * 0.85 + 26, c[1] * 0.85 + 24, c[2] * 0.85 + 22];
    s.waterCol = [c[0] * 0.55 + 6, c[1] * 0.55 + 6, c[2] * 0.55 + 6];
    for (let r = 0; r < SEC_Y; r++) for (let q = 0; q < SEC_X; q++) {
      s.sec.push({ x0: Math.round(q * gw / SEC_X), y0: Math.round(r * gh / SEC_Y), x1: Math.round((q + 1) * gw / SEC_X), y1: Math.round((r + 1) * gh / SEC_Y), m0: 0, clean: 0, done: false });
    }
    bladeInit(s);
    measure(s);                                  // fills in the starting masses
    for (const q of s.sec) q.m0 = Math.max(1e-3, q.m);
    s.total0 = Math.max(1e-3, s.total);
    measure(s);
    return s;
  }
  // whole stains (connected blobs) turn into oil, at least one from the level where oil appears
  function pickOil(s, p, rnd) {
    const { gw, gh, stain, kind } = s, seen = new Uint8Array(s.n), blobs = [];
    for (let i = 0; i < s.n; i++) {
      if (!kind[i] || seen[i]) continue;
      const q = [i], b = []; seen[i] = 1;
      while (q.length) {
        const j = q.pop(), x = j % gw, y = (j / gw) | 0; b.push(j);
        if (x > 0 && kind[j - 1] && !seen[j - 1]) { seen[j - 1] = 1; q.push(j - 1); }
        if (x < gw - 1 && kind[j + 1] && !seen[j + 1]) { seen[j + 1] = 1; q.push(j + 1); }
        if (y > 0 && kind[j - gw] && !seen[j - gw]) { seen[j - gw] = 1; q.push(j - gw); }
        if (y < gh - 1 && kind[j + gw] && !seen[j + gw]) { seen[j + gw] = 1; q.push(j + gw); }
      }
      if (b.length > 25) blobs.push(b);
    }
    blobs.sort((a, b) => b.length - a.length);
    blobs.forEach((b, k) => { if (k === 1 || (blobs.length === 1 && k === 0) || rnd() < p.oil) for (const j of b) { kind[j] = 2; stain[j] *= 0.9; } });
  }
  function addCrust(s, p, rnd) {
    const { gw, gh, crust } = s, placed = [], u = gw / 175;
    for (let k = 0; k < p.crust; k++) {
      let cx = 0, cy = 0;
      for (let t = 0; t < 20; t++) {
        cx = gw * (0.1 + 0.8 * rnd()); cy = gh * (0.07 + 0.86 * rnd());
        if (!placed.some(q => Math.hypot(q[0] - cx, q[1] - cy) < 26 * u)) break;
      }
      placed.push([cx, cy]);
      const r = (5 + 4 * rnd()) * u, a1 = rnd() * 6.28, a2 = rnd() * 6.28, R = Math.ceil(r * 1.4);
      for (let y = Math.max(0, cy - R | 0); y <= Math.min(gh - 1, cy + R); y++) for (let x = Math.max(0, cx - R | 0); x <= Math.min(gw - 1, cx + R); x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, a = Math.atan2(dy, dx);
        const e = Math.hypot(dx, dy) / (r * (1 + 0.16 * Math.sin(3 * a + a1) + 0.09 * Math.sin(5 * a + a2)));
        if (e < 1) crust[y * gw + x] = Math.max(crust[y * gw + x], Math.min(1, (1 - e) * 3.2) * (0.86 + 0.14 * s.nz[y * gw + x]));
      }
    }
  }
  // Hidden specks: tiny stains deep in the pile. Washing never removes them; the fine brush (zoomed in) does.
  // Later levels put them where the pattern is busy (o.detail, 0..1 per cell) and make them smaller.
  function placeHidden(s, p, detail) {
    const { gw, gh, mask } = s, rnd = mulberry((s.seed ^ 0x7e57ed) >>> 0), cand = [], u = gw / 175;
    for (let k = 0; k < 500; k++) {
      const x = gw * (0.07 + 0.86 * rnd()), y = gh * (0.05 + 0.90 * rnd()), i = (y | 0) * gw + (x | 0);
      if (mask[i] < 1) continue;
      cand.push({ x, y, score: rnd() + (detail ? detail[i] * 3 * p.sneak : 0) });
    }
    cand.sort((a, b) => b.score - a.score);
    for (let gap = gw * 0.3; s.hid.length < p.hidden && gap > 1; gap *= 0.7) for (const c of cand) {
      if (s.hid.length >= p.hidden) break;
      if (s.hid.some(h => Math.hypot(h.x - c.x, h.y - c.y) < gap)) continue;
      s.hid.push({ x: c.x, y: c.y, r: lerp(2.3, 1.6, p.sneak) * u * (0.9 + 0.2 * rnd()), rot: rnd() * 6.28, seed: rnd() * 1e6 | 0, p: 0, dwell: 0, found: false });
    }
  }
  function setTools(s, t) {
    Object.assign(s.tools, t);
    if (!s.blade.K || Math.abs(s.blade.half - s.tools.bladeHalf) > 0.01) bladeInit(s);
  }

  // ------------------------------------------------------------------ helpers
  function mark(s, y0, y1) {
    y0 = Math.max(0, y0 | 0); y1 = Math.min(s.gh - 1, y1 | 0);
    if (y1 < y0) return;
    for (let y = y0; y <= y1; y++) { s.rowDirty[y] = 1; s.rowLive[y] = 1; }
    if (y0 < s.dMin) s.dMin = y0;
    if (y1 > s.dMax) s.dMax = y1;
  }
  function addWater(s, i, w, d) {
    if (w <= 0 && d <= 0) return;
    const dirt = s.water[i] * s.waterDirt[i] + d;
    let nw = s.water[i] + w;
    if (dirt > nw) nw = dirt;                    // thick sludge
    s.water[i] = nw;
    s.waterDirt[i] = nw > 1e-5 ? Math.min(1, dirt / nw) : 0;
  }
  function visible(s, i) {
    const w = s.water[i];
    const v = 0.5 * s.surf[i] + 1.25 * s.deep[i] + 1.3 * s.stain[i] + 2 * s.crust[i] + 0.9 * s.loose[i] + (w > 0 ? Math.min(1, w) * s.waterDirt[i] : 0);
    return v < 0.001 ? 0 : 1 - Math.exp(-v);
  }
  function event(s, k, on) { if (on) s.ev[k] = (s.ev[k] || 0) + 1; }
  function eachStamp(pts, gap, fn) {
    const st = [];
    if (pts.length < 2) st.push(pts[0]);
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / gap));
      for (let q = 1; q <= m; q++) st.push([lerp(ax, bx, q / m), lerp(ay, by, q / m)]);
    }
    for (const p of st) fn(p[0], p[1], st.length);
  }

  // ------------------------------------------------------------------ spray: soak, blast dust and crust, flush loosened dirt
  function spray(s, pts, dt) {
    const R = s.tools.sprayR, pow = s.tools.sprayPow;
    const C = { lifted: 0, area: 0, sat: 0 };
    if (pts.length && dt > 0) eachStamp(pts, R * 0.4, (x, y, m) => sprayStamp(s, x, y, R, pow, dt / m, C));
    event(s, 'dirtyWater', C.area > 0 && C.sat > C.area * 0.45);
    return { lifted: C.lifted };
  }
  function sprayStamp(s, gx, gy, R, pow, dt, C) {
    const { gw, gh, surf, deep, crust, loose, foam, soak, water, waterDirt, flash } = s;
    const hard = s.p.hard, R2 = R * R, RO = R * 1.4, RO2 = RO * RO;
    const x0 = Math.max(0, Math.floor(gx - RO)), x1 = Math.min(gw - 1, Math.ceil(gx + RO));
    const y0 = Math.max(0, Math.floor(gy - RO)), y1 = Math.min(gh - 1, Math.ceil(gy + RO));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - gy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - gx, d2 = dx * dx + dy * dy;
        if (d2 > RO2) continue;
        const i = y * gw + x;
        if (d2 > R2) {                           // splash ring: a little clean water, no cleaning power
          const wr = (1 - (Math.sqrt(d2) - R) / (RO - R)) * 0.2;
          if (water[i] < wr) addWater(s, i, Math.min(wr - water[i], 8 * dt), 0);
          continue;
        }
        const q = 1 - d2 / R2, w = q * (1.5 - 0.5 * q), k = dt * w * pow;   // broad flat-ish jet
        C.area++;
        if (w > flash[i]) flash[i] = w;
        // dried mud: shields everything under it until the jet has worked on it long enough
        if (crust[i] > 0) {
          const c = Math.min(crust[i], T.crust * k * (q > 0.3 ? 1 : 0.3) / (0.7 + 0.3 * hard));
          crust[i] -= c;
          loose[i] = Math.min(1, loose[i] + c * 0.7);
          addWater(s, i, 4 * k, c * 0.3); C.lifted += c;
          if (crust[i] < 0.12) { loose[i] = Math.min(1, loose[i] + crust[i]); crust[i] = 0; }
          else { soak[i] = Math.min(1, soak[i] + 2 * k); continue; }
        }
        // soaking: deep dirt drinks more water before the pile is wet through
        if (soak[i] < 1) soak[i] = Math.min(1, soak[i] + T.soak * k * (1.15 - 0.6 * soak[i]) / (0.75 + 0.25 * hard * (0.7 + 0.3 * deep[i])));
        // water arrives; foam collapses into it
        const f = foam[i];
        let add = Math.min(WATER_MAX - Math.min(WATER_MAX, water[i]), T.water * k);
        if (f > 0) { const df = Math.min(f, (0.04 + f) * 34 * k); foam[i] = f - df; }
        if (add > 0) addWater(s, i, add, 0);
        // lifting: only as much as the water can still carry
        const room = 1 - waterDirt[i], vol = water[i];
        if (room > 0.02) {
          let up = 0;
          const u = surf[i];
          if (u > 0) { const du = Math.min(u, (0.05 + u) * T.surf * k); surf[i] = u - du; up += du * W_SURF; }
          const lo = loose[i];
          if (lo > 0) { const dl = Math.min(lo, (0.10 + lo) * T.flush * k * (0.25 + 0.75 * room) / hard, room * vol); loose[i] = lo - dl; up += dl; }
          if (up > 0) { addWater(s, i, 0, up); C.lifted += up; }
        }
        if (waterDirt[i] > 0.6 && loose[i] > 0.25) C.sat++;
      }
    }
    mark(s, y0, y1);
  }

  // ------------------------------------------------------------------ brush: foam + scrubbing moves embedded dirt into the foam
  function brush(s, pts, dt) {
    const R = s.tools.brushR, pow = s.tools.brushPow, rub = s.rub;
    const C = { area: 0, dry: 0, full: 0, crust: 0, oil: 0, loosened: 0 };
    let moved = 0;
    rub.b = Math.max(0, rub.b - dt * 2.2);
    if (pts.length === 1) brushStamp(s, pts[0][0], pts[0][1], R, 4 * dt, 0, C);
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], d = Math.hypot(bx - ax, by - ay);
      if (d < 1e-4) continue;
      const ux = (bx - ax) / d, uy = (by - ay) / d;
      if (rub.x * ux + rub.y * uy < -0.25 && d > 0.3) rub.b = 1;      // reversed direction = scrubbing
      rub.x = lerp(rub.x, ux, 0.5); rub.y = lerp(rub.y, uy, 0.5);
      const l = Math.hypot(rub.x, rub.y) || 1; rub.x /= l; rub.y /= l;
      moved += d;
      const m = Math.max(1, Math.ceil(d / (R * 0.35)));
      for (let q = 1; q <= m; q++) brushStamp(s, lerp(ax, bx, q / m), lerp(ay, by, q / m), R, d / m * pow, rub.b, C);
    }
    if (C.area && moved > 0.2) {
      event(s, 'dryBrush', C.dry > C.area * 0.55);
      event(s, 'fullFoam', C.full > C.area * 0.45);
      event(s, 'crust', C.crust > C.area * 0.12);
      event(s, 'oilWait', C.oil > C.area * 0.15);
    }
    return { loosened: C.loosened, moved, rub: rub.b };
  }
  function brushStamp(s, gx, gy, R, e, b, C) {
    const { gw, gh, surf, deep, stain, kind, soft, crust, loose, foam, soak, nz } = s;
    const help = s.p.dryHelp > 0, hard = s.p.hard, R2 = R * R, RF = R * FOAM_SPREAD, qF = FOAM_SPREAD * FOAM_SPREAD;
    const x0 = Math.max(0, Math.floor(gx - RF)), x1 = Math.min(gw - 1, Math.ceil(gx + RF));
    const y0 = Math.max(0, Math.floor(gy - RF)), y1 = Math.min(gh - 1, Math.ceil(gy + RF));
    const kd = e * T.deep * (0.75 + 0.5 * b) / hard, ks = e * T.stain * (0.3 + 0.9 * b) / hard;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - gy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - gx, q = (dx * dx + dy * dy) / R2;
        if (q > qF) continue;
        const i = y * gw + x;
        if (q > 1) {                                              // suds squeezed out around the brush head: looks only, no cleaning
          if (crust[i] <= 0.12) foam[i] = Math.min(1, foam[i] + e * T.foam * 0.7 * (qF - q) / (qF - 1) * (0.6 + 0.8 * nz[i]));
          continue;
        }
        const w = q < 0.6 ? 1 : 1 - (q - 0.6) / 0.4 * 0.8;
        C.area++;
        if (crust[i] > 0.12) {                                    // bristles skate over dry mud, but grind it once it is wet
          if (soak[i] < 0.25) { C.crust++; continue; }
          const c = Math.min(crust[i], e * 0.022 * w * (0.4 + 0.8 * b)); crust[i] -= c; loose[i] = Math.min(1, loose[i] + c * 0.7);
          if (crust[i] > 0.12) continue;
          crust[i] = 0;
        }
        const wet = help || soak[i] >= LATHER ? 1 : Math.pow(soak[i] / LATHER, 3) * 0.12;
        if (wet < 1 && s.surf[i] + s.deep[i] + s.stain[i] > 0.12) C.dry++;
        foam[i] = Math.min(1, foam[i] + e * T.foam * w * (0.6 + 0.4 * wet) * (0.6 + 0.8 * nz[i]));
        const lather = wet * Math.min(1, 0.15 + foam[i] * 1.7);
        const lo = loose[i], room = lo < 0.6 ? 1 : lo < 1 ? (1 - lo) / 0.4 : 0;  // dirty foam cleans worse, full foam not at all
        if (surf[i] > 0) { const du = Math.min(surf[i], e * 0.01 * w); surf[i] -= du; loose[i] = Math.min(1, loose[i] + du * W_SURF); }
        if (lo > 0.88 && deep[i] + stain[i] > 0.1) C.full++;
        if (room <= 0 || lather <= 0) continue;
        let left = 1 - lo, up = 0;
        if (stain[i] > 0) {
          let r = ks * w * lather * room;
          if (kind[i] === 2 && soft[i] < 0.6) { r *= 0.06; C.oil++; }
          const c = Math.min(stain[i], r, left); stain[i] -= c; up += c; left -= c;
        }
        if (deep[i] > 0 && left > 0) { const c = Math.min(deep[i], kd * w * lather * room, left); deep[i] -= c; up += c; }
        loose[i] = Math.min(1, loose[i] + up); C.loosened += up;
      }
    }
    mark(s, y0, y1);
  }

  // Fine brush, used while zoomed in: rubbing back and forth right on a speck lifts it out (about a second).
  function pick(s, pts, R) {
    let on = null;
    for (const h of s.hid) {
      if (h.found) continue;
      const reach = h.r + R * 0.6;
      for (let k = 1; k < pts.length; k++) {
        const [ax, ay] = pts[k - 1], [bx, by] = pts[k], d = Math.hypot(bx - ax, by - ay);
        if (Math.hypot((ax + bx) / 2 - h.x, (ay + by) / 2 - h.y) < reach) { h.p = Math.min(1, h.p + d / 34); on = h; }
      }
      if (h.p >= 1) { h.found = true; s.hidNew.push({ x: h.x, y: h.y, r: h.r }); }
    }
    return on;
  }
  // Rubbing a speck without zooming in does nothing; after a while takeHint says why.
  function pickTooBig(s, x, y, dt) {
    if (s.wash < PASS) return;
    for (const h of s.hid) {
      if (h.found) continue;
      h.dwell = Math.hypot(x - h.x, y - h.y) < h.r + 5 ? h.dwell + dt : Math.max(0, h.dwell - dt * 0.5);
      if (h.dwell > 0.8) { h.dwell = 0; s.ev.tooSmall = 99; }
    }
  }
  function takeHidden(s) { const r = s.hidNew; s.hidNew = []; return r; }
  function hiddenLeft(s) { let n = 0; for (const h of s.hid) if (!h.found) n++; return n; }
  // a circle that contains one unfound speck, never centred on it
  function hintHidden(s) {
    const h = s.hid.find(q => !q.found);
    if (!h) return null;
    const a0 = (h.seed % 628) / 100, u = s.gw / 175, r = 26 * u;
    let best = null, bd = -1;
    for (let k = 0; k < 8 && bd < 11 * u; k++) {     // near an edge, turn until the ring fits without sliding onto the speck
      const a = a0 + k * 0.785, x = clamp(h.x + Math.cos(a) * 14 * u, r * 0.5, s.gw - r * 0.5), y = clamp(h.y + Math.sin(a) * 14 * u, r * 0.5, s.gh - r * 0.5), d = Math.hypot(x - h.x, y - h.y);
      if (d > bd) { bd = d; best = { x, y, r }; }
    }
    return best;
  }

  // ------------------------------------------------------------------ squeegee: takes water (and what the water carries) away
  function bladeInit(s) {
    const b = s.blade;
    b.half = s.tools.bladeHalf; b.K = Math.ceil(b.half * 4) + 1;
    b.wl = new Float32Array(b.K); b.dl = new Float32Array(b.K); b.tmp = new Float32Array(b.K);
  }
  function slotPos(s, k, cx, cy) {
    const b = s.blade, off = -b.half + k * 0.5;
    return [cx - b.ny * off, cy + b.nx * off];
  }
  function bladeBegin(s, x, y) {
    const b = s.blade;
    if (!b.K || Math.abs(b.half - s.tools.bladeHalf) > 0.01) bladeInit(s);
    b.wl.fill(0); b.dl.fill(0); b.x = x; b.y = y; b.active = true; b.strokeId++;
    s.stroke.water = 0; s.stroke.dirt = 0;
  }
  function scrapeCell(s, i, k, C) {
    const b = s.blade, w = s.water[i];
    if (s.stamp[i] === b.strokeId) {             // already scraped in this stroke: only fresh spill
      if (w > 0) { b.wl[k] += w; b.dl[k] += w * s.waterDirt[i]; s.water[i] = 0; s.waterDirt[i] = 0; }
      return 0;
    }
    s.stamp[i] = b.strokeId; C.area++;
    const help = s.p.rinseHelp, wet = w > 0.05 || s.soak[i] > 0.3, f = s.foam[i], lo = s.loose[i], v0 = visible(s, i);
    let vol = w * 0.97 + f * 0.25, dirt = w * s.waterDirt[i] * 0.97;
    s.water[i] = w * 0.03;
    if (lo > 0) { const c = lo * lerp(wet ? 0.12 : 0.03, 0.96, help); s.loose[i] = lo - c; dirt += c; if (s.loose[i] < 0.004) s.loose[i] = 0; }
    if (s.surf[i] > 0) { const c = s.surf[i] * lerp(wet ? 0.22 : 0.06, wet || f > 0.2 ? 0.9 : 0.3, help); s.surf[i] -= c; dirt += c * W_SURF; }
    s.foam[i] = f * 0.02;                       // the blade wipes the foam away and shows what is underneath
    if (wet) { vol += Math.max(0, s.soak[i] - 0.42) * 0.3; s.soak[i] = Math.min(s.soak[i], 0.42); s.sheen[i] = 1; }
    if (s.loose[i] > 0.35) C.loose++; else if (s.deep[i] + s.stain[i] > 0.3) C.deep++;
    b.wl[k] += vol; b.dl[k] += dirt;
    return Math.max(0, v0 - visible(s, i));
  }
  function bowThick(w) { return Math.min(11, 1.3 * Math.sqrt(Math.max(0, w))); }
  function scrapeLine(s, cx, cy, C) {
    const { gw, gh, blade: b } = s, K = b.K, wl = b.wl, dl = b.dl, t = b.tmp;
    let rem = 0, ymin = 1e9, ymax = -1e9;
    for (let k = 0; k < K; k++) {
      const [px, py] = slotPos(s, k, cx, cy);
      if (px < 0 || py < 0 || px >= gw || py >= gh) {
        if (wl[k] > 0.4 && s.edge.length < 60 && Math.random() < 0.25) s.edge.push([px, py]);
        s.out.water += wl[k]; s.out.dirt += dl[k]; s.stroke.water += wl[k]; s.stroke.dirt += dl[k];
        wl[k] = 0; dl[k] = 0;                    // pushed off the carpet: gone for good
        continue;
      }
      const iy = py | 0;
      rem += scrapeCell(s, iy * gw + (px | 0), k, C);
      if (iy < ymin) ymin = iy; if (iy > ymax) ymax = iy;
    }
    for (const arr of [wl, dl]) {                // the load spreads along the blade
      for (let k = 0; k < K; k++) t[k] = arr[k] * 0.8 + (arr[k > 0 ? k - 1 : k] + arr[k < K - 1 ? k + 1 : k]) * 0.1;
      arr.set(t);
    }
    for (const k of [0, K - 1]) if (wl[k] > 0.05) {   // thin streams leak at the blade ends
      const [px, py] = slotPos(s, k, cx, cy), bx = px - b.nx * 1.2, by = py - b.ny * 1.2;
      if (bx >= 0 && by >= 0 && bx < gw && by < gh) {
        const lw = wl[k] * 0.012, ld = dl[k] * 0.012;
        wl[k] -= lw; dl[k] -= ld; addWater(s, (by | 0) * gw + (bx | 0), lw, ld); mark(s, by, by);
      }
    }
    for (let k = 0; k < K; k++) if (wl[k] > 70) {     // overload spills ahead and is picked up again
      const ex = wl[k] - 70, ed = dl[k] * ex / wl[k], [px, py] = slotPos(s, k, cx, cy), th = bowThick(70) + 1.5;
      const ax = px + b.nx * th, ay = py + b.ny * th;
      if (ax >= 0 && ay >= 0 && ax < gw && ay < gh) { wl[k] -= ex; dl[k] -= ed; addWater(s, (ay | 0) * gw + (ax | 0), ex, ed); mark(s, ay, ay); }
    }
    if (ymax >= ymin) mark(s, ymin, ymax);
    return rem;
  }
  function bladeMove(s, gx, gy) {
    const b = s.blade, dx = gx - b.x, dy = gy - b.y, dist = Math.hypot(dx, dy);
    if (!b.active || dist < 1e-3) return 0;
    const ux = dx / dist, uy = dy / dist;
    if (b.nx * ux + b.ny * uy < -0.35 && dist > 0.6) { dump(s); b.nx = -b.nx; b.ny = -b.ny; }   // reversing drops the wave
    const steps = Math.max(1, Math.ceil(dist / 0.5)), sx = b.x, sy = b.y, a = 1 - Math.exp(-0.5 / 7), C = { area: 0, loose: 0, deep: 0 };
    let rem = 0;
    for (let q = 1; q <= steps; q++) {
      const nx = lerp(b.nx, ux, a), ny = lerp(b.ny, uy, a), l = Math.hypot(nx, ny) || 1;
      b.nx = nx / l; b.ny = ny / l;
      rem += scrapeLine(s, sx + dx * q / steps, sy + dy * q / steps, C);
    }
    b.x = gx; b.y = gy;
    if (C.area) { event(s, 'unflushed', C.loose > C.area * 0.4); event(s, 'deepUnder', C.deep > C.area * 0.6); }
    return rem;
  }
  function dump(s) {
    const { gw, gh, blade: b } = s;
    let total = 0;
    for (let k = 0; k < b.K; k++) {
      const w = b.wl[k], d = b.dl[k];
      if (w < 0.01 && d < 0.01) continue;
      const [px, py] = slotPos(s, k, b.x, b.y), th = bowThick(w);
      const qx = px + b.nx * (0.8 + th * 0.7), qy = py + b.ny * (0.8 + th * 0.7), r = 1 + Math.sqrt(w) * 0.5, r2 = r * r;
      const y0 = Math.floor(qy - r), y1 = Math.ceil(qy + r), cells = [];
      let ws = 0, off = 0;
      for (let y = y0; y <= y1; y++) for (let x = Math.floor(qx - r); x <= Math.ceil(qx + r); x++) {
        const ax = x + 0.5 - qx, ay = y + 0.5 - qy, wt = 1 - (ax * ax + ay * ay) / r2;
        if (wt <= 0) continue;
        ws += wt;
        if (x >= 0 && y >= 0 && x < gw && y < gh) cells.push(y * gw + x, wt); else off += wt;
      }
      if (ws <= 0) continue;
      for (let c = 0; c < cells.length; c += 2) addWater(s, cells[c], w * cells[c + 1] / ws, d * cells[c + 1] / ws);
      if (off > 0) { const f = off / ws; s.out.water += w * f; s.out.dirt += d * f; s.stroke.water += w * f; s.stroke.dirt += d * f; }
      total += w * (1 - off / ws);
      mark(s, y0, y1);
    }
    b.wl.fill(0); b.dl.fill(0);
    return total;
  }
  function bladeEnd(s) { if (!s.blade.active) return 0; const w = dump(s); s.blade.active = false; return w; }

  // ------------------------------------------------------------------ time: drying, settling, softening
  function tick(s, dt) {
    const { gw, gh, sheen, flash, soak, foam, water, waterDirt, loose, soft, kind, stain, rowLive, nz2 } = s;
    const dS = dt / 1.5, dF = dt * 2.2;
    for (let y = 0; y < gh; y++) {
      if (!rowLive[y]) continue;
      let any = false;
      for (let i = y * gw, e = i + gw; i < e; i++) {
        if (sheen[i] > 0) { sheen[i] = Math.max(0, sheen[i] - dS); any = true; }
        if (flash[i] > 0) { flash[i] = Math.max(0, flash[i] - dF); any = true; }
      }
      if (any) { s.rowDirty[y] = 1; if (y < s.dMin) s.dMin = y; if (y > s.dMax) s.dMax = y; } else rowLive[y] = 0;
    }
    s.phase = (s.phase + 1) % SLICE;
    const D = dt * SLICE;
    for (let y = s.phase; y < gh; y += SLICE) {
      let any = false;
      for (let i = y * gw, e = i + gw; i < e; i++) {
        if (soak[i] > 0) { if (water[i] < 0.05) soak[i] = Math.max(0, soak[i] - 0.010 * D); any = true; }
        if (foam[i] > 0) {
          if (kind[i] === 2 && foam[i] > 0.2 && stain[i] > 0) soft[i] = Math.min(1, soft[i] + 0.4 * D);   // oil soaks under foam
          foam[i] = Math.max(0, foam[i] - 0.014 * D * (0.6 + 0.8 * nz2[i])); any = true;
        }
        if (water[i] > 0) {                      // puddles left standing dry slowly; their dirt sinks back into the pile
          const w = water[i], dw = Math.min(w, 0.012 * D + (w < 0.05 ? 0.02 * D : 0)), d = dw * waterDirt[i];
          water[i] = w - dw; loose[i] = Math.min(1, loose[i] + d); any = true;
          if (water[i] <= 0) waterDirt[i] = 0;
        }
      }
      if (any) { s.rowDirty[y] = 1; if (y < s.dMin) s.dMin = y; if (y > s.dMax) s.dMax = y; }
    }
  }

  // ------------------------------------------------------------------ judging
  function mass(s, i) {
    return W_SURF * s.surf[i] + s.deep[i] + s.stain[i] + s.crust[i] + W_LOOSE * s.loose[i] + W_WATER * s.water[i] * s.waterDirt[i];
  }
  function measure(s) {
    const { gw, mask, foam, water } = s;
    let tot = 0, fs = 0, ws = 0;
    for (const q of s.sec) {
      let m = 0;
      for (let y = q.y0; y < q.y1; y++) for (let i = y * gw + q.x0, e = y * gw + q.x1; i < e; i++) {
        if (mask[i] > 0) m += mass(s, i) * mask[i];
        fs += foam[i]; ws += water[i];
      }
      q.m = m; tot += m;
      if (q.m0 > 0) {
        q.clean = clamp(1 - m / q.m0, 0, 1);
        if (!q.done && q.clean >= 0.975) { q.done = true; s.secNew.push({ x0: q.x0, y0: q.y0, x1: q.x1, y1: q.y1 }); }
      }
    }
    s.total = tot; s.foamSum = fs; s.waterSum = ws;
    s.wash = clamp(1 - tot / s.total0, 0, 1);
    s.clean = s.wash;
    if (s.hid.length) {
      // with specks to find, the last washing strokes count for more (97 % washed = spotless) and the stars wait for the specks
      const w = s.wash <= PASS ? s.wash : Math.min(1, PASS + (s.wash - PASS) * 0.1 / 0.07);
      const f = 1 - hiddenLeft(s) / s.hid.length;
      s.clean = Math.min(w, f >= 1 ? 1 : f >= 0.5 ? 0.955 + 0.06 * (f - 0.5) : 0.94 + 0.018 * f);   // half of them for two stars, all for three
    }
    s.stars = s.clean >= STAR3 ? 3 : s.clean >= STAR2 ? 2 : s.clean >= PASS ? 1 : 0;
    return s.clean;
  }
  function takeSections(s) { const r = s.secNew; s.secNew = []; return r; }
  function takeEdge(s) { const r = s.edge; s.edge = []; return r; }
  function takeHint(s) {
    let best = null, n = 9;
    for (const k in s.ev) if (s.ev[k] > n) { best = k; n = s.ev[k]; }
    if (best) s.ev = {}; else for (const k in s.ev) s.ev[k] *= 0.85;   // brief slips fade out, lasting ones add up
    return best;
  }
  function hotspots(s, max) {
    const { gw, gh, mask } = s, B = 8, list = [];
    for (let ty = 0; ty < gh; ty += B) for (let tx = 0; tx < gw; tx += B) {
      let m = 0, cx = 0, cy = 0, c = 0, crust = 0, water = 0, loose = 0, surf = 0, stuck = 0, soak = 0;
      for (let y = ty; y < Math.min(gh, ty + B); y++) for (let x = tx; x < Math.min(gw, tx + B); x++) {
        const i = y * gw + x, v = mass(s, i) * mask[i]; c++;
        m += v; cx += v * (x + 0.5); cy += v * (y + 0.5);
        crust += s.crust[i]; water += s.water[i] * s.waterDirt[i]; loose += s.loose[i]; surf += s.surf[i] * W_SURF; stuck += s.deep[i] + s.stain[i]; soak += s.soak[i];
      }
      if (m / c < 0.02) continue;
      const need = crust > 0.04 * m && crust > 1 ? 'spray' : stuck > loose + water ? (soak / c < LATHER ? 'spray' : 'brush') : water > loose + surf ? 'squeegee' : 'spray';
      list.push({ x: cx / m, y: cy / m, r: B * 0.9, need, amount: m / c });
    }
    list.sort((a, b) => b.amount - a.amount);
    const out = [];
    for (const h of list) {
      if (out.length >= (max || 5)) break;
      if (!out.some(q => Math.hypot(q.x - h.x, q.y - h.y) < B * 2)) out.push(h);
    }
    return out;
  }

  root.CarpetSim = {
    PASS, STAR2, STAR3, params, toolSizes, create, setTools, spray, brush, bladeBegin, bladeMove, bladeEnd, slotPos,
    tick, measure, visible, takeSections, takeEdge, takeHint, hotspots,
    pick, pickTooBig, takeHidden, hiddenLeft, hintHidden
  };
})(typeof window !== 'undefined' ? window : globalThis);
