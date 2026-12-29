#!/bin/sh
# Inline src/*.js into self-contained pages: dist/index.html (Chinese) and dist/en/index.html (English)
set -e
cd "$(dirname "$0")"
mkdir -p dist/en
node -e '
const fs=require("fs");
const page=(names,out,head)=>{
  const js=names.map(n=>fs.readFileSync("src/"+n+".js","utf8")).join("\n;\n");
  const html=head(fs.readFileSync("src/index.html","utf8")).replace("/*__SCRIPTS__*/",()=>js);
  fs.writeFileSync(out,html);
  console.log(out,html.length,"bytes");
};
const desc="A relaxing rug cleaning game for your phone. Soak it, scrub up the foam, rinse, then squeegee the dirty water away and watch the pattern come back.";
page(["host-web","patterns","audio","sim","close","game"],"dist/index.html",h=>h);
page(["host-web","patterns","audio","sim","close","en","game"],"dist/en/index.html",h=>h
  .replace("lang=\"zh-CN\"","lang=\"en\"")
  .replace(/<title>.*<\/title>/,"<title>Rug Wash</title>")
  .replace(/<meta name="claude:search"[^>]*>/,"<meta name=\"description\" content=\""+desc+"\">\n<meta property=\"og:title\" content=\"Rug Wash\">\n<meta property=\"og:description\" content=\""+desc+"\">")
  .replace("</style>","@media (max-width:350px){#app .cw-tool{font-size:12px}#app .cw-done{font-size:14px;padding:0 12px}}\n</style>"));
'
