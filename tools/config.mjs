import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STATION_NAME = '西鎌倉';
export const RADIUS_M = 5000;
// public/data/terrain.bin の格子の間隔（メートル）
export const CELL_M = 10;

export const SOURCE_OSM = path.join(ROOT, 'source', 'osm');
export const SOURCE_DEM = path.join(ROOT, 'source', 'dem');
export const OUT_DATA = path.join(ROOT, 'public', 'data');
export const CENTER_FILE = path.join(SOURCE_OSM, 'center.json');

export function readCenter() {
  if (!existsSync(CENTER_FILE)) {
    throw new Error(`${CENTER_FILE} がありません。先に npm run data:osm を実行してください。`);
  }
  return JSON.parse(readFileSync(CENTER_FILE, 'utf8'));
}
