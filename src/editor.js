// 登録画面。npm run dev のときだけ読み込まれる。公開するサイトには入らない。
// 先に地点・範囲を登録し、移動は登録済みの地点・範囲から選んで登録する。
// 「保存」で public/data/trips.json を書き換える。
import * as THREE from 'three';
import { EXAG } from './terrain.js';
import { makePlaceMarker } from './places.js';

const TEXT_FIELDS = [
  ['who', `移動する人`, 'input'],
  ['category', `目的カテゴリ`, 'input'],
  ['detail', `目的の内容`, 'textarea'],
  ['scene', `場面`, 'textarea'],
];
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const nameOf = (p) => p?.name || '（名前なし）';
const kindOf = (p) => (p.type === 'point' ? '地点' : '範囲');

export function startEditor(app) {
  const field = (k) => TEXT_FIELDS.find((f) => f[0] === k);
  const textField = ([k, label, tag]) => `<label>${label}</label><${tag} name="${k}"></${tag}>`;

  const root = document.createElement('aside');
  root.id = 'editor';
  root.className = 'panel';
  root.innerHTML = `
    <h2>登録<small>この画面は npm run dev のときだけ出ます</small><button type="button" data-act="close" aria-label="閉じる">×</button></h2>

    <h3>1. 地点・範囲</h3>
    <form class="f-place">
      <label>名前</label>
      <input name="name" />
      <label>地図</label>
      <div class="pick">
        <button type="button" data-mode="point">地点を選ぶ</button>
        <button type="button" data-mode="area">範囲をなぞる</button>
        <span></span>
      </div>
      <div class="row">
        <button type="submit" class="main">地点・範囲を追加</button>
        <button type="button" data-act="reset">入力を消す</button>
      </div>
    </form>
    <ul class="l-place"></ul>

    <h3>2. 移動</h3>
    <form class="f-flow">
      <label>種類</label>
      <label class="check"><input type="checkbox" name="plain" />解説なしのルート（動きだけを出す）</label>
      <label>時間帯</label>
      <select name="period">${app.periods.map((p) => `<option>${p}</option>`).join('')}</select>
      ${textField(field('who'))}
      ${textField(field('category'))}
      ${textField(field('detail'))}
      <label>どこから</label>
      <select name="from"></select>
      <label>どこへ</label>
      <select name="to"></select>
      ${textField(field('scene'))}
      <label>動かす数</label>
      <input name="count" type="number" min="1" max="60" value="12" />
      <div class="row">
        <button type="submit" class="main">移動を追加</button>
        <button type="button" data-act="reset">入力を消す</button>
      </div>
    </form>
    <ul class="l-flow"></ul>

    <div class="status"></div>
    <div class="row save">
      <button type="button" class="main" data-act="save">保存（public/data/trips.json）</button>
    </div>`;
  document.body.append(root);

  // 画面の上の「登録」ボタン。登録画面を開く・閉じる
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'edit-toggle';
  toggle.textContent = '登録';
  document.getElementById('tools').append(toggle);
  const setOpen = (open) => {
    root.hidden = !open;
    toggle.classList.toggle('on', open);
    if (open) app.stopMovie();
    else stopPicking();
  };
  toggle.addEventListener('click', () => setOpen(root.hidden));
  root.querySelector('[data-act=close]').addEventListener('click', () => setOpen(false));

  const placeForm = root.querySelector('.f-place');
  const flowForm = root.querySelector('.f-flow');
  const status = root.querySelector('.status');
  const placeDraft = { id: null, geo: null };
  let flowEditId = null;
  let draftMarker = null;
  let picking = null; // 'point' または 'area'
  let dirty = false;

  const say = (t) => (status.textContent = t);

  // ---- 地点・範囲の入力 ----
  function refreshPlaceDraft() {
    const g = placeDraft.geo;
    placeForm.querySelector('.pick span').textContent = !g ? '未選択' : g.type === 'point' ? '地点を選択済み' : `範囲を選択済み（${g.polygon.length} 点）`;
    if (draftMarker) {
      app.scene.remove(draftMarker.group);
      draftMarker.dispose();
    }
    draftMarker = g ? makePlaceMarker(g, app.terrain, '#ffffff') : null;
    if (draftMarker) app.scene.add(draftMarker.group);
    for (const b of placeForm.querySelectorAll('.pick button')) b.classList.toggle('on', picking === b.dataset.mode);
    placeForm.querySelector('[type=submit]').textContent = placeDraft.id ? '地点・範囲の変更を反映' : '地点・範囲を追加';
  }

  function stopPicking() {
    picking = null;
    app.setPickHandler(null);
    app.controls.enabled = true;
    document.body.classList.remove('picking');
    refreshPlaceDraft();
  }

  function startPicking(mode) {
    if (picking === mode) return stopPicking();
    app.stopMovie();
    picking = mode;
    document.body.classList.add('picking');
    if (mode === 'point') {
      app.controls.enabled = true;
      say('地図の上で、地点をクリックしてください。');
      app.setPickHandler((g) => {
        if (!g) return say('地形の外です。円の中をクリックしてください。');
        placeDraft.geo = { type: 'point', x: g.x, y: g.y };
        say('');
        stopPicking();
      });
    } else {
      // なぞっている間は、地図の移動と回転を止める
      app.controls.enabled = false;
      app.setPickHandler(() => {});
      say('地図の上で、マウスの左ボタンを押したまま範囲をなぞってください。');
    }
    refreshPlaceDraft();
  }
  for (const b of placeForm.querySelectorAll('.pick button')) b.addEventListener('click', () => startPicking(b.dataset.mode));

  // ---- 範囲をなぞる ----
  let lasso = null;
  let lassoLine = null;
  function drawLasso() {
    if (lassoLine) {
      app.scene.remove(lassoLine);
      lassoLine.geometry.dispose();
    }
    const pts = lasso.map(([x, y]) => new THREE.Vector3(x, app.terrain.heightAt(x, y) * EXAG + 8, -y));
    lassoLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ffffff' }));
    app.scene.add(lassoLine);
  }
  app.canvas.addEventListener('pointerdown', (ev) => {
    if (picking !== 'area' || ev.button !== 0) return;
    lasso = [];
    try {
      app.canvas.setPointerCapture(ev.pointerId);
    } catch {
      /* 取得できなくても続ける */
    }
  });
  app.canvas.addEventListener('pointermove', (ev) => {
    if (!lasso) return;
    const g = app.groundFromEvent(ev);
    if (!g) return;
    const last = lasso[lasso.length - 1];
    if (last && Math.hypot(g.x - last[0], g.y - last[1]) < 20) return;
    lasso.push([g.x, g.y]);
    drawLasso();
  });
  app.canvas.addEventListener('pointerup', () => {
    if (!lasso) return;
    const poly = lasso;
    lasso = null;
    if (lassoLine) app.scene.remove(lassoLine);
    lassoLine = null;
    if (poly.length < 3) return say('範囲が小さすぎます。もう一度なぞってください。');
    // 点が多いときは間引く
    const stepBy = Math.ceil(poly.length / 80);
    placeDraft.geo = { type: 'area', polygon: poly.filter((_, i) => i % stepBy === 0) };
    say('');
    stopPicking();
  });

  // ---- 一覧と選択肢 ----
  function button(text, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }

  function render() {
    const { places, flows } = app.getData();
    const byId = new Map(places.map((p) => [p.id, p]));

    const pl = root.querySelector('.l-place');
    pl.replaceChildren();
    for (const p of places) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `[${kindOf(p)}] ${nameOf(p)}`;
      li.append(
        name,
        button('編集', () => loadPlace(p)),
        button('削除', async () => {
          const users = flows.filter((f) => f.from === p.id || f.to === p.id).length;
          if (users > 0) return say(`「${nameOf(p)}」は ${users} 件の移動で使っているので削除できません。先に移動を削除してください。`);
          if (!confirm(`地点・範囲「${nameOf(p)}」を削除しますか。`)) return;
          await commit({ places: places.filter((x) => x.id !== p.id), flows });
        })
      );
      pl.append(li);
    }
    if (places.length === 0) pl.innerHTML = '<li><span>地点・範囲はまだありません</span></li>';

    for (const sel of [flowForm.from, flowForm.to]) {
      const keep = sel.value;
      sel.replaceChildren();
      for (const p of places) {
        const o = document.createElement('option');
        o.value = p.id;
        o.textContent = `[${kindOf(p)}] ${nameOf(p)}`;
        sel.append(o);
      }
      if (byId.has(keep)) sel.value = keep;
    }

    const fl = root.querySelector('.l-flow');
    fl.replaceChildren();
    for (const f of flows) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `[${f.period}] ${nameOf(byId.get(f.from))} ↔ ${nameOf(byId.get(f.to))}（${f.plain ? '解説なしのルート' : f.who || '—'}）`;
      li.append(
        name,
        button('編集', () => loadFlow(f)),
        button('削除', async () => {
          if (!confirm(`移動「${name.textContent}」を削除しますか。`)) return;
          await commit({ places, flows: flows.filter((x) => x.id !== f.id) });
        })
      );
      fl.append(li);
    }
    if (flows.length === 0) fl.innerHTML = '<li><span>移動はまだありません</span></li>';
  }

  async function commit(data) {
    dirty = true;
    await app.setData(data);
    render();
    say('一覧を変更しました。「保存」を押すまで public/data/trips.json は変わりません。');
  }

  // ---- 地点・範囲の登録 ----
  function resetPlace() {
    placeForm.reset();
    placeDraft.id = placeDraft.geo = null;
    refreshPlaceDraft();
  }
  function loadPlace(p) {
    stopPicking();
    const { id, name, ...geo } = p;
    placeForm.name.value = name || '';
    placeDraft.id = id;
    placeDraft.geo = geo;
    refreshPlaceDraft();
    say(`「${nameOf(p)}」を編集中です。名前を変えるか、地図で選び直して「地点・範囲の変更を反映」を押してください。`);
  }
  placeForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = placeForm.name.value.trim();
    if (!name) return say('地点・範囲の「名前」を入力してください。');
    if (!placeDraft.geo) return say('「地点を選ぶ」か「範囲をなぞる」で、地図の上の場所を選んでください。');
    const { places, flows } = app.getData();
    const p = { id: placeDraft.id || newId('p'), name, ...placeDraft.geo };
    const next = places.some((x) => x.id === p.id) ? places.map((x) => (x.id === p.id ? p : x)) : [...places, p];
    resetPlace();
    await commit({ places: next, flows });
  });
  placeForm.querySelector('[data-act=reset]').addEventListener('click', () => {
    stopPicking();
    resetPlace();
    say('');
  });

  // ---- 移動の登録 ----
  function resetFlow() {
    flowForm.reset();
    syncPlain();
    flowEditId = null;
    flowForm.querySelector('[type=submit]').textContent = '移動を追加';
  }
  // 「解説なしのルート」にチェックがある間は、解説の項目を入力できなくする
  function syncPlain() {
    for (const [k] of TEXT_FIELDS) flowForm[k].disabled = flowForm.plain.checked;
  }
  flowForm.plain.addEventListener('change', syncPlain);

  function loadFlow(f) {
    flowForm.period.value = f.period;
    flowForm.plain.checked = !!f.plain;
    syncPlain();
    for (const [k] of TEXT_FIELDS) flowForm[k].value = f[k] || '';
    flowForm.from.value = f.from;
    flowForm.to.value = f.to;
    flowForm.count.value = f.count || 12;
    flowEditId = f.id;
    flowForm.querySelector('[type=submit]').textContent = '移動の変更を反映';
    app.setPeriod(f.period);
  }
  flowForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const { places, flows } = app.getData();
    if (!flowForm.from.value || !flowForm.to.value) return say('先に「1. 地点・範囲」で、出発と到着に使う地点・範囲を登録してください。');
    // 同じものを選べるのは範囲だけ。範囲の中の別々の点を始点と終点にする
    const same = flowForm.from.value === flowForm.to.value;
    if (same && places.find((p) => p.id === flowForm.from.value)?.type === 'point') {
      return say('「どこから」と「どこへ」に同じ地点は選べません。同じものを選べるのは範囲だけです。');
    }
    const f = {
      id: flowEditId || newId('f'),
      period: flowForm.period.value,
      count: Math.max(1, Math.min(60, Number(flowForm.count.value) || 12)),
      from: flowForm.from.value,
      to: flowForm.to.value,
    };
    // 解説なしのルートは、時間と始点と終点と動かす数だけを持つ
    if (flowForm.plain.checked) f.plain = true;
    else for (const [k] of TEXT_FIELDS) f[k] = flowForm[k].value.trim();
    const next = flows.some((x) => x.id === f.id) ? flows.map((x) => (x.id === f.id ? f : x)) : [...flows, f];
    resetFlow();
    await app.setPeriod(f.period);
    await commit({ places, flows: next });
  });
  flowForm.querySelector('[data-act=reset]').addEventListener('click', () => {
    resetFlow();
    render();
    say('');
  });

  root.querySelector('[data-act=save]').addEventListener('click', async () => {
    const res = await fetch('/__save-trips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(app.getData()),
    });
    if (res.ok) {
      dirty = false;
      say('public/data/trips.json に保存しました。');
    } else say(`保存できませんでした: ${await res.text()}`);
  });

  window.addEventListener('beforeunload', (ev) => {
    if (dirty) ev.preventDefault();
  });

  refreshPlaceDraft();
  render();
  // 最初は閉じておく。画面の上の「登録」ボタンで開く
  setOpen(false);
}
