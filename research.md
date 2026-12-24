# 洗地毯 · 调研笔记（2026-12）

> 说明：带 URL 的条目来自文章；标注「观察」的为对此类视频的通用描述（文章很少写到细节），供设计参考。

## 1) 为什么上瘾
- **前后反差 / 变形**：看着脏到看不出花纹的地毯一点点恢复原色，结尾「焕然一新」那一刻最爽。https://www.greenmatters.com/living/rug-cleaning-asmr · https://www.thelist.com/586852/the-internet-is-obsessed-with-this-oddly-satisfying-carpet-cleaning-video/
- **悬念 + 乐观**：「这块还能洗干净吗？」→「泥底下其实还有一块地毯」。好奇心推着人看到最后。https://www.npr.org/2025/02/04/nx-s1-5282151/youtube-videos · https://metafilter.com/201547/Hardest-Rug-Of-My-Life
- **完成欲（Zeigarnik 式）**：没完成的任务让人不舒服，看到「填满 / 完成」会得到满足。https://www.livescience.com/62091-oddlysatisfying-videos-satisfying.html
- **掌控感 + 时间压缩**：几小时的活压缩到一分钟，进度清晰可见；有序、可控的画面能缓解焦虑。https://www.discovermagazine.com/mind/why-deep-cleaning-videos-are-so-satisfying-to-watch
- **ASMR / 声音**：水流、刷毛、刮水声可让人放松、心率下降（Poerio 2018 研究）；但个体差异大，有人反感某些声音（misophonia）。同上 Discover；https://cleanfax.com/?p=68796
- **重复 + 可预测**：节奏重复、像冥想，被形容为「大脑按摩」；镜像神经元让「看别人做」也有手感。https://en.wikipedia.org/wiki/Oddly_satisfying_videos
- **一条一条的进度**：行业号常发「只刮一道干净条纹」的短片——单条对比就足够解压。https://cleanfax.com/?p=68796
- **游戏侧验证**：PowerWash Simulator 设计者：最大化脏/净对比；每个部件完成时「白闪 + Ding!」小奖励；把大任务切成有意义的小块；无计时、无惩罚。https://toucharcade.com/2023/03/02/powerwash-simulator-interview-lead-designer-final-fantasy-7-dlc-midgar-next-game-ios-port-switch-gyro-support-ps5-dualsense/ · https://kotaku.com/powerwash-sim-devs-on-making-cleaning-fun-advanced-cro-1847319502 · https://www.techradar.com/features/powerwash-simulator-is-the-kind-of-therapy-we-all-need-right-now
- **触觉反馈有效**：实验显示加任意强度的震动都显著提升游戏体验，强弱差别不大。https://uwaterloo.ca/haptic-experience-lab/projects/juicy-haptic-design-vibrotactile-embellishments-can-improve

## 2) 视频里的真实流程与视觉/声音细节
专业流程（10 步）：评估 → 拍打除尘 → 预处理 → 双面高压冲洗 → 刮水 → 旋转刷+香波 → 漂洗 → 离心甩干(约去 95% 水) → 晾干 → 复检。https://www.businessinsider.in/design/news/watch-how-the-dirtiest-rugs-are-cleaned-with-a-10-step-process/amp_articleshow/85258502.cms
短视频常见版本：防水垫上铺地毯 → 水枪冲 → 倒香波、用「像割草机」的电动地毯机打泡 → 长柄刮板刮走脏水 → 干后吸尘。https://www.greenmatters.com/living/rug-cleaning-asmr
- **起始状态**（观察）：整块灰褐/黑，花纹几乎不可见；白地毯被洗出「怎么会是这个颜色」的反差。https://www.apartmenttherapy.com/rug-cleaning-tiktok-37238441
- **冲水**（观察）：喷杆扫过形成扇形水雾，扫过处颜色立刻变深变亮一点，溅起的水是浑浊的。
- **泡沫**（观察 + boingboing）：白泡被搓成灰→褐→黄绿（尿渍呈黄色泡沫）；机器「流口水、咳嗽」般吐出泡和水。https://boingboing.net/2021/12/08/liquid-gold-professionally-removed-from-urine-soaked-rug-in-satisfying-video.html
- **刮板 = 高潮**（观察，评论区最常被点名）：刮板前推出一道「浪」，水色从深咖啡/墨黑/泥橙（随地毯颜色）浓得像咖啡；刮板身后留下一条边界锐利、颜色鲜亮的干净条纹，与旁边未刮区形成强对比；多次后水越来越清。
- **多轮洗**：脏的地毯要冲→泡→刮多轮，每轮颜色和花纹更清楚。（NPR、Apartment Therapy）
- **声音**（观察）：高压水的「嘶——」白噪；刷机低沉嗡嗡；泡沫细碎「噗呲」；刮板压水的「咻—— / 哗啦」以及脏水冲进地漏的哗哗声；结尾安静。
- **收尾**：甩干、晾挂，阳光下的全景 + 前后对比分屏。

## 3) 给游戏的设计建议（按影响力排序，3 工具：喷水 / 泡沫刷 / 刮板）
1. **刮板条纹揭示做到极致**：刮板前方积累一道「脏水浪」（深褐半透明、随推动变厚、边缘有泡沫），身后留下锐利的高饱和干净条纹；一次推完全幅时给「刷——」长音 + 轻震 + 条纹微光扫过。这是全游戏的核心爽点。
2. **强对比的脏→净**：脏层压低饱和+偏褐+加噪点，干净层高饱和、花纹清晰；隐藏花纹（波斯纹、卡通图案）只有洗净才看出来——「揭开」本身就是奖励。
3. **三工具形成固定节奏循环**：喷水（软化，脏层变「湿」可刮）→ 泡沫刷（打圈越搓泡越多、泡的颜色由白变褐，显示正在吸走的脏）→ 刮板（真正去脏）。让每一步视觉上都改变状态，不必解释规则。
4. **多轮/多层脏污**：顽固污渍要 2–3 轮，每轮刮出的水更清（褐→浅黄→清水）。水色就是天然进度条，制造「还能更干净」的悬念。
5. **清晰的进度与区块完成**：顶部百分比 + 把地毯分成边框/中心花纹/流苏等块，每块 100% 时白闪 + 「叮」+ 短震（PowerWash 式微奖励）；最后 1–3% 用描边/闪点提示残留，避免找不到的挫败。
6. **结尾大揭示仪式**：100% 后自动「甩干/挂起」动画，前后对比滑块，评分（星级/时间），可截图分享。这是每关的情绪顶点，节奏要慢（2–3 秒）。
7. **声音与触觉**：喷水白噪随手指速度变响；泡沫「噗呲」颗粒声随搓动速度触发；刮水声音调随浪大小上升；区块完成「叮」音高逐级递增。navigator.vibrate：刮板持续 5–10ms 微震，完成 30–50ms；提供静音/关震开关（有人讨厌某些声音）。
8. **粒子与小动画**：喷水溅出浑浊水滴；泡沫气泡偶尔破裂；刮板浪的前沿掉出脏水珠，被推到边缘时流进地漏/排水沟并打旋；隐藏物品（硬币、发卡、乐高）在泥里露出可点收集。
9. **关卡多样与收藏**：每关一块不同地毯（颜色、花纹、污渍类型：泥、咖啡、猫尿黄、油彩），一张「地毯图鉴」收集洗净后的样子；隐藏物品图鉴提供 100% 收集目标。短关卡（30–90 秒）适配刷短视频的心态。
10. **轻量成长、零压力**：无计时惩罚（可选限时挑战），金币升级喷嘴宽度/刮板宽度/泡沫效率，让后期「一刮一大片」更爽；下一块地毯的脏缩略图在结算页预告，制造「再来一块」。

节奏建议：前 5 秒必须出现第一条干净条纹；每 10–15 秒一个小奖励（区块完成/捡到物品）；每关结尾一个大揭示；每 3–5 关解锁新地毯类型或工具升级。
