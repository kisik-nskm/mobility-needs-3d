import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadTerrain, buildTerrainMesh, buildRoadLines, rayToGround, getJson, EXAG } from './terrain.js';
import { buildGraph } from './graph.js';
import { FlowLayer } from './flows.js';
import { PlaceLayer } from './places.js';
import { Callout } from './overlay.js';

const $ = (id) => document.getElementById(id);

const ALL = `全て`;
// light は 東・上・南 の向き。最後の 1 つは、朝・日中・夜の移動をすべて動かす表示
const PERIODS = [
  { key: `朝`, bg: '#140e1b', low: '#1c1525', high: '#b06e58', contour: '#ffb47d', sea: '#131a31', road: '#ffc9a0', roadOp: 0.34, light: [0.85, 0.38, 0.1] },
  { key: `日中`, bg: '#081520', low: '#0e2831', high: '#68b0a8', contour: '#b6fff4', sea: '#0a2136', road: '#bfefff', roadOp: 0.3, light: [-0.2, 0.85, 0.45] },
  { key: `夜`, bg: '#020308', low: '#05081a', high: '#222963', contour: '#5f7dff', sea: '#03060f', road: '#ffd9a0', roadOp: 0.55, light: [-0.5, 0.6, 0.3] },
  { key: ALL, bg: '#05070f', low: '#0a1020', high: '#56698f', contour: '#e4ecff', sea: '#050a16', road: '#d5e2ff', roadOp: 0.4, light: [0.35, 0.8, 0.4] },
];
const CATEGORY_COLORS = ['#ff5d73', '#ffd166', '#4de1c1', '#5aa9ff', '#c58bff', '#ff9f43', '#9be564', '#ff7ad9'];
const CALLOUT_MS = 8000;
// 最初に開いたときの表示。朝・日中・夜のすべての移動を動かす
const START = PERIODS[3];

const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const pixelRatio = Math.min(window.devicePixelRatio, 2);
renderer.setPixelRatio(pixelRatio);
const scene = new THREE.Scene();
scene.background = new THREE.Color(START.bg);
const camera = new THREE.PerspectiveCamera(38, 1, 20, 80000);
camera.position.set(-2800, 5400, 9000);

const controls = new MapControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.45;
controls.minDistance = 250;
controls.maxDistance = 22000;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.25;
canvas.addEventListener('pointerdown', () => (controls.autoRotate = false), { once: true });

const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.55, 0.32));
composer.addPass(new OutputPass());

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const pal = {
  uLow: { value: new THREE.Color(START.low) },
  uHigh: { value: new THREE.Color(START.high) },
  uContour: { value: new THREE.Color(START.contour) },
  uSea: { value: new THREE.Color(START.sea) },
  uLight: { value: new THREE.Vector3(...START.light) },
};

const state = {
  terrain: null,
  layer: null,
  places: null,
  roadLines: null,
  data: { places: [], flows: [] },
  period: START.key,
  shown: [], // 表示中の移動。from と to を地点・範囲に置き換えたもの。layer に渡した順
  failed: new Set(),
  selected: null, // 解説を出している移動の id
  pickHandler: null,
  time: 0,
};
const callout = new Callout($('callout'));

function showMessage(text) {
  $('message').hidden = !text;
  $('message').textContent = text || '';
}

// 以前の形（移動ごとに地点・範囲を持つ）の trips.json を、地点・範囲を別に持つ形へ直す
export function normalize(data) {
  const places = [...(data.places || [])];
  const flows = (data.flows || []).map((f) => {
    const g = { ...f };
    for (const [end, nameKey] of [['from', 'fromName'], ['to', 'toName']]) {
      if (typeof g[end] === 'object' && g[end]) {
        const key = JSON.stringify(g[end]);
        let p = places.find((q) => q.key === key);
        if (!p) {
          p = { id: `p-${places.length + 1}-${Date.now().toString(36)}`, name: g[nameKey] || '', ...g[end], key };
          places.push(p);
        }
        g[end] = p.id;
      }
      delete g[nameKey];
    }
    return g;
  });
  return { places: places.map(({ key, ...p }) => p), flows };
}

// plain が true の移動は「解説なしのルート」。動きは出すが、移動ニーズとしては扱わない。
// 左の一覧、目的カテゴリの凡例、解説、Movie mode には出さない
const PLAIN_COLOR = '#aebfdc';
const needs = () => state.shown.filter((f) => !f.plain);

function categories() {
  return [...new Set(state.data.flows.filter((f) => !f.plain).map((f) => f.category || ''))].sort();
}
function cssColorOf(flow) {
  if (flow.plain) return PLAIN_COLOR;
  const i = categories().indexOf(flow.category || '');
  return CATEGORY_COLORS[i % CATEGORY_COLORS.length];
}
const nameOf = (p) => p.name || '（名前なし）';

// ---- 朝・日中・夜・全ての切り替え ----
const periodButtons = PERIODS.map((p) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = p.key;
  b.addEventListener('click', () => setPeriod(p.key));
  $('periods').append(b);
  return b;
});

async function setPeriod(key) {
  state.period = key;
  periodButtons.forEach((b, i) => b.classList.toggle('on', PERIODS[i].key === key));
  await rebuild();
}

async function rebuild() {
  if (!state.layer) return;
  hideCallout();
  // 表示する移動が変わるので、Movie mode の順番を作り直す
  movie.queue = [];
  movie.pending = -1;
  if (movie.on) {
    movie.phase = 'wide';
    movie.agent = null;
  }
  const byId = new Map(state.data.places.map((p) => [p.id, p]));
  state.shown = state.data.flows
    .filter((f) => (state.period === ALL || f.period === state.period) && byId.has(f.from) && byId.has(f.to))
    .map((f) => ({ ...f, from: byId.get(f.from), to: byId.get(f.to) }))
    // 解説なしのルートを後ろへ並べる。左の一覧の行の番号と state.shown の番号がそろう
    .sort((a, b) => (a.plain ? 1 : 0) - (b.plain ? 1 : 0));
  const used = new Set(state.shown.flatMap((f) => [f.from, f.to]));
  state.places.set([...used]);
  renderList();
  renderLegend();
  const failed = await state.layer.build(state.shown, (f) => new THREE.Color(cssColorOf(f)));
  state.failed = new Set(failed);
  renderList();
}

// ---- 左の一覧と、目的カテゴリの凡例 ----
function odText(f) {
  return `${nameOf(f.from)} ↔ ${nameOf(f.to)}`;
}

function renderList() {
  const list = needs();
  $('list-title').textContent = state.period === ALL ? `${ALL}の移動 ${list.length}` : `${state.period}の移動 ${list.length}`;
  const ul = $('list-items');
  ul.replaceChildren();
  $('list-empty').hidden = list.length > 0;
  for (const f of list) {
    const li = document.createElement('li');
    li.classList.toggle('on', f.id === state.selected);
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.color = cssColorOf(f);
    const od = document.createElement('span');
    od.className = 'od';
    od.textContent = odText(f);
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = [state.period === ALL ? f.period : '', f.who, f.category].filter(Boolean).join(' ／ ');
    li.append(dot, od, who);
    if (state.failed.has(f.id)) {
      const w = document.createElement('span');
      w.className = 'warn';
      w.textContent = '道路上の経路が見つかりません';
      li.append(w);
    }
    li.addEventListener('click', () => (f.id === state.selected ? callout.dismiss() : showFlow(state.shown.indexOf(f))));
    ul.append(li);
  }
}

function renderLegend() {
  const names = [...new Set(needs().map((f) => f.category || ''))].sort();
  const el = $('legend');
  el.hidden = names.length === 0;
  el.replaceChildren();
  for (const n of names) {
    const item = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.color = cssColorOf({ category: n });
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = n || '（目的カテゴリなし）';
    item.append(dot, name);
    el.append(item);
  }
}

// ---- 解説 ----
function markSelected(id, agent) {
  state.selected = id;
  const idx = state.shown.findIndex((f) => f.id === id);
  state.layer?.setSelected(idx, agent);
  [...$('list-items').children].forEach((li, i) => li.classList.toggle('on', i === idx));
  const f = state.shown[idx];
  state.places?.hold(f ? [f.from.id, f.to.id] : []);
}

function hideCallout() {
  callout.clear();
  state.layer?.release(0);
  $('chooser').hidden = true;
  markSelected(null);
}

// 移動の解説を、動いている点に付けて出す。CALLOUT_MS ミリ秒で消える。戻り値は解説を付けた点
function showFlow(index, onDone, useAgent) {
  const f = state.shown[index];
  const agent = useAgent || state.layer.agentFor(index);
  if (!f || !agent || f.plain) return null;
  $('chooser').hidden = true;
  markSelected(f.id, agent);
  callout.show(
    [
      ['c-kicker', [f.period, f.category].filter(Boolean).join('  ／  ')],
      ['c-who', f.who],
      ['c-route', odText(f)],
      ['c-detail', f.detail],
      ['c-scene', f.scene],
    ],
    cssColorOf(f),
    () => agent.head,
    CALLOUT_MS,
    () => {
      markSelected(null);
      onDone?.();
    }
  );
  // 解説を付けた点が途中で終点に着いたら、そこで止めて出し続ける。
  // 解説が消え始めるのと同時に、その点も終点で消す
  state.layer.hold(agent);
  callout.onOut = () => state.layer.release(0.8);
  return agent;
}

// クリックした位置に複数の移動がある場合に、どれの解説を出すかを選ぶ一覧
function showChoices(indices, x, y) {
  hideCallout();
  const el = $('chooser');
  const p = document.createElement('p');
  p.textContent = `クリックした位置に ${indices.length} 件の移動があります。解説を見る移動を選んでください。`;
  const ul = document.createElement('ul');
  for (const i of indices) {
    const f = state.shown[i];
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.color = cssColorOf(f);
    const small = document.createElement('small');
    small.textContent = [state.period === ALL ? f.period : '', f.who, f.category, f.detail].filter(Boolean).join(' ／ ');
    li.append(dot, odText(f), small);
    li.addEventListener('click', () => showFlow(i));
    ul.append(li);
  }
  el.replaceChildren(p, ul);
  el.hidden = false;
  el.style.left = `${Math.min(x + 14, window.innerWidth - 340)}px`;
  el.style.top = `${Math.min(y + 14, window.innerHeight - el.offsetHeight - 20)}px`;
}

function groundFromEvent(ev) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, camera);
  return rayToGround(rc.ray, state.terrain);
}

let down = null;
canvas.addEventListener('pointerdown', (ev) => (down = ev.button === 0 ? [ev.clientX, ev.clientY] : null));
canvas.addEventListener('pointerup', (ev) => {
  if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5 || !state.layer || movie.on) return;
  if (state.pickHandler) {
    state.pickHandler(groundFromEvent(ev));
    return;
  }
  const r = canvas.getBoundingClientRect();
  // 解説なしのルートは、クリックしても解説を出さない
  const hits = state.layer.pick(ev.clientX - r.left, ev.clientY - r.top, camera, r.width, r.height).filter((i) => !state.shown[i].plain);
  if (hits.length === 0) {
    $('chooser').hidden = true;
    callout.dismiss();
  } else if (hits.length === 1) showFlow(hits[0]);
  else showChoices(hits, ev.clientX, ev.clientY);
});

// ---- Movie mode ----
// 全体を回りながら見る → どれかの移動に近づいて解説を出す → 離れる、を繰り返す
const movie = {
  on: false,
  phase: 'wide',
  until: 0,
  agent: null,
  target: new THREE.Vector3(),
  radius: 9000,
  phi: 1.0,
  theta: 0,
  queue: [], // これから見せる移動の id
  lastId: null,
  pending: -1, // 次の番の移動。state.shown の番号
  pendingSince: 0,
};
const WIDE_S = 12;
const APPROACH_S = 2.6;
// 次の番の移動に、近づいてよい点が出るのを待つ、いちばん長い秒数
const WAIT_S = 20;

// 次に見せる移動を返す。全件をランダムな順に並べ、1 件ずつ順に出す。
// 全件を出し終えたら並べ直す。戻り値は state.shown の番号。無ければ -1
function nextMovieFlow() {
  if (movie.queue.length === 0) {
    const ids = needs().filter((f) => !state.failed.has(f.id)).map((f) => f.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    // 並べ直した直後に、直前と同じ移動が続かないようにする
    if (ids.length > 1 && ids[ids.length - 1] === movie.lastId) [ids[0], ids[ids.length - 1]] = [ids[ids.length - 1], ids[0]];
    movie.queue = ids;
  }
  if (movie.queue.length === 0) return -1;
  movie.lastId = movie.queue.pop();
  return state.shown.findIndex((f) => f.id === movie.lastId);
}

// 近づいてよい点を返す。出発した直後（片道の 9 割以上が残っている）の点か、
// 近づく時間と解説の時間のあいだ走り続けられる点。無ければ null
function movieAgent(index) {
  const agent = state.layer.agentFor(index);
  if (!agent) return null;
  const left = state.layer.legState(agent, state.time).left;
  const oneWay = agent.path.total / agent.speed;
  return left >= Math.min(APPROACH_S + CALLOUT_MS / 1000, oneWay * 0.9) ? agent : null;
}

function setMovie(on) {
  movie.on = on;
  document.body.classList.toggle('movie', on);
  $('movie').classList.toggle('on', on);
  $('movie').setAttribute('aria-checked', String(on));
  hideCallout();
  if (on) {
    controls.enabled = false;
    controls.autoRotate = false;
    const off = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    movie.target.copy(controls.target);
    movie.radius = sph.radius;
    movie.phi = sph.phi;
    movie.theta = sph.theta;
    movie.phase = 'wide';
    movie.until = state.time + 5;
    movie.agent = null;
    movie.pending = -1;
  } else {
    controls.target.copy(movie.target);
    controls.enabled = true;
    controls.update();
  }
}
$('movie').addEventListener('click', () => setMovie(!movie.on));

// ---- 北を上にする ----
// 見ている場所、距離、傾きはそのままで、向きだけを 0.6 秒かけて北が上になるように回す
const north = { from: 0, t: -1 };
const northSph = new THREE.Spherical();
const northOff = new THREE.Vector3();
$('north').addEventListener('click', () => {
  if (movie.on) setMovie(false);
  controls.autoRotate = false;
  northSph.setFromVector3(northOff.copy(camera.position).sub(controls.target));
  north.from = northSph.theta;
  north.t = 0;
});
// N のボタンの矢印を、画面の上での北の向きへ回す。北が上のときは真上を向く。
// 見ている場所と、そこから北へ 300m の場所を画面に写し、その 2 点を結ぶ向きを使う。
// 地図を傾けて見ているときも、画面に見えている北の向きと合う
const compassA = new THREE.Vector3();
const compassB = new THREE.Vector3();
const compassEl = $('north').querySelector('.n-arrow');
let compassDeg = null;
function updateCompass() {
  const t = movie.on ? movie.target : controls.target;
  compassA.copy(t).project(camera);
  compassB.set(t.x, t.y, t.z - 300).project(camera);
  const dx = (compassB.x - compassA.x) * window.innerWidth;
  const dy = (compassB.y - compassA.y) * window.innerHeight;
  if (dx === 0 && dy === 0) return;
  const deg = Math.round((Math.atan2(dx, dy) * 180) / Math.PI);
  if (deg === compassDeg) return;
  compassDeg = deg;
  compassEl.style.transform = `rotate(${deg}deg)`;
}

function updateNorth(dt) {
  if (north.t < 0) return;
  north.t = Math.min(1, north.t + dt / 0.6);
  const e = 1 - (1 - north.t) ** 3;
  northSph.setFromVector3(northOff.copy(camera.position).sub(controls.target));
  northSph.theta = north.from * (1 - e);
  camera.position.copy(controls.target).add(northOff.setFromSpherical(northSph));
  if (north.t >= 1) north.t = -1;
}

const want = new THREE.Vector3();
function updateMovie(dt) {
  const t = state.time;
  let radius, phi, spin;
  if (movie.phase === 'wide') {
    want.set(600 * Math.sin(t * 0.05), 0, 500 * Math.cos(t * 0.04));
    radius = 9200 + 1900 * Math.sin(t * 0.09);
    phi = 0.92 + 0.3 * Math.sin(t * 0.065);
    spin = 0.07;
    if (t > movie.until && needs().length > 0 && state.layer.agents.length > 0) {
      if (movie.pending < 0) {
        movie.pending = nextMovieFlow();
        movie.pendingSince = t;
      }
      // 近づいてよい点が出るまで待つ。WAIT_S 秒待っても出なければ、到着までがいちばん長い点にする
      let agent = movie.pending < 0 ? null : movieAgent(movie.pending);
      if (!agent && movie.pending >= 0 && t - movie.pendingSince > WAIT_S) agent = state.layer.agentFor(movie.pending);
      if (agent) {
        movie.agent = agent;
        movie.index = movie.pending;
        movie.pending = -1;
        movie.phase = 'approach';
        movie.until = t + APPROACH_S;
        state.layer.hold(agent);
      } else movie.until = t + 0.3;
    }
  } else {
    // 解説を付けた点が終点に着いたら、点はそこで止まる（src/flows.js の hold）
    want.copy(movie.agent.head);
    radius = 1500 + 250 * Math.sin(t * 0.3);
    phi = 1.08 + 0.1 * Math.sin(t * 0.21);
    spin = 0.13;
    if (movie.phase === 'approach' && t > movie.until) {
      movie.phase = 'focus';
      const shown = showFlow(movie.index, () => {
        if (!movie.on) return;
        movie.phase = 'wide';
        movie.until = state.time + WIDE_S;
      }, movie.agent);
      if (!shown) {
        movie.phase = 'wide';
        movie.until = t + 2;
      }
    }
  }
  const k = 1 - Math.exp(-dt * 0.9);
  movie.target.lerp(want, k);
  movie.radius += (radius - movie.radius) * k;
  movie.phi += (phi - movie.phi) * k;
  movie.theta += dt * spin;
  const s = Math.sin(movie.phi) * movie.radius;
  camera.position.set(movie.target.x + s * Math.sin(movie.theta), movie.target.y + Math.cos(movie.phi) * movie.radius, movie.target.z + s * Math.cos(movie.theta));
  camera.lookAt(movie.target);
}

// ---- 毎フレーム ----
const tmp = new THREE.Color();
const tmpV = new THREE.Vector3();
const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  tick();
}
function tick() {
  const dt = Math.min(clock.getDelta(), 0.1);
  state.time += dt;
  const p = PERIODS.find((q) => q.key === state.period);
  const k = 1 - Math.exp(-dt * 3.5);
  scene.background.lerp(tmp.set(p.bg), k);
  pal.uLow.value.lerp(tmp.set(p.low), k);
  pal.uHigh.value.lerp(tmp.set(p.high), k);
  pal.uContour.value.lerp(tmp.set(p.contour), k);
  pal.uSea.value.lerp(tmp.set(p.sea), k);
  pal.uLight.value.lerp(tmpV.set(...p.light), k);
  if (state.roadLines) {
    state.roadLines.material.color.lerp(tmp.set(p.road), k);
    state.roadLines.material.opacity += (p.roadOp - state.roadLines.material.opacity) * k;
  }
  state.layer?.update(state.time);
  if (movie.on && state.layer) updateMovie(dt);
  else {
    updateNorth(dt);
    controls.update();
  }
  composer.render();
  updateCompass();
  state.places?.update(dt, camera, window.innerWidth, window.innerHeight);
  callout.update(camera, window.innerWidth, window.innerHeight);
}

async function init() {
  periodButtons.forEach((b, i) => b.classList.toggle('on', PERIODS[i] === START));
  $('exag').textContent = `高さは ${EXAG} 倍で表示`;
  frame();
  showMessage('読み込み中…');
  try {
    state.terrain = await loadTerrain();
  } catch (e) {
    console.error(e);
    showMessage('標高のデータ（data/terrain.json と data/terrain.bin）を読み込めませんでした。');
    return;
  }
  const roads = await getJson('data/roads.json');
  scene.add(buildTerrainMesh(state.terrain, pal));
  state.roadLines = buildRoadLines(roads, state.terrain);
  scene.add(state.roadLines);
  state.places = new PlaceLayer(scene, state.terrain, $('place-labels'));
  state.layer = new FlowLayer(scene, state.terrain, buildGraph(roads), pixelRatio);
  state.layer.onEvent = (flowIndex, end) => {
    const f = state.shown[flowIndex];
    if (f) state.places.flash(end === 'from' ? f.from.id : f.to.id);
  };
  state.data = normalize(await getJson('data/trips.json'));
  showMessage('');
  await rebuild();
  // 最初は Movie mode を ON にする
  setMovie(true);

  // 登録画面は npm run dev のときだけ読み込む。公開するサイト（npm run build の出力）には入らない
  if (import.meta.env.DEV) {
    window.__area3d = { scene, camera, controls, state, movie, renderer, callout, tick };
    const { startEditor } = await import('./editor.js');
    startEditor({
      canvas,
      controls,
      scene,
      terrain: state.terrain,
      periods: PERIODS.filter((q) => q.key !== ALL).map((q) => q.key),
      groundFromEvent,
      getData: () => state.data,
      async setData(data) {
        state.data = data;
        await rebuild();
      },
      setPickHandler: (fn) => (state.pickHandler = fn),
      setPeriod,
      stopMovie: () => movie.on && setMovie(false),
    });
  }
}

init();
