#!/bin/sh
# 小红书小工具 package: dist-xhs/ (index.html + js/) and carpet-xhs.zip. The game itself is the same src/ as the web version.
set -e
cd "$(dirname "$0")"
rm -rf dist-xhs carpet-xhs.zip
mkdir -p dist-xhs/js
node -e '
const fs=require("fs"),names=["patterns","audio","sim","close","game","host-xhs"];
for(const n of names){
  let js=fs.readFileSync("src/"+n+".js","utf8");
  // Chrome 61 has no env(): host-xhs.js sets these variables from getWindowInfo, index.html holds the fallback
  if(n==="game") js=js.replace(/env\(safe-area-inset-top,0px\)/g,"var(--sat,0px)").replace(/env\(safe-area-inset-bottom,0px\)/g,"var(--sab,0px)");
  fs.writeFileSync("dist-xhs/js/"+n+".js",js);
}
const html=fs.readFileSync("src/index.html","utf8")
  .replace(/<meta name="claude:search"[^>]*>\n/,"")
  .replace("</style>",`:root{--sat:var(--safe-area-inset-top,0px);--sab:var(--safe-area-inset-bottom,0px)}
@supports (top:env(safe-area-inset-top)){:root{--sat:env(safe-area-inset-top);--sab:env(safe-area-inset-bottom)}}
.notice{position:absolute;left:24px;right:24px;top:40%;padding:12px 16px;border-radius:16px;background:rgba(28,70,80,.92);color:#fff;font-size:15px;line-height:1.5;text-align:center;pointer-events:none;z-index:30}
.boot{position:absolute;left:0;right:0;top:38%;text-align:center;color:#2a7480;font-size:15px;line-height:1.8}
.boot b{display:block;font-size:34px;color:#1f6b75;letter-spacing:4px}
</style>`)
  .replace("<div id=\"app\"></div>","<div id=\"app\"><div class=\"boot\"><b>洗地毯</b>先冲湿，再搓出泡沫，最后刮干净<br>正在铺地毯…</div></div>")
  .replace(/<script>[\s\S]*<\/script>/,()=>names.map(n=>`<script src="./js/${n}.js"></script>`).join("\n"));
fs.writeFileSync("dist-xhs/index.html",html);
'
(cd dist-xhs && zip -qrXD ../carpet-xhs.zip .)
ls -l carpet-xhs.zip
