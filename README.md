# 洗地毯

手机竖屏解压小游戏。像真的洗地毯：喷枪冲透 → 刷子搓泡 → 再冲开 → 刮板刮走脏水，前几张一轮就干净，后面脏得深的地方要多洗几轮，水从黑到清，花纹一层层露出来。

- 没有自动过关：干净度到 90% 才能收工，95% 两颗星，99% 三颗星。
- 越往后脏得越深；第 6 张起有油渍（先让泡沫泡软），第 8 张起有干泥块（先冲湿，再冲碎或搓开）。
- 第 5 张起有藏渍：洗到 90% 就能收工，想拿三星要双指放大（电脑用滚轮），在绒毛和花纹里找出小污渍，用刷子搓掉；「找脏处」到 90% 后每张限用几次。

## 文件

- 源码：src/patterns.js（9 种原创地毯花纹 + 污渍）、src/audio.js（WebAudio 合成音效）、src/sim.js（去污规则和难度，纯计算）、src/close.js（藏渍和放大后的绒毛）、src/game.js（画面、界面、存档）
- 英文版：src/en.js（game.js 里的文字都写成 `T('中文')`，这里给出对应英文；改文字后跑 `node test/english.js` 查漏译）
- 构建：`./build.sh` → dist/index.html（中文）和 dist/en/index.html（英文），都是单文件；两个版本共用同一份存档
- 平衡检查：`node test/balance.js`（不用装依赖；模拟玩家用六种打法洗第 1 到 30 张，偷懒能过关就报错）
- 界面测试：先装 `npm install --no-save @napi-rs/canvas`，再跑 `node test/run_game.js`（截图在 test/out/；可用 `--only=shots|wash|rules|save|zoom|hidden` 分段跑）
- 模块约定：CONTRACT.md；调研：research.md
- 小红书小工具：`./build-xhs.sh` → carpet-xhs.zip（同一套 src，只换 src/host-xhs.js 接平台的存档、震动和按钮避让）；网页版用 src/host-web.js。测试：`npm install --no-save acorn` 后跑 `node test/xhs.js`（用 `CHROME=` 指定浏览器，已在 Chromium 61 上通过）。界面样式要兼容 Chrome 61：不用 inset、flex 的 gap、min()
