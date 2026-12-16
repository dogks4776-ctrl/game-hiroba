// featured-src/*.src.html の /*@COMMON*/ を _common.js で置き換え、public/featured/ に出力します。
// 使い方: node tools-build-featured.js
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'featured-src'), out = path.join(__dirname, '..', 'public', 'featured');
const common = fs.readFileSync(path.join(src, '_common.js'), 'utf8');
for (const f of fs.readdirSync(src).filter((x) => x.endsWith('.src.html'))) {
  const html = fs.readFileSync(path.join(src, f), 'utf8').replace('/*@COMMON*/', () => common);
  fs.writeFileSync(path.join(out, f.replace('.src.html', '.html')), html);
  console.log('built', f);
}
