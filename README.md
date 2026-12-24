# 洗地毯

手机竖屏解压小游戏。喷枪冲水 → 刷子给顽固污渍打泡沫 → 刮板把脏水推走，露出鲜亮花纹。

- 源码：src/patterns.js（9 种原创地毯花纹 + 污渍）、src/audio.js（WebAudio 合成音效）、src/game.js（玩法、界面、存档）
- 构建：`./build.sh` → dist/index.html（单文件）
- 测试：先装依赖 `npm install --no-save jsdom @napi-rs/canvas`，再跑 `node test/run_game.js`（模拟触摸，截图在 test/out/）
- 调研：research.md；模块约定：CONTRACT.md
