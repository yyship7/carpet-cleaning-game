# 洗地毯 — 模块约定（第二版：付出才有收获）

手机竖屏 HTML5 canvas 小游戏。纯 ES2020 classic script，无库、无网络资源、无图片音频文件，画面声音全部程序生成且原创。
`build.sh` 按顺序把 `src/patterns.js`、`src/audio.js`、`src/sim.js`、`src/close.js`、`src/game.js` 内联进 `src/index.html` → `dist/index.html`。
每个文件只挂一个全局：`CarpetPatterns`、`CarpetAudio`、`CarpetSim`、`CarpetGame`。

## 玩法（像真的洗地毯）
脏有深度，一层一层洗：
1. **喷枪冲透**：冲走表面浮灰，把地毯冲湿冲透（soak）；冲碎干泥块；把刷松的脏从毛里冲到水里。
2. **刷子搓泡**：刷到哪里都有厚泡沫，但只有冲透的地方泡沫才洗得进去；来回搓，把深层脏和污渍搓进泡沫（loose）。泡沫吸满脏（loose 到上限）就搓不动了，要冲掉再搓。
3. **刮板刮走**：只带走水和水里的脏。没被水冲开的脏还在毛里，刮不掉。水脏到饱和后喷枪也冲不出更多，要先刮走。
于是形成「冲 → 搓 → 冲 → 刮」一轮，深的地方要好几轮，水从黑到清。
- 普通污渍：要来回搓。**油渍**（第 6 张起）：先打上泡沫，泡一会儿变软再搓。**干泥块**（第 8 张起）：干着刷不动，先用喷枪冲湿，再冲碎或搓开。
- **难度曲线**：目的是让玩家沉浸。第 1–3 张洗一轮就能收工；第 3 张起要先冲透，第 4 张起刷完要再冲一遍；从第 7 张起每 4 张有一张放松关（7、11、15…）。一次只加一个新东西，用一行提示说明，不弹窗；第 1 张边洗边引导。
- 工具大小只在 `CarpetSim.toolSizes(up)` 里定义。
- 没有自动过关，也不替玩家清掉剩下的脏。干净度 ≥90% 才能收工（★），≥95% ★★，≥99% ★★★。「找脏处」会圈出剩下的脏和该用的工具。
- **藏渍**（第 5 张起，1 到 6 处）：藏在绒毛和花纹里的小污渍，洗不掉，要放大后用刷子（自动变成小刷头）来回搓。只影响星星，不影响 90% 收工：一处没找到最多 94%（★），找到一半才能过 95%（★★），全找到才能到 99%（★★★）。不放大时不显眼，放大后一定看得清；越往后颜色越接近花纹、越小、越藏在花纹密的地方。
- **放大**：双指放大和移动，单指永远是洗；电脑用滚轮放大、右键或空格拖动；也有放大按钮。最大 4 倍。
- 「找脏处」：不到 90% 时不限次数，圈出最脏的几处；到 90% 后每张限用 3 次（第 12 张起 2 次），圈一个大概范围，藏渍在圈里但不在正中间。
- TOUCH RULE：工具的作用点必须正好在手指触点上。
- 画面干净明亮，不要泥肉感、贴纸/旧木头/皱纸质感；脏的颜色是灰褐，不发红。

## window.CarpetSim（src/sim.js，纯计算，无 DOM，可在 node 里直接跑）
坐标单位是格子（cell），x 向右 0..gw，y 向下 0..gh。所有数组长度 gw*gh，按行存。
```js
CarpetSim.PASS=0.90, STAR2=0.95, STAR3=0.99
CarpetSim.params(level) -> {depth, hard, stain, oil, crust, dryHelp, rinseHelp, rest}      // 难度参数，只读
CarpetSim.create({gw, gh, level, seed, dirt, mask}) -> s
   // dirt = CarpetPatterns.dirt(gw,gh,seed,level)；mask = Float32Array 0..1 地毯覆盖率(流苏缝=0)，可省略
s.surf   0..1   表面浮灰            s.deep   0..~3  深层脏（越大越深，越黑越看不见花纹）
s.stain  0..~2.5 污渍               s.kind   Uint8  污渍种类：0 无 1 普通 2 油渍     s.soft 0..1 油渍被泡软的程度
s.crust  0..1   干泥块              s.loose  0..1   搓松、藏在泡沫/毛里的脏（上限 1）
s.foam   0..1   泡沫                s.soak   0..1   湿透程度（≥0.5 泡沫才洗得进去）
s.water  0..~1.2 表面积水           s.waterDirt 0..1 水的脏度（0 清，1 黑）
s.sheen, s.flash 0..1  刮过/冲过的短暂高光（sim 负责衰减）
s.surf0, s.deep0, s.stain0, s.crust0  初始值（只读）
s.rowDirty(Uint8Array gh), s.dMin, s.dMax   需要重画的行；画完由 game 清零（dMin=gh,dMax=-1）
s.nz, s.nz2 (Float32Array 0..1 噪声), s.mask
s.tint, s.stainCol, s.oilCol, s.crustCol, s.looseCol, s.waterCol   [r,g,b] 0..255 参考色
CarpetSim.setTools(s, {sprayR, sprayPow, brushR, brushPow, bladeHalf})   // 半径单位=格子；升级或改尺寸后要重调
CarpetSim.spray(s, pts, dt) -> {lifted}                   // pts=[[x,y],...]，本帧路径，含起点
CarpetSim.brush(s, pts, dt) -> {loosened, moved, rub}     // rub 0..1 = 来回搓的力度
CarpetSim.bladeBegin(s,x,y); CarpetSim.bladeMove(s,x,y) -> removed; CarpetSim.bladeEnd(s) -> 倒回地毯的水量
s.blade = {x,y,nx,ny,half,K,wl,dl,active}   // wl/dl: 刮板前每 0.5 格的水量/脏量；(nx,ny)=前进方向
CarpetSim.slotPos(s,k,cx,cy) -> [x,y]        // 第 k 个刮板槽位的位置
CarpetSim.tick(s, dt)                        // 每帧调一次：变干、泡沫消退、油渍泡软、脏水回渗
CarpetSim.measure(s) -> s.clean (0..1)       // 每 ~6 帧调一次；同时更新 s.foamSum, s.waterSum, s.stars(0..3), s.sec
CarpetSim.visible(s,i) -> 0..1               // 这一格现在看起来有多脏
CarpetSim.takeSections(s) -> [{x0,y0,x1,y1}] // 自上次调用后新洗净的分区（4x6 块，各只报一次）→ 小奖励
CarpetSim.takeEdge(s) -> [[x,y],...]         // 从地毯边缘流走的水滴位置（画水滴用）
CarpetSim.takeHint(s) -> null | 'dryBrush'|'fullFoam'|'unflushed'|'deepUnder'|'dirtyWater'|'crust'|'oilWait'
                                             // 玩家正在做无用功时的原因，调用即清空
CarpetSim.hotspots(s, max) -> [{x,y,r,need,amount}]  // 剩余最脏的几处，need='spray'|'brush'|'squeegee'
CarpetSim.create 还可收 detail: Float32Array 0..1（每格花纹有多密），用来决定藏渍放哪
s.wash (0..1) 只算洗的干净度；s.clean 是算上藏渍后的干净度（星星和进度条用它；没有藏渍时两者相等）
s.hid = [{x,y,r,rot,seed,p,found}]           // 藏渍，坐标和半径单位=格子；p 0..1 搓掉的进度
CarpetSim.pick(s, pts, R) -> 正在搓的藏渍或 null      // 放大时刷子每帧调；R=小刷头半径（格子）
CarpetSim.pickTooBig(s, x, y, dt)            // 没放大时刷子每帧调；一直搓同一处藏渍会触发 takeHint 的 'tooSmall'
CarpetSim.takeHidden(s) -> [{x,y,r}]         // 刚找到的藏渍，各报一次
CarpetSim.hiddenLeft(s); CarpetSim.hintHidden(s) -> {x,y,r} 或 null   // 含一处藏渍的大圈
s.out = {water, dirt}                        // 累计刮出地毯外的水量/脏量
s.stroke = {water, dirt}                     // 当前/最近一次刮水刮走的水量/脏量；dirt/water≈水的黑度
```

## window.CarpetAudio（src/audio.js）
第一版接口全部保留（unlock setMuted muted spray scrub squeegee stopAll pop coin splash reveal win tap），新增可选参数和单发音：
```js
spray(intensity, load=0)          // load 0..1：正从毛里冲出多少脏 → 水声更闷更浑厚；冲干净后变清脆
scrub(intensity, lather=1)        // lather 0..1：泡沫多少。0 = 干刷的沙沙声，1 = 湿滑绵密的泡沫声
squeegee(speed, wetness, dirt=0)  // dirt 0..1：水有多脏 → 厚重咕噜；越干净越清亮的“唰——”
crack()                           // 干泥块碎裂，干脆的小“咔”
section(n)                        // 第 n 块分区洗净的“叮”，音高随 n 0..23 逐级上升（五声音阶）
drain(amount 0..1)                // 脏水冲进地漏的一小段哗哗声
```
连续音每帧都会调用，必须平滑、便宜、不爆音；缺 AudioContext 时安全。

## window.CarpetClose（src/close.js，放大后的细节，在 game.js 之前加载）
```js
CarpetClose.detail(art, gw, gh) -> Float32Array      // 从地毯画面算每格花纹有多密，0..1
CarpetClose.prepare(art, hid, gw, gh, sneak) -> spots // 取每处藏渍周围的颜色，算好颜色和形状，画的时候不再读像素
CarpetClose.drawSpots(c, spots, L, zoom)             // 画没找到的藏渍（在脏和水的下面）；L={cx,cy,sx,sy} 是放大后的值
CarpetClose.drawPile(c, L, zoom, clip)               // 放大后叠一层清楚的绒毛纹理；zoom<=1.2 时什么都不画
```

## window.CarpetGame（src/game.js）
`CarpetGame.start(rootElement)`。存档键仍是 `carpetwash.v1`，旧存档（level coins up best items tut muted cleaned）必须能继续用，新字段缺了要有默认值。
测试用：`CarpetGame.debug = { state, level, tool, save, layout, cleanPercent(), setTool(name), step(n,dt), stroke(points,tool), render(), closeOverlays(), finish(), ui }`，`debug.state` 是 sim 的 s（game 自己的字段也挂在上面）。
