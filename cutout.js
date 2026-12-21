// People cut out of a photo (segment.js, MediaPipe in the browser), standing in the scene as flat cards, feet on the
// floor. The card comes from Into the Frame billboard.js: an alpha-tested quad in the opaque pass that writes depth, so
// splats in front cover it; its back is a dark silhouette. No registration: a new card stands on the floor where the
// view looks, facing the camera; then 옮기기 (click the floor), 키 −/+, 돌리기 (face the camera again), 지우기.
// Shot pictures include the cards (they are in the render). Kept in this browser: meta.cutouts
// [{ id, feet [x,y,z], h (m), yaw (deg), aspect (w / h) }], each cut-out PNG in IndexedDB (api.putBlob "cut-<id>").
import { Entity, StandardMaterial, Texture, Color, PIXELFORMAT_SRGBA8, CULLFACE_BACK, CULLFACE_FRONT } from 'playcanvas';
import { cutPeople } from './segment.js';

const ICON = '<svg viewBox="0 0 20 20"><circle cx="10" cy="5" r="2.6"/><path d="M5 18v-4.5c0-2.5 2.2-4.5 5-4.5s5 2 5 4.5V18"/><path d="M15.5 2.5v4M13.5 4.5h4"/></svg>';
const uid = () => (Math.random().toString(36).slice(2) + '00000000').slice(0, 8);

function silhouette(canvas) {
  const W = canvas.width, H = canvas.height, r = Math.max(2, Math.round(H * 0.008));
  const shape = (color) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(canvas, 0, 0);
    g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, W, H);
    return c;
  };
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d'), line = shape('#f2f2f2');
  for (let a = 0; a < 16; a++) g.drawImage(line, Math.cos(a * Math.PI / 8) * r, Math.sin(a * Math.PI / 8) * r);
  g.drawImage(shape('#3a3a3a'), 0, 0);
  return out;
}

export function createCutouts({ root, bar, meta, id, api, toast, getViewer, getCam, getGround }) {
  let list = Array.isArray(meta.cutouts) ? meta.cutouts : [];
  const ents = new Map();                            // id -> { ent, quads, mats, texs }
  let placing = null;                                // id waiting for a floor click (옮기기)

  // ---------------------------------------------------------------- toolbar button, file input, panel
  const btn = document.createElement('button');
  btn.className = 'sse-controlButton pv-btn'; btn.title = '사진에서 사람 넣기'; btn.innerHTML = ICON;
  bar.insertBefore(btn, bar.firstChild);
  const file = document.createElement('input');
  file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
  root.appendChild(file);
  const panel = document.createElement('div');
  panel.className = 'sun-panel cut-panel'; panel.hidden = true;
  root.appendChild(panel);
  for (const t of ['keydown', 'keyup']) panel.addEventListener(t, (e) => e.stopPropagation());
  btn.addEventListener('click', () => file.click());
  file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; if (f) addFromPhoto(f); });

  const scale = () => getGround()?.scale || 1;       // metres per scene unit
  function floorY() { const gy = getGround()?.y; return Number.isFinite(gy) ? gy : getCam().getPosition().y - 1.6 / scale(); }

  function render() {
    panel.hidden = !list.length;
    panel.innerHTML = `<div class="sun-head"><b>사진 속 사람</b><span>${list.length}명</span></div>`
      + list.map((c, i) => `<div class="cut-row" data-id="${c.id}"><b>${i + 1}</b>
        <button data-a="move" aria-pressed="${placing === c.id}">${placing === c.id ? '바닥을 누르세요' : '옮기기'}</button>
        <button data-a="down" title="작게">−</button><span>${c.h.toFixed(2)} m</span><button data-a="up" title="크게">+</button>
        <button data-a="face" title="지금 카메라 쪽으로 돌리기">돌리기</button><button data-a="del" class="cut-del" title="지우기">✕</button></div>`).join('')
      + '<p class="cut-note">사진 한 장에 여러 사람이 있으면 한 장의 카드로 섭니다.</p>';
  }
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a, row = e.target.closest('.cut-row'); if (!a || !row) return;
    const c = list.find((x) => x.id === row.dataset.id); if (!c) return;
    if (a === 'move') { placing = placing === c.id ? null : c.id; render(); }
    if (a === 'up' || a === 'down') { c.h = Math.round(Math.max(0.3, Math.min(5, c.h + (a === 'up' ? 0.05 : -0.05))) * 100) / 100; place(c); save(); }
    if (a === 'face') { faceCamera(c); place(c); save(); }
    if (a === 'del') remove(c);
  });

  // ---------------------------------------------------------------- the cards in the scene
  function make(c, canvas) {
    const app = getViewer().app;
    const texOf = (cv) => { const t = new Texture(app.graphicsDevice, { name: 'cutout', width: cv.width, height: cv.height, format: PIXELFORMAT_SRGBA8, mipmaps: true }); t.setSource(cv); return t; };
    const material = (tex, cull) => {
      const m = new StandardMaterial();
      m.useLighting = false; m.useSkybox = false; m.useFog = false;
      m.diffuse = new Color(0, 0, 0); m.emissive = new Color(1, 1, 1); m.emissiveMap = tex;
      m.opacityMap = tex; m.opacityMapChannel = 'a'; m.alphaTest = 0.5; m.cull = cull;
      m.update();
      return m;
    };
    const texs = [texOf(canvas), texOf(silhouette(canvas))], mats = [material(texs[0], CULLFACE_BACK), material(texs[1], CULLFACE_FRONT)];
    const ent = new Entity('cutout'), quads = [];
    for (const m of mats) {
      const quad = new Entity('cutout-quad');
      quad.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
      quad.render.material = m;
      quad.setLocalEulerAngles(90, 0, 0);            // the plane (facing +Y) stands up, facing +Z
      ent.addChild(quad); quads.push(quad);
    }
    app.root.addChild(ent);
    ents.set(c.id, { ent, quads, mats, texs });
    place(c);
  }
  /** size, feet and turn from the record */
  function place(c) {
    const e = ents.get(c.id); if (!e) return;
    const h = c.h / scale(), w = h * c.aspect;
    for (const q of e.quads) { q.setLocalScale(w, 1, h); q.setLocalPosition(0, h / 2, 0); }
    e.ent.setPosition(c.feet[0], c.feet[1], c.feet[2]);
    e.ent.setEulerAngles(0, c.yaw, 0);
    getViewer().app.renderNextFrame = true;
  }
  function faceCamera(c) {
    const p = getCam().getPosition();
    c.yaw = Math.round(Math.atan2(p.x - c.feet[0], p.z - c.feet[2]) * 180 / Math.PI * 10) / 10;
  }
  /** where the view's centre meets the floor, 1–6 m ahead (looking up or level: 3 m ahead) */
  function ahead() {
    const cam = getCam(), p = cam.getPosition(), f = cam.forward, y = floorY(), hd = Math.hypot(f.x, f.z) || 1, s1 = scale();
    const d = Math.min(Math.max(f.y < -0.05 ? ((y - p.y) / f.y) * hd : 3 / s1, 1 / s1), 6 / s1);
    return [p.x + (f.x / hd) * d, y, p.z + (f.z / hd) * d].map((v) => Math.round(v * 1e4) / 1e4);
  }

  // ---------------------------------------------------------------- adding, saving, loading
  let saveT = 0;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => api.update(id, { cutouts: list }).catch((e) => toast(`저장하지 못했습니다: ${e.message}`)), 300);
  }
  async function addFromPhoto(f) {
    if (!getCam()) return;
    toast('사진에서 사람을 찾는 중입니다…');
    let img;
    try { img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('이 사진을 열 수 없습니다 (JPEG나 PNG로 바꿔 주세요)')); i.src = URL.createObjectURL(f); }); }
    catch (e) { toast(e.message); return; }
    let cut = null;
    try { cut = await cutPeople(img); } catch (e) { console.error(e); toast(`사람을 오려 내지 못했습니다: ${e.message}`); return; }
    finally { URL.revokeObjectURL(img.src); }
    if (!cut) { toast('사진에서 사람을 찾지 못했습니다'); return; }
    const c = { id: uid(), feet: ahead(), h: 1.7, yaw: 0, aspect: Math.round(cut.canvas.width / cut.canvas.height * 1e4) / 1e4 };
    faceCamera(c);
    const blob = await new Promise((ok) => cut.canvas.toBlob(ok, 'image/png'));
    await api.putBlob(id, `cut-${c.id}`, blob).catch((e) => toast(`사진을 저장하지 못했습니다: ${e.message}`));
    list = [...list, c];
    make(c, cut.canvas); render(); save();
    toast('사람을 세웠습니다. 옮기기 · 크기로 자리를 잡고, 카메라 모드에서 찍어 보세요');
  }
  async function remove(c) {
    const e = ents.get(c.id);
    if (e) { e.ent.destroy(); e.mats.forEach((m) => m.destroy()); e.texs.forEach((t) => t.destroy()); ents.delete(c.id); }
    list = list.filter((x) => x.id !== c.id);
    if (placing === c.id) placing = null;
    api.dropBlob(id, `cut-${c.id}`).catch(() => {});
    getViewer().app.renderNextFrame = true;
    render(); save();
  }
  /** once the viewer is up: the cards kept from before */
  async function load() {
    for (const c of list) {
      const blob = await api.getBlob(id, `cut-${c.id}`).catch(() => null);
      if (!blob) continue;
      const bmp = await createImageBitmap(blob), cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d').drawImage(bmp, 0, 0);
      make(c, cv);
    }
    list = list.filter((c) => ents.has(c.id));       // a card whose picture is gone (site data cleared) is dropped
    render();
  }

  // ---------------------------------------------------------------- 옮기기: the next click on the scene puts the feet there
  root.addEventListener('pointerdown', (ev) => {
    if (!placing || ev.button !== 0 || ev.target.closest('.sse-ui, .sun-panel, .shots, button, input')) return;
    const c = list.find((x) => x.id === placing), cam = getCam(); if (!c || !cam) return;
    const r = root.getBoundingClientRect(), pos = cam.getPosition(), far = cam.camera.screenToWorld(ev.clientX - r.left, ev.clientY - r.top, 1000);
    const y = floorY(), dy = far.y - pos.y, t = (y - pos.y) / dy;
    ev.stopImmediatePropagation(); ev.preventDefault();
    if (!(Math.abs(dy) > 1e-6 && t > 0)) { toast('바닥을 눌러 주세요'); return; }
    c.feet = [pos.x + (far.x - pos.x) * t, y, pos.z + (far.z - pos.z) * t].map((v) => Math.round(v * 1e4) / 1e4);
    faceCamera(c); placing = null;
    place(c); render(); save();
  }, true);
  window.addEventListener('keydown', (e) => { if (placing && e.code === 'Escape') { placing = null; render(); e.stopImmediatePropagation(); } }, true);

  render();
  return { load, get list() { return list; } };
}
