// 持ち運び用の 1 つの HTML ファイルを書き出す。
// 出力: offline/西鎌倉周辺移動ニーズマップ.html（GitHub には上げない）
//
// ダブルクリックでブラウザに開くだけで、インターネット無しで再生できるように、
// プログラム、見た目の指定、public/data の地形・道路・登録内容を、すべて HTML の中に入れる。
// 公開サイトのビルド（npm run build、dist/）とは別のフォルダで作り、公開サイトには影響しない。
import { build } from 'vite';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.mjs';

const OUT_DIR = path.join(ROOT, 'offline');
const WORK = path.join(OUT_DIR, '.work');
const OUT_FILE = path.join(OUT_DIR, '西鎌倉周辺移動ニーズマップ.html');
const DATA = path.join(ROOT, 'public', 'data');

rmSync(WORK, { recursive: true, force: true });
await build({
  root: ROOT,
  logLevel: 'warn',
  // public/data は HTML に入れるので、別のファイルとしては書き出さない
  publicDir: false,
  build: {
    outDir: WORK,
    emptyOutDir: true,
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const assets = readdirSync(path.join(WORK, 'assets'));
const jsFiles = assets.filter((f) => f.endsWith('.js'));
const cssFiles = assets.filter((f) => f.endsWith('.css'));
if (jsFiles.length !== 1 || cssFiles.length !== 1) throw new Error(`想定外のファイル: ${assets.join(', ')}`);

// HTML の中の <script> に入れる文字列から、</script と <!-- を外す
const safe = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const js = readFileSync(path.join(WORK, 'assets', jsFiles[0]), 'utf8');
const css = readFileSync(path.join(WORK, 'assets', cssFiles[0]), 'utf8');
const data = {
  'data/terrain.json': JSON.parse(readFileSync(path.join(DATA, 'terrain.json'), 'utf8')),
  'data/roads.json': JSON.parse(readFileSync(path.join(DATA, 'roads.json'), 'utf8')),
  'data/trips.json': JSON.parse(readFileSync(path.join(DATA, 'trips.json'), 'utf8')),
  'data/terrain.bin': readFileSync(path.join(DATA, 'terrain.bin')).toString('base64'),
};

let html = readFileSync(path.join(WORK, 'index.html'), 'utf8');
const scriptTag = /<script type="module" crossorigin src="[^"]+"><\/script>/;
const cssTag = /<link rel="stylesheet" crossorigin href="[^"]+">/;
if (!scriptTag.test(html) || !cssTag.test(html)) throw new Error('index.html の script か link が見つかりません');
html = html
  .replace(cssTag, () => `<style>\n${css}\n</style>`)
  .replace(
    scriptTag,
    () =>
      `<script>window.__AREA3D_DATA__ = ${safe(JSON.stringify(data))};</script>\n` +
      `<script type="module">\n${safe(js)}\n</script>`
  );

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, html);
rmSync(WORK, { recursive: true, force: true });

const trips = data['data/trips.json'];
console.log(`書き出し: ${OUT_FILE}`);
console.log(`大きさ: ${(Buffer.byteLength(html) / 1024 / 1024).toFixed(1)} MB`);
console.log(`地点・範囲 ${trips.places.length}、移動 ${trips.flows.length}`);
