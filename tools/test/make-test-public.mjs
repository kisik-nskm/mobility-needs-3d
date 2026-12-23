// 表示の確認用。架空の標高（実際の地形ではない）と、実際の roads.json、架空の移動を 1 つのフォルダに作る。
import { mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

// 出力先は .test-public/data。npm run dev:test がこのフォルダを読む。
const project = path.resolve(import.meta.dirname, '..', '..');
const out = path.join(project, '.test-public', 'data');
mkdirSync(out, { recursive: true });
copyFileSync(path.join(project, 'public/data/roads.json'), path.join(out, 'roads.json'));
const center = JSON.parse(readFileSync(path.join(project, 'source/osm/center.json'), 'utf8'));

const n = 1001, cell = 10, half = 5000;
const data = new Int16Array(n * n);
let min = Infinity, max = -Infinity, nodata = 0;
for (let r = 0; r < n; r++)
  for (let c = 0; c < n; c++) {
    const x = c * cell - half, y = half - r * cell;
    const shore = -1900 + 250 * Math.sin(x / 900);
    if (y < shore) { data[r * n + c] = -32768; nodata++; continue; }
    const rise = Math.min(1, (y - shore) / 600);
    const h = rise * (38 + 30 * Math.sin(x / 520) * Math.cos(y / 610) + 22 * Math.sin((x + y) / 330) + 9 * Math.sin(x / 90) * Math.sin(y / 120)) + 2;
    const v = Math.max(0.5, h);
    data[r * n + c] = Math.round(v * 10);
    min = Math.min(min, v); max = Math.max(max, v);
  }
writeFileSync(path.join(out, 'terrain.bin'), Buffer.from(data.buffer));
writeFileSync(path.join(out, 'terrain.json'), JSON.stringify({ center, n, cell, nodata: -32768, unit: 0.1, min, max, cellsWithoutData: nodata }));

const area = (cx, cy, r) => ({ type: 'area', polygon: Array.from({ length: 12 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 6), cy + r * Math.sin(i * Math.PI / 6)]) });
const pt = (x, y) => ({ type: 'point', x, y });
const A = area(-2500, 2600, 500), B = pt(0, 0), C = area(2600, 1500, 600), D = pt(-1500, -1200), E = pt(3000, -900);
const mk = (id, period, category, from, to, fromName, toName, count = 14) => ({
  id, period, count, from, to, fromName, toName, category,
  who: `確認用の人 ${id}`, detail: `確認用の内容 ${id}`, scene: `確認用の場面 ${id}`,
});
const flows = [
  mk('t1', '朝', '確認用A', A, B, '確認用の範囲A', '確認用の地点B'),
  mk('t2', '朝', '確認用B', A, B, '確認用の範囲A', '確認用の地点B'),
  mk('t3', '朝', '確認用C', C, D, '確認用の範囲C', '確認用の地点D'),
  mk('t4', '朝', '確認用A', E, B, '確認用の地点E', '確認用の地点B'),
  mk('t5', '朝', '確認用D', D, E, '確認用の地点D', '確認用の地点E', 20),
  mk('t6', '日中', '確認用B', B, C, '確認用の地点B', '確認用の範囲C'),
  mk('t7', '夜', '確認用C', B, A, '確認用の地点B', '確認用の範囲A'),
  mk('t8', '夜', '確認用D', E, D, '確認用の地点E', '確認用の地点D'),
];
writeFileSync(path.join(out, 'trips.json'), JSON.stringify({ flows }, null, 2));
console.log('ok', out, { min, max, nodata });
