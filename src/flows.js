import * as THREE from 'three';
import { EXAG } from './terrain.js';

const TRAIL = 520; // 尾の長さ（メートル）
const STEP = 12; // 経路の点の間隔（メートル）
const LANE = 7; // 発着点の組み合わせが同じ移動どうしを横へずらす幅（メートル）
const LIFT = 4;
let pathId = 0;

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function endpointNodes(ep, graph, n, rand) {
  if (ep.type === 'point') return [graph.nearest(ep.x, ep.y)];
  const inside = graph.inPolygon(ep.polygon);
  if (inside.length === 0) {
    let cx = 0, cy = 0;
    for (const [x, y] of ep.polygon) { cx += x; cy += y; }
    return [graph.nearest(cx / ep.polygon.length, cy / ep.polygon.length)];
  }
  const out = [];
  for (let i = 0; i < n; i++) out.push(inside[Math.floor(rand() * inside.length)]);
  return out;
}

function buildPath(nodes, graph, terrain, lane) {
  const xy = [];
  for (let k = 0; k < nodes.length; k++) {
    const ax = graph.x[nodes[k]], ay = graph.y[nodes[k]];
    if (k === nodes.length - 1) { xy.push(ax, ay); break; }
    const bx = graph.x[nodes[k + 1]], by = graph.y[nodes[k + 1]];
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP));
    for (let j = 0; j < parts; j++) xy.push(ax + ((bx - ax) * j) / parts, ay + ((by - ay) * j) / parts);
  }
  const n = xy.length / 2;
  if (n < 2) return null;
  const pts = new Float32Array(n * 3);
  const tan = new Float32Array(n * 3);
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(i - 1, 0), b = Math.min(i + 1, n - 1);
    let tx = xy[b * 2] - xy[a * 2], ty = xy[b * 2 + 1] - xy[a * 2 + 1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l; ty /= l;
    const x = xy[i * 2] + ty * lane;
    const y = xy[i * 2 + 1] - tx * lane;
    pts[i * 3] = x;
    pts[i * 3 + 1] = terrain.heightAt(x, y) * EXAG + LIFT;
    pts[i * 3 + 2] = -y;
    tan[i * 3] = tx;
    tan[i * 3 + 2] = -ty;
    if (i > 0) dist[i] = dist[i - 1] + Math.hypot(x - pts[i * 3 - 3], -y - pts[i * 3 - 1]);
  }
  return { id: ++pathId, n, pts, tan, dist, total: dist[n - 1] };
}

const RIBBON_VERT = /* glsl */ `
attribute vec3 aTan;
attribute float aSide;
attribute float aDist;
attribute vec4 aAgent; // phase, speed, total, flow の番号
attribute vec3 aColor;
attribute float aIdx; // 点の番号
uniform vec4 uMute;
uniform float uTime;
uniform float uTrail;
uniform float uSel;
uniform float uWidth;
uniform float uGain;
varying float vGain;
varying float vD;
varying float vSide;
varying float vDim;
varying vec3 vColor;
void main() {
  vec3 p = position;
  float w = distance(cameraPosition, p) * uWidth;
  p += normalize(cross(aTan, vec3(0.0, 1.0, 0.0))) * aSide * w;
  // 行き（どこから → どこへ）と帰り（どこへ → どこから）を交互に動く
  float leg = aAgent.z + uTrail;
  float u = mod(uTime * aAgent.y + aAgent.x, leg * 2.0);
  vD = u < leg ? u - aDist : aDist - (aAgent.z - (u - leg));
  vSide = aSide;
  vDim = (uSel < 0.0 || abs(aAgent.w - uSel) < 0.5) ? 1.0 : 0.1;
  // 終点で止めている点の尾は出さない
  vec4 m = abs(vec4(aIdx) - uMute);
  if (min(min(m.x, m.y), min(m.z, m.w)) < 0.5) vDim = 0.0;
  // 解説を出している移動の尾は、弱める前の明るさで出す
  vGain = (uSel >= 0.0 && abs(aAgent.w - uSel) < 0.5) ? 1.0 : uGain;
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const RIBBON_FRAG = /* glsl */ `
uniform float uTrail;
uniform float uBase;
varying float vGain;
varying float vD;
varying float vSide;
varying float vDim;
varying vec3 vColor;
void main() {
  float a = 0.0;
  if (vD >= 0.0 && vD < uTrail) { float k = 1.0 - vD / uTrail; a = k * k; }
  float edge = smoothstep(0.0, 0.7, 1.0 - abs(vSide));
  float alpha = (a + uBase) * edge * vDim;
  gl_FragColor = vec4(vColor * (1.0 + a * 1.2) * alpha * vGain, 1.0);
}`;

const HEAD_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aFlow;
attribute float aIndex;
attribute float aAlpha;
uniform float uSize;
uniform float uSel;
uniform float uFocus;
varying vec3 vColor;
varying float vDim;
void main() {
  vColor = aColor;
  vDim = (uSel < 0.0 || abs(aFlow - uSel) < 0.5) ? 1.0 : 0.1;
  // 解説を付けた点は、大きく明るく出す
  float focus = abs(aIndex - uFocus) < 0.5 ? 1.0 : 0.0;
  vDim *= (1.0 + focus * 1.4) * aAlpha;
  gl_PointSize = uSize * (1.0 + focus * 1.3);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const HEAD_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vDim;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  gl_FragColor = vec4((vColor * 1.2 + 0.9 * smoothstep(0.45, 0.0, d)) * a * a * vDim, 1.0);
}`;

export class FlowLayer {
  constructor(scene, terrain, graph, pixelRatio) {
    this.scene = scene;
    this.terrain = terrain;
    this.graph = graph;
    this.agents = [];
    this.flows = [];
    this.uniforms = {
      uTime: { value: 0 },
      uTrail: { value: TRAIL },
      uSel: { value: -1 },
      uWidth: { value: 0.0013 },
      uBase: { value: 0.012 },
      uGain: { value: 0.45 }, // 尾の明るさ
      uFocus: { value: -1 }, // 解説を付けた点の番号
      uMute: { value: new THREE.Vector4(-1, -1, -1, -1) }, // 尾を出さない点の番号（4 個まで）
      uSize: { value: 11 * pixelRatio },
    };
    this.build_id = 0;
  }

  clear() {
    for (const o of [this.ribbon, this.heads]) {
      if (!o) continue;
      this.scene.remove(o);
      o.geometry.dispose();
      o.material.dispose();
    }
    this.ribbon = this.heads = null;
    this.agents = [];
    this.held = null;
    this.uniforms.uMute.value.set(-1, -1, -1, -1);
    this.uniforms.uFocus.value = -1;
  }

  // flows: 表示する移動の配列。colorOf(flow) は THREE.Color を返す。
  // 戻り値: 経路が見つからなかった移動の id の配列
  async build(flows, colorOf) {
    const id = ++this.build_id;
    const { graph, terrain } = this;
    const agents = [];
    const failed = [];
    const routes = new Map();
    const paths = new Map();
    const laneGroups = new Map();
    for (const f of flows) {
      const k = JSON.stringify([f.from, f.to]);
      if (!laneGroups.has(k)) laneGroups.set(k, []);
      laneGroups.get(k).push(f);
    }

    for (let fi = 0; fi < flows.length; fi++) {
      const f = flows[fi];
      const group = laneGroups.get(JSON.stringify([f.from, f.to]));
      const lane = (group.indexOf(f) - (group.length - 1) / 2) * LANE;
      const rand = rng(hash(f.id));
      const count = Math.max(1, Math.min(60, f.count | 0 || 12));
      // 経路は範囲の中の点の組み合わせを最大 8 通りまでにする
      const variants = Math.min(count, 8);
      const from = endpointNodes(f.from, graph, variants, rand);
      const to = endpointNodes(f.to, graph, variants, rand);
      const color = colorOf(f);
      let made = 0;
      for (let a = 0; a < count; a++) {
        const o = from[a % from.length];
        let d = to[a % to.length];
        // 「どこから」と「どこへ」が同じ範囲のときは、範囲の中の別の点を終点にする。
        // 100m 以上離れた点を先に探し、無ければ始点と違う点を使う
        if (f.from === f.to) {
          const far = (n, min) => n !== o && Math.hypot(graph.x[n] - graph.x[o], graph.y[n] - graph.y[o]) >= min;
          d = to.find((n) => far(n, 100)) ?? to.find((n) => far(n, 0)) ?? d;
        }
        const rk = `${o}-${d}`;
        if (!routes.has(rk)) routes.set(rk, graph.route(o, d));
        const nodes = routes.get(rk);
        if (!nodes) continue;
        const pk = `${rk}:${lane}`;
        if (!paths.has(pk)) paths.set(pk, buildPath(nodes, graph, terrain, lane));
        const path = paths.get(pk);
        if (!path) continue;
        const speed = 170 + rand() * 110;
        agents.push({ flow: fi, path, speed, phase: rand() * (path.total + TRAIL) * 2, color, head: new THREE.Vector3(), visible: undefined });
        made++;
      }
      if (made === 0) failed.push(f.id);
      await new Promise((r) => setTimeout(r));
      if (id !== this.build_id) return failed;
    }

    let nv = 0, ni = 0;
    for (const a of agents) { nv += a.path.n * 2; ni += (a.path.n - 1) * 6; }
    const pos = new Float32Array(nv * 3), tan = new Float32Array(nv * 3), side = new Float32Array(nv);
    const dist = new Float32Array(nv), ag = new Float32Array(nv * 4), col = new Float32Array(nv * 3);
    const aidx = new Float32Array(nv);
    let agentNo = 0;
    const idx = new Uint32Array(ni);
    let v = 0, ii = 0;
    for (const a of agents) {
      const p = a.path;
      for (let i = 0; i < p.n; i++) {
        for (const s of [-1, 1]) {
          pos.set(p.pts.subarray(i * 3, i * 3 + 3), v * 3);
          tan.set(p.tan.subarray(i * 3, i * 3 + 3), v * 3);
          side[v] = s;
          dist[v] = p.dist[i];
          ag.set([a.phase, a.speed, p.total, a.flow], v * 4);
          col.set([a.color.r, a.color.g, a.color.b], v * 3);
          aidx[v] = agentNo;
          v++;
        }
        if (i > 0) {
          const b = v - 4;
          idx.set([b, b + 1, b + 2, b + 2, b + 1, b + 3], ii);
          ii += 6;
        }
      }
      agentNo++;
    }

    this.clear();
    this.flows = flows;
    this.agents = agents;
    if (agents.length === 0) return failed;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aTan', new THREE.BufferAttribute(tan, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    geo.setAttribute('aDist', new THREE.BufferAttribute(dist, 1));
    geo.setAttribute('aAgent', new THREE.BufferAttribute(ag, 4));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aIdx', new THREE.BufferAttribute(aidx, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // 線と点が重なった所は、足し合わせずに、いちばん明るいものの明るさにする。
    // 同じ道路を多くの点が通っても、1 本の線より明るくならない
    const blend = {
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthWrite: false,
      uniforms: this.uniforms,
    };
    this.ribbon = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ ...blend, vertexShader: RIBBON_VERT, fragmentShader: RIBBON_FRAG, side: THREE.DoubleSide })
    );
    this.ribbon.frustumCulled = false;
    this.scene.add(this.ribbon);

    const hg = new THREE.BufferGeometry();
    const hc = new Float32Array(agents.length * 3);
    const hf = new Float32Array(agents.length);
    agents.forEach((a, i) => {
      hc.set([a.color.r, a.color.g, a.color.b], i * 3);
      hf[i] = a.flow;
      a.index = i;
    });
    hg.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(agents.length).fill(1), 1));
    hg.setAttribute('aIndex', new THREE.BufferAttribute(Float32Array.from(agents, (_, i) => i), 1));
    hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(agents.length * 3), 3));
    hg.setAttribute('aColor', new THREE.BufferAttribute(hc, 3));
    hg.setAttribute('aFlow', new THREE.BufferAttribute(hf, 1));
    this.heads = new THREE.Points(hg, new THREE.ShaderMaterial({ ...blend, vertexShader: HEAD_VERT, fragmentShader: HEAD_FRAG }));
    this.heads.frustumCulled = false;
    this.scene.add(this.heads);
    return failed;
  }

  // 時刻 time に、点が往復のどこにいるかを返す。
  // back: 帰りかどうか。moving: 動いているか（到着して次の出発を待つ間は false）。
  // pos: 経路の上の位置（どこから側が 0）。left: 到着までの秒数
  legState(a, time) {
    const leg = a.path.total + TRAIL;
    const u = (time * a.speed + a.phase) % (leg * 2);
    const back = u >= leg;
    const s = back ? u - leg : u;
    const moving = s <= a.path.total;
    return { back, moving, pos: back ? a.path.total - s : s, left: moving ? (a.path.total - s) / a.speed : 0 };
  }

  // 解説を付けた点 agent を、終点に着いたらそこで止めて出し続けるようにする。
  // 点ごとの状態は agent.hold に持つ。
  //   pos: 終点に着いた時点の位置。着くまでは null
  //   fade: 消している途中の濃さ（1 → 0）。消していないときは -1
  //   wait: 消した後。次の出発までは出さない
  hold(agent) {
    // 前に止めていた点がまだ出ていれば、短い時間で消す
    if (this.held && this.held !== agent) this.release(0.3);
    this.held = agent;
    if (!agent.hold) agent.hold = { pos: null, fade: -1, fadeSec: 0, wait: false, saw: false };
  }

  // 止めていた点を、sec 秒かけて終点で消す。その点は次の出発から普通の動きに戻る。
  // まだ終点に着いていなければ、そのまま普通の動きを続ける
  release(sec) {
    const agent = this.held;
    this.held = null;
    const h = agent?.hold;
    if (!h) return;
    if (!h.pos) agent.hold = null;
    else if (h.fade < 0 && !h.wait) {
      h.fade = 1;
      h.fadeSec = Math.max(sec, 0.01);
    }
  }

  update(time) {
    const dt = Math.max(0, time - (this.lastTime ?? time));
    this.lastTime = time;
    this.uniforms.uTime.value = time;
    if (!this.heads) return;
    const attr = this.heads.geometry.attributes.position;
    const arr = attr.array;
    const alpha = this.heads.geometry.attributes.aAlpha;
    const mute = [];
    this.agents.forEach((a, i) => {
      const p = a.path;
      const st = this.legState(a, time);
      const code = (st.back ? 2 : 0) + (st.moving ? 0 : 1);
      // 出発と到着を知らせる。onEvent(flows の番号, 光らせる側 'from' または 'to')
      // 0: 行きの出発、1: 行きの到着、2: 帰りの出発、3: 帰りの到着
      if (a.code !== undefined && a.code !== code) this.onEvent?.(a.flow, code === 0 || code === 3 ? 'from' : 'to');
      a.code = code;
      let h = a.hold;
      if (h) {
        // 終点に着いた時点の位置を覚える。行きなら経路の最後、帰りなら最初の点
        if (!h.pos && !st.moving) h.pos = Array.from(p.pts.subarray(st.back ? 0 : (p.n - 1) * 3, st.back ? 3 : p.n * 3));
        if (h.fade >= 0) {
          h.fade -= dt / h.fadeSec;
          if (h.fade <= 0) {
            h.fade = -1;
            h.wait = true;
            alpha.array[i] = 1;
            alpha.needsUpdate = true;
          }
        }
        if (h.wait) {
          // 消した後。次の出発までは、点も尾も出さない
          if (!st.moving) h.saw = true;
          else if (h.saw) a.hold = h = null;
          if (h) {
            if (st.moving) mute.push(i);
            a.visible = false;
            arr[i * 3 + 1] = -1e6;
            return;
          }
        } else if (h.pos) {
          // 終点で止めて出し続ける。次の片道が始まっても、その尾は出さない
          if (st.moving) mute.push(i);
          arr.set(h.pos, i * 3);
          a.head.fromArray(arr, i * 3);
          a.visible = true;
          alpha.array[i] = h.fade >= 0 ? Math.max(0, h.fade) : 1;
          alpha.needsUpdate = true;
          return;
        }
      }
      a.visible = st.moving;
      if (!a.visible) {
        arr[i * 3 + 1] = -1e6;
        return;
      }
      const s = st.pos;
      let lo = 0, hi = p.n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (p.dist[mid] <= s) lo = mid;
        else hi = mid;
      }
      const t = (s - p.dist[lo]) / (p.dist[hi] - p.dist[lo] || 1);
      for (let k = 0; k < 3; k++) arr[i * 3 + k] = p.pts[lo * 3 + k] + (p.pts[hi * 3 + k] - p.pts[lo * 3 + k]) * t;
      a.head.fromArray(arr, i * 3);
    });
    attr.needsUpdate = true;
    this.uniforms.uMute.value.set(mute[0] ?? -1, mute[1] ?? -1, mute[2] ?? -1, mute[3] ?? -1);
  }

  // 解説の文字を付ける点を選ぶ。到着までの時間がいちばん長いもの
  agentFor(flowIndex) {
    let best = null;
    let bestT = -1;
    const time = this.uniforms.uTime.value;
    for (const a of this.agents) {
      if (a.flow !== flowIndex) continue;
      const left = this.legState(a, time).left;
      if (left > bestT) {
        bestT = left;
        best = a;
      }
    }
    return best;
  }

  // agent: 解説を付けた点。無ければ、どの点も大きくしない
  setSelected(flowIndex, agent) {
    this.uniforms.uSel.value = flowIndex;
    this.uniforms.uFocus.value = agent ? agent.index : -1;
  }

  // 画面上の位置 (px, py) の近くにある移動を、近い順に返す。戻り値は flows の番号の配列
  pick(px, py, camera, width, height) {
    const best = new Map();
    const v = new THREE.Vector3();
    const toScreen = (x, y, z) => {
      v.set(x, y, z).project(camera);
      if (v.z > 1 || v.z < -1) return null;
      return [(v.x * 0.5 + 0.5) * width, (-v.y * 0.5 + 0.5) * height];
    };
    const note = (flow, d) => {
      if (d < (best.get(flow) ?? Infinity)) best.set(flow, d);
    };
    const seen = new Set();
    for (const a of this.agents) {
      if (a.visible) {
        const s = toScreen(a.head.x, a.head.y, a.head.z);
        if (s) {
          const d = Math.hypot(s[0] - px, s[1] - py);
          if (d < 18) note(a.flow, d * 0.5);
        }
      }
      const key = `${a.flow}:${a.path.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = a.path;
      let prev = null;
      for (let i = 0; i < p.n; i += 3) {
        const j = Math.min(i, p.n - 1);
        const s = toScreen(p.pts[j * 3], p.pts[j * 3 + 1], p.pts[j * 3 + 2]);
        if (s && prev) {
          const dx = s[0] - prev[0], dy = s[1] - prev[1];
          const l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((px - prev[0]) * dx + (py - prev[1]) * dy) / l2));
          const d = Math.hypot(prev[0] + dx * t - px, prev[1] + dy * t - py);
          if (d < 9) note(a.flow, d);
        }
        prev = s;
      }
    }
    return [...best.entries()].sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  }
}
