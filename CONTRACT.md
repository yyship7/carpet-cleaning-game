# 洗地毯 (Carpet Wash) — module contract

Mobile-first HTML5 canvas game. Plain ES2020, no libraries, no network assets, no images/audio files:
everything (graphics, carpet patterns, sounds) is generated procedurally and is original.
Final build = ONE self-contained `dist/index.html` produced by `build.sh` that inlines, in this order:
`src/patterns.js`, `src/audio.js`, `src/game.js` into `src/index.html` (placeholder `/*__SCRIPTS__*/`).
Each file is a classic script (no import/export) that attaches ONE global:
`window.CarpetPatterns`, `window.CarpetAudio`, `window.CarpetGame`.

## Game design summary (what the modules serve)
A very dirty carpet lies flat, filling the screen (portrait). The player cleans it with 3 tools:
1. **喷枪 Spray (pressure washer)** — hold & drag: removes loose grime partly, soaks the carpet with
   dirty water, leaves visible bright streaks where the jet passes. Water mist particles.
2. **刷子 Brush (foam scrub)** — hold & drag (scrub back & forth): lays white foam, loosens stubborn
   stains (stains cannot be removed by spray alone).
3. **刮板 Squeegee** — drag: pushes dirty water + loosened dirt ahead of the blade, and behind the blade
   the carpet shows its true vivid colours in a crisp stripe. The most satisfying moment.
Clean % meter; at ≥ 97 % the level finishes with a before/after comparison, stars, coins.
Hidden things under dirt (coins, lost little trinkets) are found while cleaning. Coins buy tool upgrades.
Each level = new carpet (new pattern + seed), gradually dirtier / more stains.
TOUCH RULE: the tool's working point is EXACTLY the touch point. Tool graphics are drawn so their working
part (nozzle jet target / brush head centre / squeegee blade line) sits on the touch point.
Look: clean, bright, appealing — not muddy/meaty, no fake "sticker / old wood / crumpled paper" textures.

## window.CarpetPatterns  (src/patterns.js)
```js
CarpetPatterns.list            // array of {id, name /*Chinese*/}, at least 8 distinct original designs
CarpetPatterns.render(id, w, h, seed) -> HTMLCanvasElement   // clean carpet, w×h px, deterministic
  // rich saturated colours, fibre/pile texture (subtle per-pixel noise + fine directional fibres),
  // fringe/tassels at the two short ends optional (drawn inside w×h), looks like a real woven rug from above.
CarpetPatterns.dirt(w, h, seed, level) -> { grime: Float32Array, stain: Float32Array, tint: [r,g,b] }
  // per-pixel 0..1 amounts, length w*h, row-major. grime: overall layered dirt, uneven
  // (heavier near edges/centre path, footprint tracks, blotches, gradient). stain: few stubborn spots
  // (coffee rings, mud splats, juice); count grows with level (level 1 = 3..4 stains, level 10 = ~12).
  // tint = dominant dirt colour (greyish brown, NOT red/meaty), e.g. [96,84,66].
CarpetPatterns.pickForLevel(level) -> id
```
w,h will be around 360×640 (game uses a reduced-resolution simulation grid; it may call with smaller
sizes like 180×320 for the dirt maps and full size for the carpet). Must run < 150 ms on mobile for 720×1280.

## window.CarpetAudio  (src/audio.js)
WebAudio, synthesised (noise buffers + filters + oscillators). Must be safe if AudioContext missing.
```js
CarpetAudio.unlock()                 // call on first pointerdown (resume context)
CarpetAudio.setMuted(bool); CarpetAudio.muted -> bool
CarpetAudio.spray(intensity 0..1)    // continuous loop: high-pressure water hiss + splatter; 0 = fade out
CarpetAudio.scrub(intensity 0..1)    // continuous: bristles + foam squish/bubbles; 0 = fade out
CarpetAudio.squeegee(speed 0..1, wetness 0..1) // continuous: wet rubber squelch/swish + water
                                     // gurgle; louder & brighter with speed, wetter with wetness
CarpetAudio.stopAll()
CarpetAudio.pop()                    // one-shot: foam bubble pop
CarpetAudio.coin()                   // one-shot: pleasant found-item chime
CarpetAudio.splash()                 // one-shot: water splash (bucket / end of squeegee stroke)
CarpetAudio.reveal(progress 0..1)    // one-shot soft rising tone; pitch rises with progress (milestones)
CarpetAudio.win()                    // one-shot: satisfying completion jingle (original melody)
CarpetAudio.tap()                    // one-shot: UI tap
```
Continuous sounds are called every frame with the current value; implementation must smooth
(setTargetAtTime) so calling 60×/s is cheap and click-free. Audio must sound wet & ASMR-ish, never harsh.

## window.CarpetGame  (src/game.js)
`CarpetGame.start(rootElement)` builds the whole UI inside `#app`, uses CarpetPatterns & CarpetAudio.
Exposes for tests: `CarpetGame.debug = { state, cleanPercent(), setTool(name), level }`.
Saves progress in localStorage key `carpetwash.v1` (level, coins, upgrades, best stars, collected items).
