// Set design in the plan view (평면): place and edit cameras, people and their blocking, seen from above.
// Tools down the left edge:
//   선택     click a camera: a small panel opens next to it. Click a person to drag it; double-click to edit it
//            camera: 이동 (then drag it), 고정 (lock), 붐 ▲▼, 팬 ◀▶, 틸트 ▲▼, drag the dot at the tip to aim, 앵글 보기
//            person: name, colour, height, which blocking point they stand at, 동선 추가 (click to add points), drag points
//   카메라+  click the floor: a camera 1.5 m above it, looking up the screen (its picture is rendered right away)
//   인물+    click the floor: a person (silhouette at their height, 1.7 m by default)
// Everything lies on the floor (ground.y, from "바닥 찍기") and is drawn in every view; people are also drawn into
// shot pictures (drawPeople). Stored with the scene: meta.people [{ id, name, color, h, at, path }].
// Esc cancels, Delete removes the selection,
// Ctrl+Z / Ctrl+Shift+Z undo / redo (people, camera poses and locks; adding or deleting a camera is not undone).

import { createPeople3d } from './people3d.js';

const COLORS = ['#ff5a5f', '#ffb020', '#3ecf8e', '#3fa7ff', '#a77bff', '#ff7ac6', '#2dd4cf', '#c6e04a'];
const TOOLS = [['select', '선택'], ['camera', '카메라+'], ['person', '인물+']];
const RAD = Math.PI / 180;
// silhouettes, 1 = their height, feet at 0: the right half from the neck down to between the legs
const MALE = [[0.045, -0.84], [0.13, -0.8], [0.15, -0.5], [0.11, -0.5], [0.1, -0.7], [0.09, -0.46], [0.075, 0], [0.02, 0], [0.005, -0.42]];
const FEMALE = [[0.04, -0.84], [0.12, -0.8], [0.14, -0.52], [0.105, -0.52], [0.095, -0.7], [0.07, -0.6], [0.165, -0.28], [0.06, -0.28], [0.055, 0], [0.018, 0], [0.012, -0.28]];
const uid = () => (Math.random().toString(36).slice(2) + '00000000').slice(0, 8);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ink = (hex) => { const v = parseInt(hex.slice(1), 16); return ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000 > 150 ? '#111' : '#fff'; };
const font = (px, w = 700) => `${w} ${px}px Pretendard, -apple-system, "Segoe UI", sans-serif`;
const r2 = (v) => Math.round(v * 1e4) / 1e4;

export function createDesign({ root, ui, id, meta, api, toast, getViewer, getCam, canWrite, plan, shots, marks, capturing }) {
  let people3d = null;                               // bodies in the scene, hidden by what stands in front (people3d.js)
  let people = Array.isArray(meta.people) ? meta.people : [];
  let tool = 'select', sel = null, editing = false, moving = false, addingPath = false, drag = null;
  let lastKey = '', ver = 0, popKey = '';

  // ---------------------------------------------------------------- DOM
  const canvas = document.createElement('canvas');
  canvas.className = 'design-canvas';
  root.insertBefore(canvas, root.querySelector('.shots-canvas') || ui);
  const tools = document.createElement('div');
  tools.className = 'design-tools'; tools.hidden = true;
  tools.innerHTML = TOOLS.map(([k, t]) => `<button data-tool="${k}">${t}</button>`).join('') + '<p>클릭: 옮기기<br>더블클릭: 수정<br>Ctrl+Z: 되돌리기</p>';
  root.appendChild(tools);
  const pop = document.createElement('div');
  pop.className = 'design-pop'; pop.hidden = true;
  root.appendChild(pop);
  for (const t of ['keydown', 'keyup']) pop.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'keydown' && e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  tools.addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
  pop.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act, b.dataset.v); });
  pop.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'name') editSel({ name: t.value.trim().slice(0, 40) });
    else if (t.name === 'color') editSel({ color: t.value });
  });

  const scale = () => (shots.ground && shots.ground.scale) || 1;
  const topView = () => plan.on && plan.view === 'top';
  const person = (pid) => people.find((p) => p.id === pid);
  const shot = (sid) => shots.list.find((s) => s.id === sid);
  function changed() { ver++; lastKey = ''; const v = getViewer(); if (v) v.app.renderNextFrame = true; }
  function setTool(t) {
    tool = t; addingPath = false;
    for (const b of tools.children) b.setAttribute('aria-pressed', b.dataset.tool === tool);
    root.classList.toggle('pv-drawing', tool !== 'select');
    changed();
  }

  // ---------------------------------------------------------------- saving people
  let saveT = 0, warned = false;
  function save() { persist(); checkpoint(); }
  function persist() {
    changed();
    if (!canWrite()) { if (!warned) { warned = true; toast('보기 전용 설계라 이 화면에서만 바뀌고 저장되지 않습니다'); } return; }
    clearTimeout(saveT);
    saveT = setTimeout(async () => {
      // the local lists stay as they are: newer edits may have come in while this was on its way
      try { await api.update(id, { people }); meta.people = people; }
      catch (e) { toast(`저장하지 못했습니다: ${e.message}`); }
    }, 500);
  }

  // ---------------------------------------------------------------- undo / redo: snapshots after each change
  const snap = () => JSON.stringify({ people, shots: shots.list.map((x) => ({ id: x.id, eye: x.eye, target: x.target, locked: !!x.locked })) });
  let hist = [snap()], hi = 0;
  function checkpoint() {
    const now = snap();
    if (hist[hi] === now) return;
    hist = hist.slice(0, hi + 1); hist.push(now);
    if (hist.length > 100) hist.shift();
    hi = hist.length - 1;
  }
  function restore(d) {
    if (hi + d < 0 || hi + d >= hist.length) { toast(d < 0 ? '더 되돌릴 것이 없습니다' : '다시 할 것이 없습니다'); return; }
    hi += d;
    const st = JSON.parse(hist[hi]);
    people = st.people;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const x of st.shots) {
      const cur = shot(x.id);
      if (cur && (!same(cur.eye, x.eye) || !same(cur.target, x.target) || !!cur.locked !== x.locked)) shots.update(x.id, { eye: x.eye, target: x.target, locked: x.locked });
    }
    select(null); persist();
  }
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyZ' || e.code === 'KeyY') { restore(e.code === 'KeyY' || e.shiftKey ? 1 : -1); e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ---------------------------------------------------------------- screen helpers
  let proj = () => null;
  function makeProj() {
    const c = getCam(); if (!c) return () => null;
    const pos = c.getPosition(), fw = c.forward, cc = c.camera, tmp = new pos.constructor(), out = new pos.constructor();
    const ortho = plan.on;
    return (p) => {
      if (!ortho && (p[0] - pos.x) * fw.x + (p[1] - pos.y) * fw.y + (p[2] - pos.z) * fw.z < 0.05) return null;
      tmp.set(p[0], p[1], p[2]); cc.worldToScreen(tmp, out);
      return [out.x, out.y];
    };
  }
  const near = (a, b, d) => a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= d;
  /** the dot at the tip of a selected camera's wedge (drag it to aim) */
  function aimHandle(s) {
    const pe = proj(s.eye), f = [s.target[0] - s.eye[0], 0, s.target[2] - s.eye[2]], l = Math.hypot(f[0], f[2]) || 1;
    const pa = proj([s.eye[0] + f[0] / l, s.eye[1], s.eye[2] + f[2] / l]);
    if (!pe || !pa) return null;
    const d = Math.hypot(pa[0] - pe[0], pa[1] - pe[1]) || 1;
    return [pe[0] + (pa[0] - pe[0]) / d * 70, pe[1] + (pa[1] - pe[1]) / d * 70];
  }
  /** what is under a screen point (top view) */
  function hit(x, y) {
    const p = [x, y];
    if (sel?.kind === 'shot') { const s = shot(sel.id); if (s && near(p, aimHandle(s), 11)) return { kind: 'aim', id: s.id }; }
    if (marks.cam && shots.open) for (const s of [...shots.list].reverse()) if (near(p, proj(s.eye), 15)) return { kind: 'shot', id: s.id };
    if (marks.person || marks.path) for (const pp of [...people].reverse()) for (let i = pp.path.length - 1; i >= 0; i--) if (near(p, proj(pp.path[i]), 13)) return { kind: 'person', id: pp.id, idx: i };
    return null;
  }
  function select(s) {
    sel = s; editing = false; moving = false; addingPath = false; popKey = '';
    shots.active = s && s.kind === 'shot' ? s.id : null;
    changed();
  }

  // ---------------------------------------------------------------- camera edits
  function editShot(sid, f) {
    const s = shot(sid); if (!s) return;
    if (s.locked) { toast('고정된 카메라입니다. 고정을 풀고 바꾸세요'); return; }
    shots.update(sid, f(s)); checkpoint();
  }
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  function rotY(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c]; }
  function pitchOf(v) { return Math.atan2(v[1], Math.hypot(v[0], v[2])); }
  function withPitch(v, p) {
    const l = Math.hypot(...v), h = Math.hypot(v[0], v[2]) || 1e-6;
    return [v[0] / h * Math.cos(p) * l, Math.sin(p) * l, v[2] / h * Math.cos(p) * l];
  }

  function act(a, v) {
    const k = sel?.kind;
    if (k === 'shot') {
      const s = shot(sel.id); if (!s) return;
      const up = 0.1 / scale();
      if (a === 'move') { if (s.locked) toast('고정된 카메라입니다'); else moving = !moving; popKey = ''; changed(); }
      else if (a === 'lock') { shots.update(s.id, { locked: !s.locked }, { picture: false }); checkpoint(); moving = false; popKey = ''; }
      else if (a === 'boomUp' || a === 'boomDown') editShot(s.id, (x) => { const d = a === 'boomUp' ? up : -up; return { eye: x.eye.map((c, i) => r2(i === 1 ? c + d : c)), target: x.target.map((c, i) => r2(i === 1 ? c + d : c)) }; });
      else if (a === 'panL' || a === 'panR') editShot(s.id, (x) => ({ target: vadd(x.eye, rotY(vsub(x.target, x.eye), (a === 'panR' ? 5 : -5) * RAD)).map(r2) }));
      else if (a === 'tiltUp' || a === 'tiltDown') editShot(s.id, (x) => { const d = vsub(x.target, x.eye), p = Math.max(-85 * RAD, Math.min(85 * RAD, pitchOf(d) + (a === 'tiltUp' ? 5 : -5) * RAD)); return { target: vadd(x.eye, withPitch(d, p)).map(r2) }; });
      else if (a === 'view') shots.go(s);
      popKey = ''; changed();
    } else if (k === 'person') {
      const p = person(sel.id); if (!p) return;
      if (a === 'hUp' || a === 'hDown') editSel({ h: Math.round(Math.max(0.3, Math.min(3, p.h + (a === 'hUp' ? 0.05 : -0.05))) * 100) / 100 });
      else if (a === 'prev' || a === 'next') editSel({ at: (p.at + (a === 'next' ? 1 : p.path.length - 1)) % p.path.length });
      else if (a === 'path') { addingPath = !addingPath; popKey = ''; changed(); if (addingPath) toast('바닥을 차례로 클릭해 동선을 이어 그리세요 (Esc: 끝)'); }
      else if (a === 'dropPoint') { if (p.path.length > 1) { p.path.splice(p.at, 1); p.at = Math.min(p.at, p.path.length - 1); popKey = ''; save(); } }
      else if (a === 'swatch') editSel({ color: v });
      else if (a === 'sex') editSel({ sex: v });
      else if (a === 'delete') removeSel();
    }
  }
  function editSel(changes) {
    const o = sel?.kind === 'person' ? person(sel.id) : null;
    if (!o) return;
    Object.assign(o, changes); popKey = ''; save();
  }
  function removeSel() {
    if (sel?.kind !== 'person') return;
    people = people.filter((p) => p.id !== sel.id);
    select(null); save();
  }

  // ---------------------------------------------------------------- pointer input from the plan view (plan.setHandler)
  function handle(type, e, info) {
    if (type === 'view') { drag = null; if (!topView()) { addingPath = false; } changed(); return false; }
    if (type === 'key') return key(e);
    if (!topView()) return false;
    proj = makeProj();
    const f = info?.floor, at = info ? [info.x, info.y] : null;
    if (type === 'hover') {
      root.classList.toggle('pv-hover', tool === 'select' && !!hit(info.x, info.y));
      return false;
    }
    if (type === 'dblclick') {
      const h = tool === 'select' && hit(info.x, info.y);
      if (h && h.kind === 'person') {
        select({ kind: h.kind, id: h.id }); editing = true; changed();
        setTimeout(() => pop.querySelector('input:not([type=color])')?.focus(), 30);
      }
      return true;
    }
    if (type === 'down') {
      if (!f) return false;
      const fy = plan.floorY, s1 = scale();
      if (addingPath && sel?.kind === 'person') {
        const p = person(sel.id);
        if (p && p.path.length < 64) { p.path.push([r2(f[0]), r2(fy), r2(f[2])]); p.at = p.path.length - 1; popKey = ''; save(); }
        return true;
      }
      if (tool === 'camera') {
        const u = plan.up, eye = [f[0], fy + 1.5 / s1, f[2]].map(r2);
        shots.add({ eye, target: [eye[0] + u[0] * 3 / s1, eye[1], eye[2] + u[2] * 3 / s1].map(r2) }).then((s) => { if (s) { select({ kind: 'shot', id: s.id }); checkpoint(); } });
        setTool('select');
        return true;
      }
      if (tool === 'person') {
        const n = people.length;
        const p = { id: uid(), name: `인물 ${String.fromCharCode(65 + (n % 26))}`, color: COLORS[(n + 3) % COLORS.length], h: 1.7, sex: 'm', at: 0, path: [[r2(f[0]), r2(fy), r2(f[2])]] };
        people.push(p); setTool('select'); select({ kind: 'person', id: p.id }); save();
        return true;
      }
      // select
      const h = hit(info.x, info.y);
      if (!h) { select(null); return false; }                       // empty floor: pan
      if (h.kind === 'aim') { const s = shot(h.id); if (s.locked) { toast('고정된 카메라입니다'); return true; } drag = { what: 'aim', id: h.id }; return true; }
      if (h.kind === 'shot') {
        if (sel?.kind !== 'shot' || sel.id !== h.id) select({ kind: 'shot', id: h.id });
        const s = shot(h.id);
        if (moving && !s.locked) drag = { what: 'shot', id: h.id, start: f, eye: s.eye, target: s.target };
        return true;
      }
      if (h.kind === 'person') {
        const p = person(h.id);
        if (sel?.kind !== 'person' || sel.id !== h.id) select({ kind: 'person', id: h.id });
        if (p.at !== h.idx) { p.at = h.idx; popKey = ''; save(); }
        drag = { what: 'ppoint', id: h.id, idx: h.idx };
        return true;
      }
      return true;
    }
    if (type === 'move' && drag && f) {
      drag.moved = true;
      if (drag.what === 'shot') {
        const d = [f[0] - drag.start[0], 0, f[2] - drag.start[2]];
        shots.update(drag.id, { eye: vadd(drag.eye, d).map(r2), target: vadd(drag.target, d).map(r2) }, { live: true }); changed();
      } else if (drag.what === 'aim') {
        const s = shot(drag.id), d = vsub(s.target, s.eye), h = [f[0] - s.eye[0], 0, f[2] - s.eye[2]], l = Math.hypot(h[0], h[2]);
        if (l > 1e-6) {
          const p = pitchOf(d), len = Math.hypot(...d);
          shots.update(drag.id, { target: vadd(s.eye, [h[0] / l * Math.cos(p) * len, Math.sin(p) * len, h[2] / l * Math.cos(p) * len]).map(r2) }, { live: true }); changed();
        }
      } else if (drag.what === 'ppoint') { const p = person(drag.id); p.path[drag.idx] = [r2(f[0]), p.path[drag.idx][1], r2(f[2])]; changed(); }
      return true;
    }
    if (type === 'up' && drag) {
      const d = drag; drag = null;
      if (d.moved && (d.what === 'shot' || d.what === 'aim')) { shots.update(d.id, {}); checkpoint(); }   // save, then render its picture again
      else if (d.moved) save();
      popKey = '';
      return true;
    }
    return false;
  }
  function key(e) {
    if (e.code === 'Escape') {
      if (addingPath) { addingPath = false; popKey = ''; changed(); return true; }
      if (tool !== 'select') { setTool('select'); return true; }
      if (sel) { select(null); return true; }
      return false;
    }
    if ((e.code === 'Delete' || e.code === 'Backspace') && sel?.kind === 'person') { removeSel(); return true; }
    return false;
  }

  // ---------------------------------------------------------------- the panel next to the selection
  function popHtml() {
    if (sel?.kind === 'shot') {
      const s = shot(sel.id); if (!s) return '';
      const d = vsub(s.target, s.eye);
      return `<div class="dp-head"><b style="--c:${shots.colorOf(s)};--ink:${ink(shots.colorOf(s))}">${esc(s.n)}</b><span>${s.lens}mm · 높이 ${shots.height(s.eye) || '—'}<br>방향 ${Math.round(shots.bearing(s)) % 360}° · 틸트 ${(pitchOf(d) / RAD).toFixed(0)}°</span></div>
        <div class="dp-row"><button data-act="move" aria-pressed="${moving}" ${s.locked ? 'disabled' : ''}>이동</button><button data-act="lock" aria-pressed="${!!s.locked}">고정</button></div>
        <div class="dp-grid" ${s.locked ? 'data-off' : ''}>
          <span>붐</span><button data-act="boomUp" title="0.1 m 올리기">▲</button><button data-act="boomDown" title="0.1 m 내리기">▼</button>
          <span>팬</span><button data-act="panL" title="왼쪽 5°">◀</button><button data-act="panR" title="오른쪽 5°">▶</button>
          <span>틸트</span><button data-act="tiltUp" title="위로 5°">▲</button><button data-act="tiltDown" title="아래로 5°">▼</button></div>
        <div class="dp-row"><button data-act="view" class="dp-main">앵글 보기</button></div>
        ${moving ? '<p class="dp-hint">카메라를 잡고 끌어 옮기세요. 끝의 점을 끌면 방향이 바뀝니다.</p>' : '<p class="dp-hint">끝의 점을 끌면 방향이 바뀝니다.</p>'}`;
    }
    if (sel?.kind === 'person') {
      const p = person(sel.id); if (!p) return '';
      return `<div class="dp-head"><input name="name" value="${esc(p.name)}" maxlength="40" aria-label="이름"></div>
        <div class="dp-sw">${COLORS.map((c) => `<button data-act="swatch" data-v="${c}" style="background:${c}" aria-pressed="${c === p.color}" aria-label="색"></button>`).join('')}<input type="color" name="color" value="${p.color}"></div>
        <div class="dp-row"><button data-act="sex" data-v="m" aria-pressed="${p.sex !== 'f'}">남</button><button data-act="sex" data-v="f" aria-pressed="${p.sex === 'f'}">여</button></div>
        <div class="dp-grid"><span>키</span><button data-act="hDown">−</button><b>${p.h.toFixed(2)} m</b><button data-act="hUp">+</button>
          <span>위치</span><button data-act="prev">◀</button><b>${p.at + 1} / ${p.path.length}</b><button data-act="next">▶</button></div>
        <div class="dp-row"><button data-act="path" aria-pressed="${addingPath}">동선 추가</button>${p.path.length > 1 ? '<button data-act="dropPoint">이 점 지우기</button>' : ''}<button data-act="delete" class="dp-del">지우기</button></div>
        <p class="dp-hint">점을 끌어 옮기고, 점을 누르면 그 위치에 섭니다.</p>`;
    }
    return '';
  }
  function placePop() {
    const show = topView() && sel && !drag && (sel.kind === 'shot' || editing);
    if (!show) { pop.hidden = true; return; }
    const html = popHtml();
    if (!html) { pop.hidden = true; return; }
    const key = html;
    if (key !== popKey && !pop.contains(document.activeElement)) { pop.innerHTML = html; popKey = key; }
    pop.hidden = false;
    let a = null;
    if (sel.kind === 'shot') a = proj(shot(sel.id)?.eye || [0, 0, 0]);
    else { const p = person(sel.id); a = p && proj(p.path[p.at]); }
    if (!a) { pop.hidden = true; return; }
    const W = root.clientWidth, H = root.clientHeight, w = pop.offsetWidth, h = pop.offsetHeight;
    const x = Math.min(W - w - 8, Math.max(8, a[0] + 24)), y = Math.min(H - h - 70, Math.max(60, a[1] - h / 2));
    pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  // ---------------------------------------------------------------- drawing
  function label(g, t, x, y, color = '#fff', px = 13.5, w = 650) {
    g.font = font(px, w); g.lineWidth = 3.5; g.strokeStyle = 'rgba(0,0,0,.65)'; g.lineJoin = 'round';
    g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y);
  }
  function arrowHead(g, a, b, size) {
    const an = Math.atan2(b[1] - a[1], b[0] - a[0]);
    g.beginPath(); g.moveTo(b[0], b[1]);
    g.lineTo(b[0] - size * Math.cos(an - 0.45), b[1] - size * Math.sin(an - 0.45));
    g.lineTo(b[0] - size * Math.cos(an + 0.45), b[1] - size * Math.sin(an + 0.45));
    g.closePath(); g.fill();
  }
  /** a person: the blocking path on the floor, and their silhouette at the point they stand at */
  // flat: the plan view, where the body is drawn here; otherwise it stands in the scene (people3d.js) and this adds
  // the name, and an outline when selected
  function drawPerson(g, p, pr, { on = false, path = true, body = true, flat = false } = {}) {
    const sp = p.path.map(pr), c = p.color, s1 = scale();
    if (path && sp.length > 1) {
      g.strokeStyle = c; g.fillStyle = c; g.lineWidth = on ? 2.6 : 1.8; g.setLineDash([7, 5]);
      g.beginPath(); let prev = null;
      for (const q of sp) { if (q && prev) { g.moveTo(...prev); g.lineTo(...q); } prev = q; }
      g.stroke(); g.setLineDash([]);
      for (let i = 1; i < sp.length; i++) if (sp[i - 1] && sp[i]) arrowHead(g, sp[i - 1], [(sp[i - 1][0] + sp[i][0]) / 2, (sp[i - 1][1] + sp[i][1]) / 2], 10);
    }
    if (path) {
      g.textAlign = 'center'; g.textBaseline = 'middle';
      sp.forEach((q, i) => {
        if (!q || i === p.at) return;
        g.fillStyle = 'rgba(20,20,20,.85)'; g.strokeStyle = c; g.lineWidth = 2;
        g.beginPath(); g.arc(q[0], q[1], 8, 0, 7); g.fill(); g.stroke();
        g.font = font(10, 800); g.fillStyle = '#fff'; g.fillText(String(i + 1), q[0], q[1] + 0.5);
      });
    }
    if (!body) return;
    const feet = p.path[p.at], pf = sp[p.at], ph = pr([feet[0], feet[1] + p.h / s1, feet[2]]);
    if (!pf) return;
    const nxt = p.path[p.at + 1] || null, prv = p.path[p.at - 1] || null;
    const face = nxt ? [nxt[0] - feet[0], nxt[2] - feet[2]] : prv ? [feet[0] - prv[0], feet[2] - prv[2]] : null;
    if (flat && (!ph || Math.hypot(ph[0] - pf[0], ph[1] - pf[1]) < 16)) {
      // seen from above: a disc with the way they face
      g.fillStyle = c; g.strokeStyle = on ? '#fff' : 'rgba(0,0,0,.6)'; g.lineWidth = on ? 2.5 : 1.5;
      if (face) {
        const ahead = pr([feet[0] + face[0], feet[1], feet[2] + face[1]]);
        if (ahead) { const an = Math.atan2(ahead[1] - pf[1], ahead[0] - pf[0]); g.beginPath(); g.moveTo(pf[0] + Math.cos(an) * 19, pf[1] + Math.sin(an) * 19); g.lineTo(pf[0] + Math.cos(an + 0.6) * 10, pf[1] + Math.sin(an + 0.6) * 10); g.lineTo(pf[0] + Math.cos(an - 0.6) * 10, pf[1] + Math.sin(an - 0.6) * 10); g.closePath(); g.fill(); }
      }
      g.beginPath(); g.arc(pf[0], pf[1], 11, 0, 7); g.fill(); g.stroke();
      g.font = font(10.5, 800); g.fillStyle = ink(c); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(p.name.replace(/^인물\s*/, '').slice(0, 2) || '人', pf[0], pf[1] + 0.5);
      label(g, p.name, pf[0], pf[1] + 24, '#fff', 13.5);
      return;
    }
    // standing: a silhouette from the feet to the head
    if (!ph) return;
    const h =Math.hypot(ph[0] - pf[0], ph[1] - pf[1]), an = Math.atan2(ph[0] - pf[0], -(ph[1] - pf[1]));
    g.save(); g.translate(pf[0], pf[1]); g.rotate(an); g.scale(h, h);
    g.beginPath();
    g.arc(0, -0.915, 0.07, 0, 7);
    const half = p.sex === 'f' ? FEMALE : MALE;      // right half of the outline, mirrored for the left
    g.moveTo(-half[0][0], half[0][1]);
    for (const [x, y] of half) g.lineTo(x, y);
    for (const [x, y] of [...half].reverse()) g.lineTo(-x, y);
    g.closePath();
    g.restore();
    if (flat) { g.globalAlpha = 0.82; g.fillStyle = c; g.fill(); g.globalAlpha = 1; }
    if (flat || on) { g.strokeStyle = on ? '#fff' : 'rgba(0,0,0,.55)'; g.lineWidth = on ? 2 : 1; g.stroke(); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    label(g, p.name, ph[0], ph[1] - Math.max(10, h * 0.08), '#fff', Math.max(10, Math.min(13, h * 0.08)));
  }

  function draw() {
    const c = getCam();
    if (!c) return;
    const rect = canvas.getBoundingClientRect(), W = rect.width, H = rect.height, dpr = Math.min(2, window.devicePixelRatio || 1);
    const key = [ver, W, H, plan.on, plan.view, c.camera.orthoHeight, c.camera.fov, c.camera.projectionOffset?.x, ...Array.from(c.getWorldTransform().data, (x) => x.toFixed(4))].join(',');
    tools.hidden = !topView();
    if (!people3d) people3d = createPeople3d({ app: getViewer().app, getCam, shapes: { m: MALE, f: FEMALE },
      visible: () => capturing() || (marks.person && !topView()) });
    people3d.sync(people, scale());
    if (key === lastKey) return;
    lastKey = key;
    proj = makeProj();
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (marks.person || marks.path) for (const p of people) drawPerson(g, p, proj, { on: sel?.kind === 'person' && sel.id === p.id, path: marks.path, body: marks.person, flat: topView() });
    if (topView() && sel?.kind === 'shot') {
      const s = shot(sel.id), a = s && aimHandle(s), pe = s && proj(s.eye);
      if (a && pe) {
        g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(...pe); g.lineTo(...a); g.stroke(); g.setLineDash([]);
        g.fillStyle = s.locked ? '#888' : '#fff'; g.strokeStyle = shots.colorOf(s); g.lineWidth = 3; g.beginPath(); g.arc(a[0], a[1], 7, 0, 7); g.fill(); g.stroke();
      }
    }
    placePop();
  }

  /** People's names into a shot picture (their bodies are in the render): proj maps scene points to its pixels. */
  function drawPeople(g, pr) { for (const p of people) drawPerson(g, p, pr, { path: false }); }

  setTool('select');
  return { handle, draw, drawPeople, redraw: changed, get people() { return people; }, get state() { return { tool, sel, addingPath, drag: drag && drag.what }; } };
}
