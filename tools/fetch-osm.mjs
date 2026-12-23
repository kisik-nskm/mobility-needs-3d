// OpenStreetMap の Overpass API から、駅の位置と、半径内の道路を取得する。
// 出力: source/osm/center.json, source/osm/roads-raw.json
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STATION_NAME, RADIUS_M, SOURCE_OSM, CENTER_FILE } from './config.mjs';

const ENDPOINT = 'https://overpass-api.de/api/interpreter';

async function overpass(query) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'area3d-build/0.1' },
    body: 'data=' + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`Overpass API: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

mkdirSync(SOURCE_OSM, { recursive: true });

const st = await overpass(
  `[out:json][timeout:60];node["railway"="station"]["name"="${STATION_NAME}"](35.2,139.4,35.4,139.6);out;`
);
if (st.elements.length === 0) throw new Error(`駅 ${STATION_NAME} が見つかりません`);
if (st.elements.length > 1) console.log(`駅 ${STATION_NAME} が ${st.elements.length} 件あります。1件目を使います。`);
const { lat, lon, id } = st.elements[0];
writeFileSync(
  CENTER_FILE,
  JSON.stringify({ name: STATION_NAME, lat, lon, osmNodeId: id, radius: RADIUS_M }, null, 2) + '\n'
);
console.log(`center: ${lat}, ${lon} (node ${id})`);

const margin = RADIUS_M + 300;
const roads = await overpass(
  `[out:json][timeout:180];way["highway"](around:${margin},${lat},${lon});out body geom;`
);
const out = path.join(SOURCE_OSM, 'roads-raw.json');
writeFileSync(out, JSON.stringify(roads));
console.log(`ways: ${roads.elements.length} -> ${out}`);
console.log(`timestamp_osm_base: ${roads.osm3s?.timestamp_osm_base}`);
