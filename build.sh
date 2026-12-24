#!/bin/sh
# Inline src/*.js into one self-contained dist/index.html
set -e
cd "$(dirname "$0")"
mkdir -p dist
node -e '
const fs=require("fs");
const js=["patterns","audio","sim","game"].map(n=>fs.readFileSync("src/"+n+".js","utf8")).join("\n;\n");
const html=fs.readFileSync("src/index.html","utf8").replace("/*__SCRIPTS__*/",()=>js);
fs.writeFileSync("dist/index.html",html);
console.log("dist/index.html",html.length,"bytes");
'
