// 登録した地点・範囲を地図に出す。出発・到着のときに光らせ、名前を出す。
import * as THREE from 'three';
import { EXAG } from './terrain.js';

const BASE_GLOW = 0.06;
// 光の壁が重なった所は、足し合わせずに、いちばん明るいものの明るさにする
const MAX_BLEND = { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };

const VERT = /* glsl */ `
varying float vV;
void main() {
  vV = uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uGlow;
varying float vV;
void main() {
  // 負の数の pow は値が壊れ、画面全体が黒くなるので、0〜1 に収める
  float a = pow(clamp(1.0 - vV, 0.0, 1.0), 2.2) * uGlow;
  gl_FragColor = vec4(uColor * a * 0.14, 1.0);
}`;

export function placeCenter(place) {
  if (place.type === 'point') return [place.x, place.y];
  let cx = 0, cy = 0;
  for (const [x, y] of place.polygon) { cx += x / place.polygon.length; cy += y / place.polygon.length; }
  return [cx, cy];
}

// 戻り値: { group, anchor（名前を出す位置）, setGlow(0〜1) }
export function makePlaceMarker(place, terrain, color = '#d6e9ff') {
  const group = new THREE.Group();
  const uniforms = { uColor: { value: new THREE.Color(color) }, uGlow: { value: 1 } };
  const wallMat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms,
    transparent: true, ...MAX_BLEND, depthWrite: false, side: THREE.DoubleSide,
  });
  const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const [cx, cy] = placeCenter(place);
  const ground = (x, y) => terrain.heightAt(x, y) * EXAG;
  let top;

  if (place.type === 'point') {
    const h = 260;
    const base = ground(cx, cy);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(42, 42, h, 40, 1, true), wallMat);
    wall.position.set(cx, base + h / 2 + 2, -cy);
    group.add(wall);
    const pts = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const x = cx + 42 * Math.cos(a), y = cy + 42 * Math.sin(a);
      pts.push(new THREE.Vector3(x, ground(x, y) + 5, -y));
    }
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    top = base + h;
  } else {
    const h = 170;
    const ring = [];
    const poly = place.polygon;
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % poly.length];
      const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 15));
      for (let j = 0; j < parts; j++) ring.push([ax + ((bx - ax) * j) / parts, ay + ((by - ay) * j) / parts]);
    }
    ring.push(ring[0]);
    const pos = [], uv = [], idx = [], pts = [];
    ring.forEach(([x, y], i) => {
      const g = ground(x, y);
      pos.push(x, g + 3, -y, x, g + 3 + h, -y);
      uv.push(0, 0, 0, 1);
      pts.push(new THREE.Vector3(x, g + 5, -y));
      if (i > 0) { const b = i * 2 - 2; idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    group.add(new THREE.Mesh(geo, wallMat));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    top = ground(cx, cy) + h;
  }
  return {
    group,
    anchor: new THREE.Vector3(cx, top + 40, -cy),
    setGlow(v) {
      uniforms.uGlow.value = v;
      lineMat.opacity = Math.min(1, v) * 0.5;
    },
    dispose() {
      group.traverse((o) => o.geometry?.dispose());
      wallMat.dispose();
      lineMat.dispose();
    },
  };
}

export class PlaceLayer {
  constructor(scene, terrain, labelRoot) {
    this.scene = scene;
    this.terrain = terrain;
    this.labelRoot = labelRoot;
    this.items = new Map();
    this.held = new Set();
  }

  set(places) {
    for (const it of this.items.values()) {
      this.scene.remove(it.marker.group);
      it.marker.dispose();
      it.label.remove();
    }
    this.items.clear();
    for (const p of places) {
      const marker = makePlaceMarker(p, this.terrain);
      this.scene.add(marker.group);
      const label = document.createElement('div');
      label.className = 'place-label';
      label.textContent = p.name || '';
      this.labelRoot.append(label);
      this.items.set(p.id, { marker, label, glow: 0, show: 0, hasName: !!p.name, w: 0 });
    }
  }

  // 出発・到着のとき。地点・範囲を光らせ、名前を出す
  flash(id) {
    const it = this.items.get(id);
    if (!it) return;
    it.glow = 1;
    it.show = 2.6;
  }

  // 解説を出している間、その移動の発着点を光らせたままにする
  hold(ids) {
    this.held = new Set(ids);
  }

  update(dt, camera, width, height) {
    const v = new THREE.Vector3();
    const visible = [];
    for (const [id, it] of this.items) {
      const held = this.held.has(id);
      it.glow = held ? Math.max(0.5, it.glow * Math.exp(-dt / 0.55)) : it.glow * Math.exp(-dt / 0.55);
      it.show = held ? 1.2 : Math.max(0, it.show - dt);
      it.marker.setGlow(BASE_GLOW + (1 - BASE_GLOW) * it.glow);
      const op = Math.min(1, it.show / 0.9);
      if (!it.hasName || op <= 0.01) {
        it.label.style.opacity = 0;
        continue;
      }
      v.copy(it.marker.anchor).project(camera);
      if (v.z > 1 || v.z < -1) {
        it.label.style.opacity = 0;
        continue;
      }
      if (!it.w) it.w = it.label.offsetWidth;
      visible.push({ it, op, x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height });
    }
    // 名前どうしが重なる場合は、強く光っている方だけを出す
    // 画面の上の名称とボタン（#top）に重なる位置の名前は出さない
    const topLimit = (document.getElementById('top')?.getBoundingClientRect().bottom ?? 0) + 26;
    visible.sort((a, b) => b.op - a.op);
    const placed = [];
    for (const c of visible) {
      const hit = c.y < topLimit || placed.some((p) => Math.abs(p.x - c.x) < (p.it.w + c.it.w) / 2 + 8 && Math.abs(p.y - c.y) < 26);
      c.it.label.style.opacity = hit ? 0 : c.op;
      if (hit) continue;
      placed.push(c);
      c.it.label.style.transform = `translate(${Math.round(c.x)}px, ${Math.round(c.y)}px) translate(-50%, -100%)`;
      c.it.label.style.filter = `blur(${((1 - c.op) * 6).toFixed(1)}px)`;
    }
  }
}
