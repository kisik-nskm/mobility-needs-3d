// 移動の解説を、動いている点に付けて光る文字で出す。
import * as THREE from 'three';

const v = new THREE.Vector3();

export class Callout {
  constructor(el) {
    this.el = el;
    this.anchorFn = null;
    this.onDone = null;
    this.timers = [];
  }

  get active() {
    return !!this.anchorFn;
  }

  // lines: [[クラス名, 文字列], ...]。空の文字列の行は出さない
  show(lines, color, anchorFn, ms, onDone) {
    this.clear();
    const el = this.el;
    el.style.setProperty('--c', color);
    const ring = document.createElement('div');
    ring.className = 'c-ring';
    const leader = document.createElement('div');
    leader.className = 'c-leader';
    const text = document.createElement('div');
    text.className = 'c-text';
    let i = 0;
    for (const [cls, str] of lines) {
      if (!str) continue;
      const d = document.createElement('div');
      d.className = `c-l ${cls}`;
      d.style.setProperty('--i', i++);
      d.textContent = str;
      text.append(d);
    }
    el.replaceChildren(ring, leader, text);
    el.classList.remove('out');
    el.classList.add('in');
    el.hidden = false;
    this.anchorFn = anchorFn;
    this.fixed = null;
    this.onDone = onDone;
    this.timers.push(setTimeout(() => this.dismiss(), ms));
  }

  // 消えるアニメーションを始める
  dismiss() {
    if (!this.active || this.el.classList.contains('out')) return;
    this.el.classList.remove('in');
    this.el.classList.add('out');
    // 消え始めたことを知らせる
    this.onOut?.();
    this.timers.push(
      setTimeout(() => {
        const done = this.onDone;
        this.clear();
        done?.();
      }, 900)
    );
  }

  clear() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.el.hidden = true;
    this.anchorFn = null;
    this.onDone = null;
    this.onOut = null;
  }

  // 解説の文字を、点の右上 → 左上 → 真上の順に、画面の中に収まる位置へ出す。
  // 上に収まらないときは点の下へ出す。点と文字をつなぐ線は、文字の位置へ向けて引く
  update(camera, width, height) {
    if (!this.anchorFn) return;
    v.copy(this.anchorFn()).project(camera);
    const x = (v.x * 0.5 + 0.5) * width;
    const y = (-v.y * 0.5 + 0.5) * height;
    const el = this.el;
    el.style.visibility = v.z < 1 && v.z > -1 ? 'visible' : 'hidden';
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const text = el.querySelector('.c-text');
    if (!text) return;
    const w = text.offsetWidth;
    const h = text.offsetHeight;
    const M = 12; // 画面の端からあける幅
    const GAP_X = 95;
    const GAP_Y = 74;
    const top = Math.min(this.topLimit(), Math.max(M, height - h - M));
    const clamp = (val, lo, hi) => Math.max(lo, Math.min(hi, val));

    // 文字の位置は、出したときに 1 回だけ決める。出ている間は点が動いても文字は動かさず、
    // 点と文字をつなぐ線だけを動かす。画面の大きさが変わったときは決め直す
    if (!this.fixed || this.fixed.width !== width || this.fixed.height !== height) {
      let tx;
      let flip = false;
      if (x + GAP_X + w <= width - M) tx = x + GAP_X;
      else if (x - GAP_X - w >= M) {
        tx = x - GAP_X - w;
        flip = true;
      } else tx = clamp(x - w / 2, M, Math.max(M, width - M - w));
      let ty = y - GAP_Y - h;
      if (ty < top) ty = y + GAP_Y;
      ty = clamp(ty, top, Math.max(top, height - h - M));
      this.fixed = { tx, ty, flip, width, height };
    }
    const { tx, ty, flip } = this.fixed;

    el.classList.toggle('flip', flip);
    text.style.left = `${Math.round(tx - x)}px`;
    text.style.top = `${Math.round(ty - y)}px`;

    // 線の先は、文字の四角形の中で点にいちばん近い位置
    const lx = clamp(x, tx, tx + w) - x;
    const ly = clamp(y, ty, ty + h) - y;
    const leader = el.querySelector('.c-leader');
    leader.style.setProperty('--len', `${Math.round(Math.hypot(lx, ly))}px`);
    leader.style.setProperty('--ang', `${Math.atan2(ly, lx).toFixed(3)}rad`);
  }

  // 画面の上の名称とボタン（#top）に重ならない、いちばん上の位置
  topLimit() {
    const r = document.getElementById('top')?.getBoundingClientRect();
    return r ? r.bottom + 8 : 12;
  }
}
