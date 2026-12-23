// 架空の XML で build-dem.mjs の読み取りを確かめる。実際の基盤地図情報のファイルは使っていない。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDemXml, makeSampler, buildGrid, NODATA } from '../build-dem.mjs';

function xml(lat, lon, fn, start = '0 0', skip = 0) {
  const rows = [];
  for (let r = 0; r < 150; r++)
    for (let c = 0; c < 225; c++) {
      if (r * 225 + c < skip) continue;
      const v = fn(r, c);
      rows.push(v === null ? 'データなし,-9999.' : `地表面,${v.toFixed(2)}`);
    }
  return `<gml:lowerCorner>${lat} ${lon}</gml:lowerCorner>
<gml:upperCorner>${lat + 1 / 120} ${lon + 1 / 80}</gml:upperCorner>
<gml:low>0 0</gml:low><gml:high>224 149</gml:high>
<gml:tupleList>
${rows.join('\n')}
</gml:tupleList>
<gml:startPoint>${start}</gml:startPoint>`;
}

const LAT = 35.3;
const LON = 139.5;

test('行 0 が北、列 0 が西として読む', () => {
  const t = parseDemXml(xml(LAT, LON, (r, c) => r * 1000 + c), 'FG-GML-5239-74-00-DEM5A-20200101.xml');
  assert.equal(t.kind, '5A');
  const { sample } = makeSampler([t]);
  const d = 1 / 18000;
  // 北西の角のセルの中心
  assert.ok(Math.abs(sample(LAT + 1 / 120 - d / 2, LON + d / 2) - 0) < 0.01);
  // 南東の角のセルの中心
  assert.ok(Math.abs(sample(LAT + d / 2, LON + 1 / 80 - d / 2) - (149 * 1000 + 224)) < 0.01);
});

test('DEM5A に値が無い所は DEM5B を使う', () => {
  const a = parseDemXml(xml(LAT, LON, (r) => (r < 75 ? 10 : null)), 'x-DEM5A-1.xml');
  const b = parseDemXml(xml(LAT, LON, () => 20), 'x-DEM5B-1.xml');
  const { sample } = makeSampler([b, a]);
  const d = 1 / 18000;
  assert.equal(sample(LAT + 1 / 120 - d * 10.5, LON + d * 10.5), 10);
  assert.equal(sample(LAT + d * 10.5, LON + d * 10.5), 20);
});

test('startPoint より前は値なしとして扱う', () => {
  const t = parseDemXml(xml(LAT, LON, () => 5, '10 2', 2 * 225 + 10), 'x-DEM5C-1.xml');
  assert.ok(Number.isNaN(t.values[0]));
  assert.ok(Number.isNaN(t.values[2 * 225 + 9]));
  assert.equal(t.values[2 * 225 + 10], 5);
  assert.equal(t.count, 150 * 225 - (2 * 225 + 10));
});

test('DEM5A・5B・5C 以外のファイル名は読まない', () => {
  assert.equal(parseDemXml('', 'FG-GML-5239-74-DEM10B-20200101.xml'), null);
});

test('格子を作る。値が無い所は NODATA', () => {
  const t = parseDemXml(xml(LAT, LON, () => 12.34), 'x-DEM5A-1.xml');
  const center = { lat: LAT + 1 / 240, lon: LON + 1 / 160 };
  const g = buildGrid([t], center, 1000, 10);
  assert.equal(g.n, 201);
  assert.equal(g.data[100 * 201 + 100], 123);
  assert.equal(g.data[0], NODATA);
  assert.ok(g.nodata > 0);
});
