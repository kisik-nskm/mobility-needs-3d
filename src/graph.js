// public/data/roads.json から経路探索用のデータを作る。一方通行は扱わない。

// 道路の種類ごとの、通りにくさの倍率。roads.json の classes の順
const COST = [0.8, 0.9, 1.0, 1.2, 1.6, 3.0];
// 経路に使わない種類。foot（歩行者用の道と、車の通行止めの道）
const NO_CAR = 5;
const MIN_COST = 0.8;
const BUCKET = 100;

export function buildGraph(roads) {
  const N = roads.nodes.length / 2;
  const x = new Float32Array(N);
  const y = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    x[i] = roads.nodes[i * 2] / 10;
    y[i] = roads.nodes[i * 2 + 1] / 10;
  }

  const deg = new Uint32Array(N + 1);
  for (const w of roads.ways) {
    if (w[0] === NO_CAR) continue;
    for (let k = 1; k < w.length - 1; k++) {
      deg[w[k]]++;
      deg[w[k + 1]]++;
    }
  }
  const off = new Uint32Array(N + 1);
  for (let i = 0; i < N; i++) off[i + 1] = off[i] + deg[i];
  const fill = off.slice(0, N);
  const adj = new Uint32Array(off[N]);
  const wt = new Float32Array(off[N]);
  for (const w of roads.ways) {
    if (w[0] === NO_CAR) continue;
    const f = COST[w[0]];
    for (let k = 1; k < w.length - 1; k++) {
      const a = w[k];
      const b = w[k + 1];
      const len = Math.hypot(x[a] - x[b], y[a] - y[b]) * f;
      adj[fill[a]] = b;
      wt[fill[a]++] = len;
      adj[fill[b]] = a;
      wt[fill[b]++] = len;
    }
  }

  // いちばん大きい、つながった道路の集まりだけを発着に使う
  const comp = new Int32Array(N).fill(-1);
  let best = -1;
  let bestSize = 0;
  for (let s = 0, id = 0; s < N; s++) {
    if (comp[s] >= 0) continue;
    const stack = [s];
    comp[s] = id;
    let size = 0;
    while (stack.length) {
      const u = stack.pop();
      size++;
      for (let e = off[u]; e < off[u + 1]; e++) {
        const v = adj[e];
        if (comp[v] < 0) {
          comp[v] = id;
          stack.push(v);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = id;
    }
    id++;
  }
  const usable = (i) => comp[i] === best;

  const buckets = new Map();
  for (let i = 0; i < N; i++) {
    if (!usable(i)) continue;
    const k = `${Math.floor(x[i] / BUCKET)},${Math.floor(y[i] / BUCKET)}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(i);
  }

  function nearest(px, py) {
    const bx = Math.floor(px / BUCKET);
    const by = Math.floor(py / BUCKET);
    let bestI = -1;
    let bestD = Infinity;
    for (let ring = 0; ring < 120; ring++) {
      for (let i = bx - ring; i <= bx + ring; i++)
        for (let j = by - ring; j <= by + ring; j++) {
          if (Math.max(Math.abs(i - bx), Math.abs(j - by)) !== ring) continue;
          const b = buckets.get(`${i},${j}`);
          if (!b) continue;
          for (const n of b) {
            const d = (x[n] - px) ** 2 + (y[n] - py) ** 2;
            if (d < bestD) {
              bestD = d;
              bestI = n;
            }
          }
        }
      if (bestI >= 0 && bestD <= (ring * BUCKET) ** 2) break;
    }
    return bestI;
  }

  function inPolygon(poly) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [px, py] of poly) {
      x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    const out = [];
    for (let i = 0; i < N; i++) {
      if (!usable(i) || x[i] < x0 || x[i] > x1 || y[i] < y0 || y[i] > y1) continue;
      let inside = false;
      for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const [ax, ay] = poly[a];
        const [bx, by] = poly[b];
        if (ay > y[i] !== by > y[i] && x[i] < ((bx - ax) * (y[i] - ay)) / (by - ay) + ax) inside = !inside;
      }
      if (inside) out.push(i);
    }
    return out;
  }

  // A* 探索
  const g = new Float32Array(N);
  const prev = new Int32Array(N);
  const done = new Uint8Array(N);
  const hk = [];
  const hv = [];
  function push(key, val) {
    let i = hk.length;
    hk.push(key);
    hv.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= key) break;
      hk[i] = hk[p]; hv[i] = hv[p];
      i = p;
    }
    hk[i] = key; hv[i] = val;
  }
  function pop() {
    const top = hv[0];
    const key = hk.pop();
    const val = hv.pop();
    const n = hk.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= key) break;
        hk[i] = hk[c]; hv[i] = hv[c];
        i = c;
      }
      hk[i] = key; hv[i] = val;
    }
    return top;
  }

  function route(a, b) {
    if (a < 0 || b < 0) return null;
    if (a === b) return [a];
    g.fill(Infinity);
    done.fill(0);
    hk.length = 0;
    hv.length = 0;
    const h = (n) => Math.hypot(x[n] - x[b], y[n] - y[b]) * MIN_COST;
    g[a] = 0;
    push(h(a), a);
    while (hk.length) {
      const u = pop();
      if (u === b) break;
      if (done[u]) continue;
      done[u] = 1;
      for (let e = off[u]; e < off[u + 1]; e++) {
        const v = adj[e];
        const nd = g[u] + wt[e];
        if (nd < g[v]) {
          g[v] = nd;
          prev[v] = u;
          push(nd + h(v), v);
        }
      }
    }
    if (g[b] === Infinity) return null;
    const path = [b];
    for (let u = b; u !== a; ) path.push((u = prev[u]));
    return path.reverse();
  }

  return { N, x, y, nearest, inPolygon, route };
}
