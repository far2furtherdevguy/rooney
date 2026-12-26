// Packs the built game, models and textures into one HTML file that opens straight from disk.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const dist = 'dist';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const types = { '.jpg': 'image/jpeg', '.json': 'application/json', '.glb': 'model/gltf-binary' };
const files = {};
let js = '', css = '';
for (const f of walk(dist)) {
  const ext = extname(f), name = relative(dist, f).replaceAll('\\', '/');
  if (ext === '.js') js += readFileSync(f, 'utf8');
  else if (ext === '.css') css += readFileSync(f, 'utf8');
  else if (name !== 'index.html') files[name] = `data:${types[ext] ?? 'application/octet-stream'};base64,${readFileSync(f).toString('base64')}`;
}
const body = readFileSync('index.html', 'utf8').split('<body>')[1].split('</body>')[0].replace(/<script[\s\S]*?<\/script>/g, '');
writeFileSync('lastfall.html', `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Lastfall</title>
<style>${css.replace(/<\/style/gi, '<\\/style')}</style>
</head>
<body>${body}
<script>window.__ASSETS=${JSON.stringify(files)};</script>
<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>
`);
console.log(`lastfall.html ${(statSync('lastfall.html').size / 1e6).toFixed(1)} MB, ${Object.keys(files).length} assets inlined`);
