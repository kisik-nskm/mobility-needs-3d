// source/dem にある基盤地図情報 数値標高モデルの DEM5A・DEM5B・DEM5C（XML、または XML を入れた zip）を、
// サイトが読む public/data/terrain.bin と public/data/terrain.json に変換する。
//
// terrain.bin: Int16（リトルエンディアン）。単位は 0.1 メートル。値が無い所は NODATA。
//   n × n 個。行 0 が北、列 0 が西。格子の間隔は CELL_M メートル。
// 同じ場所に複数の種類がある場合は DEM5A、DEM5B、DEM5C の順に使う。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { makeProjection } from '../src/proj.js';
import { SOURCE_DEM, OUT_DATA, RADIUS_M, CELL_M, readCenter } from './config.mjs';

export const NODATA = -32768;
const PRIORITY = ['5A', '5B', '5C'];
const COLS = 225;
const ROWS = 150;
const PER_DEG = 18000; // 0.2 秒の格子

export function parseDemXml(text, name) {
  const kind = /DEM(5[ABC])/i.exec(name)?.[1]?.toUpperCase();
  if (!kind) return null;
  const lower = /<gml:lowerCorner>\s*([\d.]+)\s+([\d.]+)/.exec(text);
  const high = /<gml:high>\s*(\d+)\s+(\d+)/.exec(text);
  const start = /<gml:startPoint>\s*(\d+)\s+(\d+)/.exec(text);
  const a = text.indexOf('<gml:tupleList>');
  const b = text.indexOf('</gml:tupleList>');
  if (!lower || !high || a < 0 || b < 0) throw new Error(`${name}: 読み取れない形式です`);
  const cols = Number(high[1]) + 1;
  const rows = Number(high[2]) + 1;
  if (cols !== COLS || rows !== ROWS) throw new Error(`${name}: 格子が ${cols}×${rows} です（想定は ${COLS}×${ROWS}）`);
  const values = new Float32Array(cols * rows).fill(NaN);
  let i = start ? Number(start[2]) * cols + Number(start[1]) : 0;
  let count = 0;
  for (const line of text.slice(a + 15, b).split('\n')) {
    const c = line.indexOf(',');
    if (c < 0) continue;
    const v = Number(line.slice(c + 1));
    if (i < values.length && v > -9000) {
      values[i] = v;
      count++;
    }
    i++;
  }
  return {
    kind,
    name,
    keyLat: Math.round(Number(lower[1]) * 120),
    keyLon: Math.round(Number(lower[2]) * 80),
    values,
    count,
  };
}

export function makeSampler(tiles) {
  const maps = Object.fromEntries(PRIORITY.map((k) => [k, new Map()]));
  for (const t of tiles) maps[t.kind].set(`${t.keyLat},${t.keyLon}`, t);
  const used = { '5A': 0, '5B': 0, '5C': 0 };

  // gi は北向き、gj は東向きの、0.2 秒の格子の番号
  function cell(gi, gj) {
    const key = `${Math.floor(gi / ROWS)},${Math.floor(gj / COLS)}`;
    const idx = (ROWS - 1 - (((gi % ROWS) + ROWS) % ROWS)) * COLS + (((gj % COLS) + COLS) % COLS);
    for (const k of PRIORITY) {
      const t = maps[k].get(key);
      if (!t) continue;
      const v = t.values[idx];
      if (!Number.isNaN(v)) return [v, k];
    }
    return null;
  }

  function sample(lat, lon) {
    const fi = lat * PER_DEG - 0.5;
    const fj = lon * PER_DEG - 0.5;
    const i0 = Math.floor(fi);
    const j0 = Math.floor(fj);
    const ti = fi - i0;
    const tj = fj - j0;
    const near = cell(Math.round(fi), Math.round(fj));
    const c00 = cell(i0, j0);
    const c01 = cell(i0, j0 + 1);
    const c10 = cell(i0 + 1, j0);
    const c11 = cell(i0 + 1, j0 + 1);
    if (c00 && c01 && c10 && c11) {
      used[(near ?? c00)[1]]++;
      return (c00[0] * (1 - tj) + c01[0] * tj) * (1 - ti) + (c10[0] * (1 - tj) + c11[0] * tj) * ti;
    }
    if (near) {
      used[near[1]]++;
      return near[0];
    }
    return NaN;
  }
  return { sample, used };
}

export function buildGrid(tiles, center, radius, cellM) {
  const proj = makeProjection(center.lat, center.lon);
  const half = Math.ceil(radius / cellM);
  const n = half * 2 + 1;
  const data = new Int16Array(n * n);
  const { sample, used } = makeSampler(tiles);
  let min = Infinity;
  let max = -Infinity;
  let nodata = 0;
  for (let r = 0; r < n; r++) {
    const y = (half - r) * cellM;
    for (let c = 0; c < n; c++) {
      const x = (c - half) * cellM;
      const [lat, lon] = proj.toLatLon(x, y);
      const v = sample(lat, lon);
      if (Number.isNaN(v)) {
        data[r * n + c] = NODATA;
        nodata++;
      } else {
        data[r * n + c] = Math.round(v * 10);
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  return { n, data, min, max, nodata, used };
}

async function collect(dir) {
  const { default: AdmZip } = await import('adm-zip');
  const tiles = [];
  const add = (name, buf) => {
    const t = parseDemXml(buf.toString('utf8'), name);
    if (t) tiles.push(t);
  };
  const fromZip = (buf) => {
    for (const e of new AdmZip(buf).getEntries()) {
      if (e.isDirectory) continue;
      const nm = path.basename(e.entryName);
      if (/\.zip$/i.test(nm)) fromZip(e.getData());
      else if (/\.xml$/i.test(nm)) add(nm, e.getData());
    }
  };
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.zip$/i.test(f)) fromZip(readFileSync(p));
      else if (/\.xml$/i.test(f)) add(f, readFileSync(p));
    }
  };
  walk(dir);
  return tiles;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  if (!existsSync(SOURCE_DEM)) throw new Error(`${SOURCE_DEM} がありません`);
  const center = readCenter();
  const tiles = await collect(SOURCE_DEM);
  const byKind = {};
  for (const t of tiles) byKind[t.kind] = (byKind[t.kind] || 0) + 1;
  console.log('読み込んだファイル数:', byKind);
  if (tiles.length === 0) throw new Error(`${SOURCE_DEM} に DEM5A・DEM5B・DEM5C の XML がありません`);
  const g = buildGrid(tiles, center, RADIUS_M, CELL_M);
  mkdirSync(OUT_DATA, { recursive: true });
  writeFileSync(path.join(OUT_DATA, 'terrain.bin'), Buffer.from(g.data.buffer));
  const meta = {
    center,
    n: g.n,
    cell: CELL_M,
    nodata: NODATA,
    unit: 0.1,
    min: g.min,
    max: g.max,
    files: byKind,
    cellsBySource: g.used,
    cellsWithoutData: g.nodata,
  };
  writeFileSync(path.join(OUT_DATA, 'terrain.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(meta);
}
