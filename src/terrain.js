import * as THREE from 'three';

// 高さを何倍にして表示するか
export const EXAG = 2;
// 表示するメッシュは terrain.bin の格子を STRIDE 個おきに使う
const STRIDE = 2;

// 持ち運び用の 1 つの HTML ファイル（npm run build:offline）では、データが
// window.__AREA3D_DATA__ に入っている。そのときはファイルを読み込まずにそれを使う。
// 公開サイトと npm run dev では、この値は無く、今までどおり data/ から読み込む
const EMBEDDED = typeof window !== 'undefined' ? window.__AREA3D_DATA__ : undefined;

export async function getJson(url) {
  if (EMBEDDED && url in EMBEDDED) return EMBEDDED[url];
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

export async function loadTerrain() {
  const meta = await getJson('data/terrain.json');
  let buf;
  if (EMBEDDED && 'data/terrain.bin' in EMBEDDED) {
    // base64 の文字列を、元のバイト列に戻す
    const b64 = atob(EMBEDDED['data/terrain.bin']);
    const bytes = new Uint8Array(b64.length);
    for (let i = 0; i < b64.length; i++) bytes[i] = b64.charCodeAt(i);
    buf = bytes.buffer;
  } else {
    const r = await fetch('data/terrain.bin');
    if (!r.ok) throw new Error(`data/terrain.bin: HTTP ${r.status}`);
    buf = await r.arrayBuffer();
  }
  const raw = new Int16Array(buf);
  if (raw.length !== meta.n * meta.n) throw new Error('data/terrain.bin の大きさが terrain.json と合いません');

  const m = (meta.n - 1) / STRIDE + 1;
  const cell = meta.cell * STRIDE;
  const half = ((m - 1) / 2) * cell;
  const hm = new Float32Array(m * m);
  const sea = new Uint8Array(m * m);
  for (let r2 = 0; r2 < m; r2++)
    for (let c = 0; c < m; c++) {
      const v = raw[r2 * STRIDE * meta.n + c * STRIDE];
      if (v === meta.nodata) sea[r2 * m + c] = 1;
      else hm[r2 * m + c] = v * meta.unit;
    }

  // 表示するメッシュの三角形と同じ分け方で高さを求める。x は東、y は北（メートル）
  function heightAt(x, y) {
    const fc = Math.min(Math.max((x + half) / cell, 0), m - 1.000001);
    const fr = Math.min(Math.max((half - y) / cell, 0), m - 1.000001);
    const c0 = Math.floor(fc);
    const r0 = Math.floor(fr);
    const u = fc - c0;
    const v = fr - r0;
    const i = r0 * m + c0;
    const a = hm[i];
    const b = hm[i + 1];
    const c = hm[i + m];
    const d = hm[i + m + 1];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  return { meta, m, cell, half, hm, sea, heightAt, radius: meta.center.radius };
}

const VERT = /* glsl */ `
attribute float aH;
attribute float aSea;
varying vec3 vPos;
varying vec3 vN;
varying float vH;
varying float vSea;
void main() {
  vPos = position;
  vN = normal;
  vH = aH;
  vSea = aSea;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec3 uContour;
uniform vec3 uSea;
uniform vec3 uLight;
uniform float uMin;
uniform float uMax;
uniform float uRadius;
varying vec3 vPos;
varying vec3 vN;
varying float vH;
varying float vSea;

float lineAt(float f) {
  return 1.0 - smoothstep(0.0, 1.4, abs(fract(f - 0.5) - 0.5) / fwidth(f));
}

void main() {
  float r = length(vPos.xz);
  if (r > uRadius) discard;
  vec3 col;
  if (vSea > 0.5) {
    float g = max(lineAt(vPos.x / 250.0), lineAt(vPos.z / 250.0));
    col = uSea + uContour * g * 0.07;
  } else {
    float t = clamp((vH - uMin) / (uMax - uMin), 0.0, 1.0);
    float lambert = clamp(dot(normalize(vN), normalize(uLight)), 0.0, 1.0);
    col = mix(uLow, uHigh, pow(t, 0.75)) * (0.3 + 0.95 * lambert);
    col += uContour * (lineAt(vH / 10.0) * 0.16 + lineAt(vH / 50.0) * 0.5) * (0.35 + 0.65 * t);
    col = mix(col, uSea, clamp(vSea * 2.0, 0.0, 1.0));
  }
  col += uContour * smoothstep(uRadius - 45.0, uRadius, r) * 0.9;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function buildTerrainMesh(t, uniforms) {
  const { m, cell, half, hm, sea } = t;
  const pos = new Float32Array(m * m * 3);
  const aH = new Float32Array(m * m);
  const aSea = new Float32Array(m * m);
  for (let r = 0; r < m; r++)
    for (let c = 0; c < m; c++) {
      const i = r * m + c;
      pos[i * 3] = c * cell - half;
      pos[i * 3 + 1] = hm[i] * EXAG;
      pos[i * 3 + 2] = r * cell - half;
      aH[i] = hm[i];
      aSea[i] = sea[i];
    }
  const lim = (t.radius + cell * 2) ** 2;
  const idx = [];
  for (let r = 0; r < m - 1; r++)
    for (let c = 0; c < m - 1; c++) {
      const x = (c + 0.5) * cell - half;
      const z = (r + 0.5) * cell - half;
      if (x * x + z * z > lim) continue;
      const a = r * m + c;
      idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  geo.setAttribute('aSea', new THREE.BufferAttribute(aSea, 1));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...uniforms,
      uMin: { value: Math.min(0, t.meta.min) },
      uMax: { value: t.meta.max },
      uRadius: { value: t.radius },
    },
  });
  return new THREE.Mesh(geo, mat);
}

const ROAD_LEVEL = [1, 0.8, 0.6, 0.34, 0.2, 0.16];

export function buildRoadLines(roads, t) {
  const pos = [];
  const col = [];
  const n = roads.nodes;
  for (const way of roads.ways) {
    const lv = ROAD_LEVEL[way[0]];
    for (let k = 1; k < way.length - 1; k++) {
      const ax = n[way[k] * 2] / 10;
      const ay = n[way[k] * 2 + 1] / 10;
      const bx = n[way[k + 1] * 2] / 10;
      const by = n[way[k + 1] * 2 + 1] / 10;
      const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 20));
      for (let j = 0; j < parts; j++) {
        for (const f of [j / parts, (j + 1) / parts]) {
          const x = ax + (bx - ax) * f;
          const y = ay + (by - ay) * f;
          pos.push(x, t.heightAt(x, y) * EXAG + 2.5, -y);
          col.push(lv, lv, lv);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.35,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  return new THREE.LineSegments(geo, mat);
}

// 視線と地形が交わる点を求める。戻り値は { x, y }（東・北、メートル）。半径の外なら null
export function rayToGround(ray, t) {
  const o = ray.origin;
  const d = ray.direction;
  const p = new THREE.Vector3();
  const below = (s) => {
    p.copy(d).multiplyScalar(s).add(o);
    return Math.abs(p.x) <= t.half && Math.abs(p.z) <= t.half && p.y < t.heightAt(p.x, -p.z) * EXAG;
  };
  const STEP = 15;
  for (let s = STEP; s < 60000; s += STEP) {
    if (!below(s)) continue;
    let lo = s - STEP;
    let hi = s;
    for (let k = 0; k < 12; k++) {
      const mid = (lo + hi) / 2;
      if (below(mid)) hi = mid;
      else lo = mid;
    }
    below(hi);
    if (p.x * p.x + p.z * p.z > t.radius * t.radius) return null;
    return { x: Math.round(p.x * 10) / 10, y: Math.round(-p.z * 10) / 10 };
  }
  return null;
}
