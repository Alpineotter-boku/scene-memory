// People cut out of a photo (segment.js, MediaPipe in the browser), standing in the scene as flat cards, feet on the
// floor. The card comes from Into the Frame billboard.js: an alpha-tested quad in the opaque pass that writes depth, so
// splats in front cover it; its back is a dark silhouette. No registration: a new card stands on the floor where the
// view looks, facing the camera. The card's bottom is the feet the pose model guesses, below the photo's edge when the
// photo is cut off (the card is padded with nothing down to there), so a half-body photo does not stand on its knees; then 옮기기 (click the floor), 키 −/+, 돌리기 (face the camera again), 지우기, and
// 화살표: the engine's gizmos (as Into the Frame's 사진 위치 수정) to move / turn / size it freely.
// To sit in the scene's light: 빛 맞춤 pulls the cut-out's colours toward the scene around it (per channel mean / spread,
// read from a small render with the card hidden; measured when placed or moved), and a soft shadow lies under the feet.
// Shot pictures include the cards (they are in the render). Kept in this browser: meta.cutouts
// [{ id, feet [x,y,z], fx (feet across the card, 0–1), h (m, head to feet), yaw (deg), rot [x,y,z] (deg, after 화살표 turning), aspect (w / h), mix (0–1), match { sm, ss, tm, ts } }],
// each cut-out PNG (untouched) in IndexedDB (api.putBlob "cut-<id>").
import { Entity, StandardMaterial, Texture, Color, Vec3, PIXELFORMAT_SRGBA8, CULLFACE_BACK, CULLFACE_FRONT, BLEND_NORMAL, Layer, Gizmo, TranslateGizmo, RotateGizmo, ScaleGizmo } from 'playcanvas';
import { cutPeople, feetOf } from './segment.js?v=20261223';

const ICON = '<svg viewBox="0 0 20 20"><circle cx="10" cy="5" r="2.6"/><path d="M5 18v-4.5c0-2.5 2.2-4.5 5-4.5s5 2 5 4.5V18"/><path d="M15.5 2.5v4M13.5 4.5h4"/></svg>';
const MIX = 0.7;                                     // 빛 맞춤 to start with
const uid = () => (Math.random().toString(36).slice(2) + '00000000').slice(0, 8);
const r1 = (v) => Math.round(v * 10) / 10;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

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

/** per channel mean and spread of pixels (alpha > 127 only when asked), every step-th pixel */
function stats(data, { alpha = false, step = 1 } = {}) {
  const s = [0, 0, 0], q = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < data.length; i += 4 * step) {
    if (alpha && data[i + 3] < 128) continue;
    for (let k = 0; k < 3; k++) { s[k] += data[i + k]; q[k] += data[i + k] * data[i + k]; }
    n++;
  }
  if (!n) return null;
  const m = s.map((v) => v / n);
  return { m, s: q.map((v, k) => Math.max(4, Math.sqrt(Math.max(0, v / n - m[k] * m[k])))) };
}
/** the cut-out with its colours pulled toward the scene's: mix 0 = as photographed, 1 = the scene's mean and spread */
function toned(src, match, mix) {
  if (!match || !mix) return src;
  const out = document.createElement('canvas'); out.width = src.width; out.height = src.height;
  const g = out.getContext('2d'); g.drawImage(src, 0, 0);
  const px = g.getImageData(0, 0, out.width, out.height), d = px.data;
  // spread ratio kept near 1: the scene behind mixes sky and shade, which would blow up the person's contrast
  const a = [0, 1, 2].map((k) => Math.min(1.25, Math.max(0.75, match.ts[k] / match.ss[k])));
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    for (let k = 0; k < 3; k++) { const x = d[i + k]; d[i + k] = x + ((x - match.sm[k]) * a[k] + match.tm[k] - x) * mix; }
  }
  g.putImageData(px, 0, 0);
  return out;
}

/** the cut-out made to end at the feet: padded with nothing below when the photo cut them off, trimmed when the mask
 *  runs below them (a shadow); fx = the feet across it. No feet found: the cut-out's own bottom, feet in the middle */
function onFeet(cut, foot) {
  const [x0, y0, x1, y1] = cut.box, bh = y1 - y0;
  if (!foot) return { canvas: cut.canvas, fx: 0.5 };
  const bottom = Math.min(Math.max(foot[1], y0 + bh * 0.4), y0 + bh * 6);   // a wild guess is kept within reason (6: a photo cut off at the chest)
  const out = document.createElement('canvas'); out.width = cut.canvas.width; out.height = Math.round(bottom - y0);
  out.getContext('2d').drawImage(cut.canvas, 0, 0);
  return { canvas: out, fx: Math.min(1, Math.max(0, (foot[0] - x0) / (x1 - x0))) };
}

export function createCutouts({ root, bar, meta, id, api, toast, getViewer, getCam, getGround, capture }) {
  let list = Array.isArray(meta.cutouts) ? meta.cutouts : [];
  const ents = new Map();                            // id -> { ent, quads, mats, texs, src (the untouched cut-out) }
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
      + list.map((c, i) => `<div class="cut-item" data-id="${c.id}"><div class="cut-row"><b>${i + 1}</b>
        <button data-a="move" aria-pressed="${placing === c.id}">${placing === c.id ? '바닥을 누르세요' : '옮기기'}</button>
        <button data-a="down" title="작게">−</button><span>${c.h.toFixed(2)} m</span><button data-a="up" title="크게">+</button>
        <button data-a="face" title="지금 카메라 쪽으로 돌리기">돌리기</button><button data-a="arrows" aria-pressed="${fixing === c.id}" title="화살표로 위치 · 각도 · 크기 조절">화살표</button><button data-a="del" class="cut-del" title="지우기">✕</button></div>
        ${fixing === c.id ? `<div class="cut-row cut-tools">${[['t', '이동'], ['r', '회전'], ['s', '크기']].map(([k, t]) => `<button data-a="tool" data-t="${k}" aria-pressed="${tool === k}">${t}</button>`).join('')}<button data-a="arrows">끝</button><small>색 화살표 · 고리 · 상자를 끌어 조절</small></div>` : ''}
        <label class="cut-mix">빛 맞춤<input type="range" data-a="mix" min="0" max="100" value="${Math.round((c.mix ?? MIX) * 100)}"><button data-a="remeasure" title="지금 자리의 빛을 다시 읽기">다시 읽기</button></label></div>`).join('')
      + '<p class="cut-note">빛 맞춤: 사람의 색을 주변 장면의 색에 맞춥니다. 사진 한 장에 여러 사람이 있으면 한 장의 카드로 섭니다.</p>';
  }
  const itemOf = (e) => list.find((x) => x.id === e.target.closest('.cut-item')?.dataset.id);
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('button[data-a]')?.dataset.a, c = itemOf(e); if (!a || !c) return;
    if (a === 'move') { placing = placing === c.id ? null : c.id; render(); }
    if (a === 'up' || a === 'down') { c.h = Math.round(Math.max(0.3, Math.min(5, c.h + (a === 'up' ? 0.05 : -0.05))) * 100) / 100; place(c); render(); save(); }
    if (a === 'face') { faceCamera(c); place(c); save(); if (fixing === c.id) useTool(tool); }
    if (a === 'arrows') startFix(c);
    if (a === 'tool') useTool(e.target.closest('[data-t]').dataset.t);
    if (a === 'remeasure') measure(c).then(save);
    if (a === 'del') remove(c);
  });
  panel.addEventListener('input', (e) => {
    const c = e.target.dataset.a === 'mix' && itemOf(e); if (!c) return;
    c.mix = +e.target.value / 100; tone(c); save();
  });

  // ---------------------------------------------------------------- the cards in the scene
  let shadowMat = null, shadowLayer = null;
  /** a soft dark ellipse for under the feet (one texture, material and layer for every card). Its own layer, drawn
   *  after the splats: in the scene's layer the floor splats were drawn over it */
  function shadowMaterial(app) {
    if (shadowMat) return shadowMat;
    shadowLayer = new Layer({ name: 'cutout-shadow' });
    app.scene.layers.push(shadowLayer);
    const cc = getCam().camera; cc.layers = [...cc.layers, shadowLayer.id];
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,.78)'); gr.addColorStop(0.35, 'rgba(0,0,0,.55)'); gr.addColorStop(0.7, 'rgba(0,0,0,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const tex = new Texture(app.graphicsDevice, { name: 'cut-shadow', width: 128, height: 128, format: PIXELFORMAT_SRGBA8, mipmaps: true });
    tex.setSource(cv);
    const m = shadowMat = new StandardMaterial();
    m.useLighting = false; m.useSkybox = false; m.useFog = false;
    m.diffuse = new Color(0, 0, 0); m.emissive = new Color(0, 0, 0);
    m.opacityMap = tex; m.opacityMapChannel = 'a'; m.blendType = BLEND_NORMAL; m.depthWrite = false;
    m.update();
    return m;
  }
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
    const texs = [texOf(toned(canvas, c.match, c.mix ?? MIX)), texOf(silhouette(canvas))], mats = [material(texs[0], CULLFACE_BACK), material(texs[1], CULLFACE_FRONT)];
    const ent = new Entity('cutout'), quads = [];
    for (const m of mats) {
      const quad = new Entity('cutout-quad');
      quad.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
      quad.render.material = m;
      quad.setLocalEulerAngles(90, 0, 0);            // the plane (facing +Y) stands up, facing +Z
      ent.addChild(quad); quads.push(quad);
    }
    // shortcut: the shadow is blended over everything drawn before it, so a tree trunk standing in front of the feet
    // gets it too (splats write no depth; the card does, so the person's own legs stay clear); fine in the open
    const shadow = new Entity('cutout-shadow');
    const sm = shadowMaterial(app);
    shadow.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false, layers: [shadowLayer.id] });
    shadow.render.material = sm;
    ent.addChild(shadow);
    app.root.addChild(ent);
    ents.set(c.id, { ent, quads, shadow, mats, texs, src: canvas });
    place(c);
  }
  /** size, feet and turn from the record */
  function place(c) {
    const e = ents.get(c.id); if (!e) return;
    const h = c.h / scale(), w = h * c.aspect, sw = Math.max(w * 1.6, h * 0.45);
    for (const q of e.quads) { q.setLocalScale(w, 1, h); q.setLocalPosition((0.5 - (c.fx ?? 0.5)) * w, h / 2, 0); }   // feet on the spot
    e.shadow.setLocalScale(sw, 1, sw * 0.6);
    e.shadow.setLocalPosition(0, 0.01 / scale(), 0);  // just above the floor
    e.ent.setPosition(c.feet[0], c.feet[1], c.feet[2]);
    const r = c.rot || [0, c.yaw, 0];
    e.ent.setEulerAngles(r[0], r[1], r[2]);
    e.ent.setLocalScale(1, 1, 1);                    // a size from the 크기 gizmo has gone into c.h
    getViewer().app.renderNextFrame = true;
  }
  function tone(c) {
    const e = ents.get(c.id); if (!e) return;
    e.texs[0].setSource(toned(e.src, c.match, c.mix ?? MIX));
    getViewer().app.renderNextFrame = true;
  }
  /** read the scene's colours around where the card stands (the card hidden), then tone the card to them */
  async function measure(c) {
    const e = ents.get(c.id), cam = getCam(); if (!e || !cam || !capture) return;
    const W = root.clientWidth, H = root.clientHeight, w = 320, h = Math.max(1, Math.round(w * H / W)), k = w / W;
    e.ent.enabled = false;
    let cv;
    try { cv = await capture(w, h); } catch (err) { console.warn(err); return; } finally { e.ent.enabled = true; getViewer().app.renderNextFrame = true; }
    // the card's box on screen, widened: the scene right around and behind the person
    const hh = c.h / scale(), fw = cam.forward, pos = cam.getPosition();
    const ahead = (p) => (p[0] - pos.x) * fw.x + (p[1] - pos.y) * fw.y + (p[2] - pos.z) * fw.z > 0.05;
    const top = [c.feet[0], c.feet[1] + hh, c.feet[2]];
    let x0 = 0, y0 = 0, x1 = w, y1 = h;
    if (ahead(c.feet) && ahead(top)) {
      const f = cam.camera.worldToScreen(new Vec3(...c.feet)), t = cam.camera.worldToScreen(new Vec3(...top));
      const ph = Math.abs(f.y - t.y) * k, cx = f.x * k, half = Math.max(12, ph * c.aspect * 1.4);
      x0 = Math.max(0, Math.round(cx - half)); x1 = Math.min(w, Math.round(cx + half));
      y0 = Math.max(0, Math.round(t.y * k - ph * 0.1)); y1 = Math.min(h, Math.round(f.y * k + ph * 0.1));
      if (x1 - x0 < 8 || y1 - y0 < 8) { x0 = 0; y0 = 0; x1 = w; y1 = h; }      // off screen: the whole view
    }
    const tgt = stats(cv.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data);
    const sd = e.src.getContext('2d').getImageData(0, 0, e.src.width, e.src.height).data;
    const src = stats(sd, { alpha: true, step: Math.max(1, Math.floor(sd.length / 4 / 200000)) });
    if (!tgt || !src) return;
    c.match = { sm: src.m.map(r1), ss: src.s.map(r1), tm: tgt.m.map(r1), ts: tgt.s.map(r1) };
    tone(c);
  }
  function faceCamera(c) {
    const p = getCam().getPosition();
    c.yaw = Math.round(Math.atan2(p.x - c.feet[0], p.z - c.feet[2]) * 180 / Math.PI * 10) / 10;
    delete c.rot;                                    // upright again
  }

  // ---------------------------------------------------------------- 화살표: the engine's gizmos move / turn / size a card
  let gz = null, fixing = null, tool = 't';         // fixing: the card id; tool: t (이동) · r (회전) · s (크기)
  function gizmos() {
    if (gz) return gz;
    const app = getViewer().app, cc = getCam().camera, layer = Gizmo.createLayer(app);
    cc.layers = [...cc.layers, layer.id];
    gz = { t: new TranslateGizmo(cc, layer), r: new RotateGizmo(cc, layer), s: new ScaleGizmo(cc, layer) };
    gz.s.uniform = true;                             // one size for the whole card
    for (const g of Object.values(gz)) { g.size = 1.6; g.on('transform:end', fromGizmo); }
    app.on('update', () => { if (fixing) app.renderNextFrame = true; });   // the viewer draws on demand
    // a press on an arrow is the arrow's alone: the viewer's camera listens on the same canvas, before the gizmo, so the
    // press is caught on the way down (capture) and handed to the gizmo only.
    // shortcut: uses the gizmo's private _getSelection/_onPointerDown (engine 2.24, as Into the Frame); recheck on updates
    root.addEventListener('pointerdown', (e) => {
      const g = fixing && gz[tool];
      if (!g || e.target !== app.graphicsDevice.canvas || !g._getSelection(e.offsetX, e.offsetY)[0]) return;
      e.stopPropagation();
      g._onPointerDown(e);
    }, true);
    return gz;
  }
  function useTool(t) {
    tool = t;
    const g = gizmos(), node = fixing && ents.get(fixing)?.ent;
    for (const [k, x] of Object.entries(g)) { x.detach(); if (k === t && node) x.attach([node]); }
    render();
  }
  function startFix(c) {
    fixing = fixing === c.id ? null : c.id; placing = null;
    if (fixing) useTool(tool);
    else { for (const x of Object.values(gz || {})) x.detach(); render(); }
  }
  /** after a drag: the card's new place, turn and size into its record */
  function fromGizmo() {
    const c = list.find((x) => x.id === fixing), e = c && ents.get(c.id); if (!e) return;
    const p = e.ent.getPosition(), r = e.ent.getEulerAngles(), k = e.ent.getLocalScale().x;
    const moved = Math.hypot(p.x - c.feet[0], p.z - c.feet[2]) > 1e-3;
    c.feet = [p.x, p.y, p.z].map(r4); c.rot = [r.x, r.y, r.z].map(r1); c.yaw = c.rot[1];
    if (Math.abs(k - 1) > 1e-4) c.h = Math.round(Math.max(0.3, Math.min(5, c.h * k)) * 100) / 100;
    place(c); useTool(tool); save();
    if (moved) measure(c).then(save);              // a new spot: read its light again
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
    // a phone photo (up to 48 MP) is cut at most 2048 px long: full size, the copies in cutPeople stalled the page
    const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight)), small = document.createElement('canvas');
    small.width = Math.round(img.naturalWidth * k); small.height = Math.round(img.naturalHeight * k);
    small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
    let cut = null;
    try { cut = await cutPeople(small); } catch (e) { console.error(e); toast(`사람을 오려 내지 못했습니다: ${e.message}`); return; }
    finally { URL.revokeObjectURL(img.src); }
    if (!cut) { toast('사진에서 사람을 찾지 못했습니다'); return; }
    let foot = null;
    try { foot = await feetOf(small, cut.box); } catch (e) { console.warn(e); }
    const card = onFeet(cut, foot);
    const c = { id: uid(), feet: ahead(), fx: r4(card.fx), h: 1.7, yaw: 0, aspect: r4(card.canvas.width / card.canvas.height), mix: MIX };
    faceCamera(c);
    const blob = await new Promise((ok) => card.canvas.toBlob(ok, 'image/png'));
    await api.putBlob(id, `cut-${c.id}`, blob).catch((e) => toast(`사진을 저장하지 못했습니다: ${e.message}`));
    list = [...list, c];
    make(c, card.canvas); render();
    await measure(c); save();
    toast('사람을 세웠습니다. 옮기기 · 크기로 자리를 잡고, 카메라 모드에서 찍어 보세요');
  }
  async function remove(c) {
    const e = ents.get(c.id);
    if (e) { e.ent.destroy(); e.mats.forEach((m) => m.destroy()); e.texs.forEach((t) => t.destroy()); ents.delete(c.id); }
    list = list.filter((x) => x.id !== c.id);
    if (placing === c.id) placing = null;
    if (fixing === c.id) { fixing = null; for (const x of Object.values(gz || {})) x.detach(); }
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
    place(c); render();
    measure(c).then(save);
  }, true);
  window.addEventListener('keydown', (e) => { if (placing && e.code === 'Escape') { placing = null; render(); e.stopImmediatePropagation(); } }, true);

  render();
  return { load, get list() { return list; } };
}
