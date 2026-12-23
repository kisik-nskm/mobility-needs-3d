// source/osm/roads-raw.json を、サイトが読む public/data/roads.json に変換する。
// nodes: [x0, y0, x1, y1, ...] 中心からの距離。単位は 0.1 メートルの整数。
// ways: [[cls, n0, n1, ...], ...] cls は CLASSES の添字、n は nodes の点の番号。
// foot は、歩行者用の道と、車の通行止めの道。地図には出すが、経路には使わない。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { makeProjection } from '../src/proj.js';
import { SOURCE_OSM, OUT_DATA, RADIUS_M, readCenter } from './config.mjs';

export const CLASSES = ['major', 'secondary', 'tertiary', 'minor', 'service', 'foot'];
const CLASS_OF = {
  motorway: 0, motorway_link: 0, trunk: 0, trunk_link: 0, primary: 0, primary_link: 0,
  secondary: 1, secondary_link: 1,
  tertiary: 2, tertiary_link: 2,
  residential: 3, unclassified: 3, living_street: 3, road: 3,
  service: 4, track: 4,
  footway: 5, path: 5, pedestrian: 5, steps: 5, cycleway: 5, bridleway: 5,
};

export function buildRoads(raw, center, radius) {
  const proj = makeProjection(center.lat, center.lon);
  const index = new Map();
  const nodes = [];
  const ways = [];
  const skipped = {};
  let closed = 0;
  const r2 = radius * radius;

  const nodeIndex = (id, lat, lon) => {
    let i = index.get(id);
    if (i === undefined) {
      const [x, y] = proj.toXY(lat, lon);
      if (x * x + y * y > r2) i = -1;
      else {
        i = nodes.length / 2;
        nodes.push(Math.round(x * 10), Math.round(y * 10));
      }
      index.set(id, i);
    }
    return i;
  };

  for (const el of raw.elements) {
    if (el.type !== 'way' || !el.geometry) continue;
    const hw = el.tags?.highway;
    let cls = CLASS_OF[hw];
    // 車の通行止めの道は、歩行者用の道と同じ扱い（地図には出すが、経路には使わない）にする
    if (cls !== undefined && (el.tags.access === 'no' || el.tags.access === 'private' || el.tags.motor_vehicle === 'no')) {
      cls = 5;
      closed++;
    }
    if (cls === undefined || el.tags?.area === 'yes') {
      skipped[hw] = (skipped[hw] || 0) + 1;
      continue;
    }
    // 半径の外へ出た所で切り、中にある部分だけを残す
    let run = [cls];
    for (let k = 0; k < el.nodes.length; k++) {
      const g = el.geometry[k];
      const i = g ? nodeIndex(el.nodes[k], g.lat, g.lon) : -1;
      if (i >= 0) run.push(i);
      else {
        if (run.length > 2) ways.push(run);
        run = [cls];
      }
    }
    if (run.length > 2) ways.push(run);
  }
  return { nodes, ways, skipped, closed };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const center = readCenter();
  const raw = JSON.parse(readFileSync(path.join(SOURCE_OSM, 'roads-raw.json'), 'utf8'));
  const { nodes, ways, skipped, closed } = buildRoads(raw, center, RADIUS_M);
  mkdirSync(OUT_DATA, { recursive: true });
  const out = path.join(OUT_DATA, 'roads.json');
  writeFileSync(
    out,
    JSON.stringify({
      center,
      classes: CLASSES,
      osmBase: raw.osm3s?.timestamp_osm_base ?? null,
      nodes,
      ways,
    })
  );
  console.log(`nodes: ${nodes.length / 2}, ways: ${ways.length} -> ${out}`);
  console.log('対象にしなかった highway:', skipped);
  console.log('access=no、access=private、motor_vehicle=no で経路から外した道:', closed);
}
