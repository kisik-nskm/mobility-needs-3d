// public/data/roads.json（OpenStreetMap から作った実際の道路）で、経路探索を確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildGraph } from '../../src/graph.js';
import { OUT_DATA } from '../config.mjs';

const roads = JSON.parse(readFileSync(path.join(OUT_DATA, 'roads.json'), 'utf8'));
const g = buildGraph(roads);

test('離れた 2 点の間に、つながった経路が見つかる', () => {
  const a = g.nearest(-3000, 2500);
  const b = g.nearest(2500, -500);
  const t0 = performance.now();
  const p = g.route(a, b);
  const ms = performance.now() - t0;
  assert.ok(p && p.length > 10);
  assert.equal(p[0], a);
  assert.equal(p.at(-1), b);
  let len = 0;
  for (let i = 1; i < p.length; i++) {
    const d = Math.hypot(g.x[p[i]] - g.x[p[i - 1]], g.y[p[i]] - g.y[p[i - 1]]);
    assert.ok(d < 600, `点の間が ${d} m 離れています`);
    len += d;
  }
  const straight = Math.hypot(g.x[a] - g.x[b], g.y[a] - g.y[b]);
  assert.ok(len >= straight && len < straight * 2.5, `経路 ${len} m、直線 ${straight} m`);
  console.log(`経路 ${Math.round(len)} m、直線 ${Math.round(straight)} m、${ms.toFixed(1)} ms`);
});

test('範囲の中の道路上の点を返す', () => {
  const inside = g.inPolygon([[-300, -300], [300, -300], [300, 300], [-300, 300]]);
  assert.ok(inside.length > 10);
  for (const i of inside) assert.ok(Math.abs(g.x[i]) <= 300 && Math.abs(g.y[i]) <= 300);
});
