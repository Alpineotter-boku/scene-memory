// Saved camera angles ("컷"), like a director's viewfinder app (Artemis, Cadrage): in camera mode the shutter saves
// the frame with a label (1, 2, 3 … or 3A) and a colour. The list on the right shows them; a click flies the camera
// back there with that lens and aspect. In the scene each shot is a camera marker in its colour: its label, which way
// it looks (the frame's corners), and a dashed line down to the floor with its height.
// Heights need the floor (one click). Scene units are taken as metres; "거리 맞추기" corrects that with a known length.
// A tilted capture is set level with three floor points or a pillar (bottom, top), previewed before it is saved.
// A shot's GPS position comes from the scene's location and north (sun path) plus the GPS anchor (default: origin);
// it opens in Google Maps (the app on phones), copies as text,.
// Shots can also be moved, turned and added in the plan view (design.js, through update / add below): their pictures
// are rendered again from their own pose (renderPose), with the people standing in the scene drawn in.
// Stored with the scene: meta.shots [{ id, n, color, eye, target, lens, aspect, v }], meta.ground { y, scale,
// scale_set, anchor }, pictures (the frame only) as shots/<id>.jpg; the info bar is drawn when a picture is downloaded,
// so it always shows the current label, colour and height.

import { sceneToGps, sceneBearing, googleMapsUrl, LEVEL0, qToUp, qAngle, levelThen, levelMove } from './geo.js';

const SENSOR_W = 24.89;                       // Super 35, as camera mode
const RAD = Math.PI / 180;
const ASPECT_NAME = { '2.39': '2.39 : 1', '2.00': '2 : 1', '1.85': '1.85 : 1', '1.78': '16 : 9', '1.33': '4 : 3', '1.00': '1 : 1', '0.5625': '9 : 16' };
const COLORS = ['#ff5a5f', '#ffb020', '#3ecf8e', '#3fa7ff', '#a77bff', '#ff7ac6', '#2dd4cf', '#c6e04a'];
const ICON = '<svg viewBox="0 0 20 20"><rect x="2.5" y="3" width="9" height="6"/><rect x="2.5" y="11" width="9" height="6"/><path d="M14 6h4M14 14h4"/></svg>';
const pad2 = (n) => String(n).padStart(2, '0');
const uid = () => (Math.random().toString(36).slice(2) + '00000000').slice(0, 8);
const hfovDeg = (mm) => 2 * Math.atan(SENSOR_W / (2 * mm)) / RAD;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const label = (s) => (/^\d$/.test(s.n) ? pad2(s.n) : String(s.n));
const colorOf = (s) => s.color || COLORS[((parseInt(s.n, 10) || 1) - 1) % COLORS.length];
const ink = (hex) => { const v = parseInt(hex.slice(1), 16); return ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000 > 150 ? '#111' : '#fff'; };
const ymdhm = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

export function createShots({ root, ui, bar, meta, id, api, toast, getViewer, getCam, getGeo, canWrite, cam, drawPeople, marks, setLevel, calib }) {
  let shots = Array.isArray(meta.shots) ? meta.shots.slice() : [];
  let ground = meta.ground || null;
  let open = false, active = null, editing = null, busy = false, picking = null, firstPoint = null, lastKey = '';
  let entered = null;                  // the shot last opened from the list: the shutter offers to overwrite it

  // ---------------------------------------------------------------- DOM
  const canvas = document.createElement('canvas');
  canvas.className = 'shots-canvas';
  root.insertBefore(canvas, ui);
  const panel = document.createElement('aside');
  panel.className = 'shots'; panel.hidden = true;
  panel.innerHTML = `
    <div class="shots-head"><b>컷</b><span id="shotsCount"></span><button class="sun-x" title="닫기" aria-label="닫기">✕</button></div>
    <ol id="shotsList" class="shots-list"></ol>
    <p id="shotsEmpty" class="shots-empty">카메라 모드(C)에서 셔터를 누르면<br>지금 앵글이 번호와 함께 저장됩니다.</p>`;
  root.appendChild(panel);
  // the floor, scale, level and GPS anchor are set in the 장면 보정 panel (sun.js), not with the shots
  calib.querySelector('#calibGround').innerHTML = `
    <details name="calib" class="sun-setup"><summary>수평 맞추기<span id="levelSum"></span></summary>
      <p class="sun-note">기울게 찍힌 장면을 바로 세웁니다. 찍은 점은 미리 보여 준 뒤 저장합니다.</p>
      <div class="shots-row" id="levelBtns"><button id="planeBtn" class="sun-chip" title="평평한 바닥 세 곳을 찍으면 그 면이 수평이 되도록 장면을 돌립니다">수평: 바닥 3점</button><button id="pillarBtn" class="sun-chip" title="기둥·벽 모서리의 아래와 위를 찍으면 그 선이 수직이 되도록 장면을 돌립니다">수평: 기둥 2점</button></div></details>
    <details name="calib" class="sun-setup"><summary>바닥 · 거리<span id="floorSum"></span></summary>
      <p id="groundInfo" class="sun-note"></p>
      <div class="shots-row" id="groundBtns"><button id="floorBtn" class="sun-chip">바닥 찍기</button><button id="scaleBtn" class="sun-chip">거리 맞추기</button></div></details>`;
  calib.querySelector('#calibAnchor').innerHTML = `
    <details name="calib" class="sun-setup"><summary>GPS 기준점<span id="anchorSum"></span></summary>
      <p class="sun-note">위의 위도·경도가 장면의 어느 지점인지 찍습니다 (촬영을 시작한 곳 등). 안 찍으면 장면 원점.</p>
      <div class="shots-row" id="anchorRow"><button id="anchorBtn" class="sun-chip" title="GPS 위치(촬영을 시작한 곳 등)에 해당하는 지점을 찍습니다">기준점 찍기</button></div></details>`;
  const q = (s) => panel.querySelector(s) || calib.querySelector(s);
  for (const t of ['keydown', 'keyup']) panel.addEventListener(t, (e) => { if (e.target.tagName === 'INPUT') e.stopPropagation(); });
  const shutter = document.createElement('button');
  shutter.className = 'shutter'; shutter.title = '이 앵글 저장 (Enter)'; shutter.setAttribute('aria-label', '이 앵글 저장');
  document.getElementById('cam').appendChild(shutter);
  const btn = document.createElement('button');
  btn.className = 'sse-controlButton pv-btn'; btn.id = 'shotsBtn'; btn.title = '컷 목록'; btn.innerHTML = ICON;
  bar.appendChild(btn);

  btn.addEventListener('click', () => setOpen(!open));
  q('.sun-x').addEventListener('click', () => setOpen(false));
  shutter.addEventListener('click', () => snap());
  q('#floorBtn').addEventListener('click', () => startPick('floor'));
  q('#scaleBtn').addEventListener('click', () => startPick('scale'));
  q('#anchorBtn').addEventListener('click', () => startPick('anchor'));
  q('#planeBtn').addEventListener('click', () => startPick('plane'));
  q('#pillarBtn').addEventListener('click', () => startPick('pillar'));
  q('#shotsList').addEventListener('click', (e) => {
    const li = e.target.closest('li'); if (!li) return;
    const s = shots.find((x) => x.id === li.dataset.id); if (!s) return;
    const sw = e.target.closest('[data-color]');
    if (sw) edit(s, { color: sw.dataset.color });
    else if (e.target.closest('.shot-edit-box')) return;
    else if (e.target.closest('.shot-del')) remove(s);
    else if (e.target.closest('.shot-dl')) download(s);
    else if (e.target.closest('.shot-map')) openMap(s);
    else if (e.target.closest('.shot-copy')) { const g = gpsOf(s.eye); if (g) copy(`${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}`, `컷 ${s.n} 위치를 복사했습니다`); }
    else if (e.target.closest('.shot-pen')) { editing = editing === s.id ? null : s.id; renderList(); }
    else go(s);
  });
  q('#shotsList').addEventListener('change', (e) => {
    const s = shots.find((x) => x.id === e.target.closest('li')?.dataset.id); if (!s) return;
    if (e.target.name === 'n') {
      const n = e.target.value.trim();
      if (/^[0-9A-Za-z-]{1,6}$/.test(n)) edit(s, { n }); else { toast('번호는 영문·숫자 6자까지 (예: 3, 3A)'); e.target.value = s.n; }
    } else if (e.target.name === 'color') edit(s, { color: e.target.value });
  });

  function setOpen(v) {
    open = v;
    panel.hidden = !open;
    btn.classList.toggle('pv-on', open);
    document.body.classList.toggle('shots-open', open);
    if (cam.state.on) cam.layout();
    redraw();
  }
  function redraw() { lastKey = ''; const v = getViewer(); if (v) v.app.renderNextFrame = true; }

  // ---------------------------------------------------------------- height and GPS
  const scale = () => (ground && ground.scale) || 1;                     // metres per scene unit
  function height(eye) { return ground ? `${((eye[1] - ground.y) * scale()).toFixed(2)} m` : null; }
  /** Latitude / longitude of a scene point: the scene's GPS location is at the anchor, north per the sun path. */
  const gpsOf = (p) => sceneToGps(p, getGeo(), ground);
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); } catch (e) { prompt('복사해서 쓰세요', text); }
  }

  // ---------------------------------------------------------------- list
  function renderList() {
    const w = canWrite(), hasGeo = !!gpsOf([0, 0, 0]);
    q('#shotsCount').textContent = shots.length ? `${shots.length}개` : '';
    q('#shotsEmpty').hidden = shots.length > 0;
    q('#shotsList').innerHTML = shots.map((s) => {
      const h = height(s.eye), c = colorOf(s);
      return `<li data-id="${s.id}" class="${s.id === active ? 'on' : ''}" style="--c:${c};--ink:${ink(c)}">
        <button class="shot-img" title="컷 ${esc(s.n)}로 이동"><img src="${esc(api.shotUrl(id, s))}" alt="컷 ${esc(s.n)}" loading="lazy"><b>${esc(label(s))}</b></button>
        <div class="shot-meta"><span>${s.locked ? '<i class="lock" title="고정됨">●</i>' : ''}${s.lens}mm · ${ASPECT_NAME[s.aspect] || s.aspect}${h ? ` · ${h}` : ''}</span>
          ${hasGeo ? '<button class="shot-map" title="Google 지도에서 카메라 위치 열기" aria-label="지도">지도</button><button class="shot-copy" title="GPS 좌표 복사" aria-label="좌표 복사">복사</button>' : ''}
          <button class="shot-dl" title="이미지 받기" aria-label="이미지 받기">↓</button>
          ${w ? '<button class="shot-pen" title="번호·색 바꾸기" aria-label="번호·색 바꾸기">✎</button><button class="shot-del" title="지우기" aria-label="지우기">✕</button>' : ''}</div>
        ${editing === s.id && w ? `<div class="shot-edit-box"><label>번호 <input name="n" value="${esc(s.n)}" maxlength="6"></label>
          <span class="swatches">${COLORS.map((k) => `<button data-color="${k}" style="background:${k}" aria-label="색 ${k}" aria-pressed="${k === c}"></button>`).join('')}
          <input type="color" name="color" value="${c}" title="다른 색"></span></div>` : ''}
      </li>`;
    }).join('');
    q('#groundInfo').innerHTML = !ground ? '높이 기준: <b>바닥 미지정</b> — 바닥을 한 번 찍으면 카메라 높이가 표시됩니다.'
      : `높이 기준: 바닥 지정됨 · ${ground.scale_set ? `축척 맞춤 (장면 1 = ${(+ground.scale).toPrecision(3)} m)` : '장면 단위 = m (실제와 다르면 거리 맞추기)'}`;
    // menu titles show where each stands, so the closed menus still tell it
    q('#levelSum').textContent = ground?.level ? `${qAngle(ground.level).toFixed(1)}° 보정됨` : '안 함';
    q('#floorSum').textContent = !ground ? '바닥 미지정' : ground.scale_set ? '바닥 · 축척 맞춤' : '바닥 지정됨';
    q('#anchorSum').textContent = ground?.anchor ? '지정됨' : '장면 원점';
    q('#groundBtns').hidden = q('#levelBtns').hidden = q('#anchorRow').hidden = !w;
    q('#scaleBtn').disabled = q('#anchorBtn').disabled = !ground;
  }

  async function saveList(list) {
    const m = await api.update(id, { shots: list });
    shots = Array.isArray(m.shots) ? m.shots : list;
    meta.shots = shots;
    renderList(); redraw();
  }
  async function edit(s, changes) {
    try { await saveList(shots.map((x) => (x.id === s.id ? { ...x, color: colorOf(x), ...changes } : x))); }
    catch (e) { toast(`바꾸지 못했습니다: ${e.message}`); }
  }

  // ---------------------------------------------------------------- save a shot
  async function snap() {
    if (!cam.state.on || busy) return;
    if (!canWrite()) { toast('보기 전용 설계입니다. 내 설계에서 컷을 저장하세요'); return; }
    busy = true;
    shutter.classList.add('busy');
    try {
      const old = shots.find((x) => x.id === entered);
      if (old) {
        const choice = await ask(`컷 ${esc(old.n)}을(를) 지금 앵글로 덮어쓸까요?`, [['over', '덮어쓰기'], ['new', '새 컷으로 저장'], ['cancel', '취소']]);
        if (choice === 'cancel') return;
        if (choice === 'over') {
          cam.flash();
          const pose = { ...cam.currentView(), lens: cam.state.lens, aspect: cam.state.aspect };
          await api.putShot(id, old.id, await picture({ ...old, ...pose }));
          update(old.id, { ...pose, v: Date.now() }, { picture: false });
          active = old.id; renderList();
          toast(`컷 ${old.n}을(를) 덮어썼습니다`);
          return;
        }
      }
      cam.flash();
      const next = shots.reduce((m, x) => Math.max(m, parseInt(x.n, 10) || 0), 0) + 1;
      const s = { id: uid(), n: String(next), color: COLORS[(next - 1) % COLORS.length], ...cam.currentView(), lens: cam.state.lens, aspect: cam.state.aspect, v: Date.now() };
      await api.putShot(id, s.id, await picture(s));
      await saveList([...shots, s]);
      active = s.id; entered = null; renderList();
      if (!open) setOpen(true);
      toast(`컷 ${s.n} 저장했습니다`);
    } catch (e) {
      toast(e.status === 401 || e.status === 403 ? '이 설계를 고칠 권한이 없습니다' : `저장하지 못했습니다: ${e.message}`);
    } finally {
      busy = false; shutter.classList.remove('busy');
    }
  }

  /** The shot's frame, rendered from its own pose with its lens (1600 px on the long side), people drawn in. */
  async function picture(s) {
    const c = await cam.renderPose(s);
    drawPeople?.(c.getContext('2d'), projector(s, c.width, c.height));
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  }
  /** Scene point -> pixel in a shot's picture (w x h), or null behind the lens. */
  function projector(s, w, h) {
    const f = norm(sub(s.target, s.eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
    const focal = (w / 2) / Math.tan(hfovDeg(s.lens) * RAD / 2);
    return (p) => {
      const d = sub(p, s.eye), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
      if (z < 0.05) return null;
      return [w / 2 + (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) * focal / z, h / 2 - (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) * focal / z];
    };
  }

  // ---------------------------------------------------------------- edits from the plan view (design.js)
  let saveT = 0, renderT = 0;
  const stale = new Set();
  /** Change a shot (pose, lens, lock …): saved shortly after, its picture rendered again once the edits settle.
   *  live: only on screen for now (while dragging); the next update without it saves. */
  function update(sid, changes, { picture: redo = true, live = false } = {}) {
    shots = shots.map((x) => (x.id === sid ? { ...x, color: colorOf(x), ...changes } : x));
    meta.shots = shots;
    if (redo) stale.add(sid);
    redraw();
    if (live) return;
    renderList();
    if (!canWrite()) { toast('보기 전용 설계라 바꾼 내용이 저장되지 않습니다'); return; }
    // saved as they are here (not replaced by the reply: newer edits may have come in meanwhile)
    clearTimeout(saveT); saveT = setTimeout(() => api.update(id, { shots }).catch((e) => toast(`저장하지 못했습니다: ${e.message}`)), 500);
    clearTimeout(renderT); renderT = setTimeout(rerender, 1200);
  }
  async function rerender() {
    for (const sid of [...stale]) {
      stale.delete(sid);
      const s = shots.find((x) => x.id === sid); if (!s) continue;
      try { await api.putShot(id, s.id, await picture(s)); update(sid, { v: Date.now() }, { picture: false }); }
      catch (e) { toast(`그림을 다시 만들지 못했습니다: ${e.message}`); }
    }
  }
  /** A new shot placed in the plan view. */
  async function add(pose) {
    if (!canWrite()) { toast('보기 전용 설계입니다. 내 설계에서 카메라를 추가하세요'); return null; }
    const next = shots.reduce((m, x) => Math.max(m, parseInt(x.n, 10) || 0), 0) + 1;
    const s = { id: uid(), n: String(next), color: COLORS[(next - 1) % COLORS.length], lens: cam.state.lens, aspect: cam.state.aspect, ...pose, v: Date.now() };
    try {
      await api.putShot(id, s.id, await picture(s));
      await saveList([...shots, s]);
      active = s.id; renderList(); if (!open) setOpen(true);
      return s;
    } catch (e) { toast(`추가하지 못했습니다: ${e.message}`); return null; }
  }

  /** The saved frame with an info bar under it: label in its colour, lens, aspect, height, GPS, scene, time. */
  async function withBar(s) {
    const img = await createImageBitmap(await (await fetch(api.shotUrl(id, s))).blob());
    const cw = img.width, ch = img.height, u = cw / 1600;
    const barH = Math.round(92 * u);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch + barH;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    g.fillStyle = '#0b0b0b'; g.fillRect(0, ch, cw, barH);
    const font = (px, w) => `${w} ${Math.round(px * u)}px Pretendard, -apple-system, "Segoe UI", "Malgun Gothic", sans-serif`;
    const mid = ch + barH / 2, col = colorOf(s);
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = font(44, 800);
    const t = `#${label(s)}`, tw = g.measureText(t).width;
    g.fillStyle = col; g.beginPath(); g.roundRect(24 * u, mid - 30 * u, tw + 24 * u, 60 * u, 8 * u); g.fill();
    g.fillStyle = ink(col); g.fillText(t, 36 * u, mid + 1 * u);
    let x = 24 * u + tw + 24 * u + 26 * u;
    const put = (text, f, color, gap) => { g.font = f; g.fillStyle = color; g.fillText(text, x, mid); x += g.measureText(text).width + gap * u; };
    put(`${s.lens}mm`, font(32, 700), '#fff', 18);
    put(`${ASPECT_NAME[s.aspect] || s.aspect}  ·  Super 35  ·  수평 ${hfovDeg(s.lens).toFixed(0)}°`, font(21, 500), 'rgba(255,255,255,.62)', 0);
    const h = height(s.eye), gps = gpsOf(s.eye);
    g.textAlign = 'right';
    g.font = font(23, 650); g.fillStyle = '#fff';
    g.fillText(`카메라 높이 ${h || '—'}${gps ? `   ${gps.lat.toFixed(6)}, ${gps.lon.toFixed(6)}` : ''}`, cw - 30 * u, mid - 13 * u);
    g.font = font(17, 500); g.fillStyle = 'rgba(255,255,255,.5)';
    g.fillText(`${meta.name}  ·  ${ymdhm(s.v)}`, cw - 30 * u, mid + 15 * u);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
  }

  // ---------------------------------------------------------------- go to / delete / download / map
  /** A small question over the scene with a few answers (the first is the default). */
  function ask(html, choices, cls = '') {
    return new Promise((res) => {
      const d = document.createElement('div');
      d.className = `pv-ask ${cls}`;
      d.innerHTML = `<p>${html}</p><div>${choices.map(([k, t], i) => `<button data-k="${k}" class="${i ? '' : 'main'}">${t}</button>`).join('')}</div>`;
      root.appendChild(d);
      const done = (k) => { d.remove(); res(k); };
      d.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) done(b.dataset.k); });
      d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') done('cancel'); });
      d.querySelector('button').focus();
    });
  }

  function go(s) {
    const v = getViewer(); if (!v?.annotations) return;
    active = s.id; entered = s.id;
    cam.state.aspect = s.aspect; cam.state.lens = s.lens;
    if (cam.state.on) cam.layout(); else cam.enter();
    // shortcut: the viewer's handle has no "fly to this pose", so lend it a one-off annotation (its hotspots are built
    // once at load, so none appears) and take it back; use a real API if a later supersplat-viewer adds one
    const anns = v.annotations;
    anns.push({ position: s.target, camera: { initial: { position: s.eye, target: s.target, fov: 60 } } });
    try { v.selectAnnotation(anns.length - 1); } finally { anns.pop(); v.state.selectedAnnotation = null; }
    renderList(); redraw();
  }
  async function remove(s) {
    if (!confirm(`컷 ${s.n}을 지울까요?`)) return;
    try { await saveList(shots.filter((x) => x.id !== s.id)); } catch (e) { toast(`지우지 못했습니다: ${e.message}`); }
  }
  async function download(s) {
    try {
      const blob = await withBar(s);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `${meta.name}_컷${label(s)}.jpg`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast(`받지 못했습니다: ${e.message}`); }
  }
  function openMap(s) {
    const p = gpsOf(s.eye);
    if (!p) { toast('장면의 위도·경도가 아직 없습니다: 장면 보정 → 위치에서 한 번만 정해 주세요'); return; }
    window.open(googleMapsUrl(p.lat, p.lon), '_blank', 'noopener');      // phones: the Google Maps app when installed
  }

  // ---------------------------------------------------------------- floor, scale, GPS anchor: clicks on the scene
  const PICK_HINT = { floor: '바닥을 클릭하세요', scale: '길이를 아는 두 점 중 첫 점을 클릭하세요', anchor: 'GPS 위치(촬영 시작 지점 등)를 클릭하세요',
    plane: '평평한 바닥의 서로 떨어진 세 곳을 차례로 클릭하세요 (1/3)', pillar: '기둥이나 벽 모서리의 아래쪽을 클릭하세요' };
  let pts = [];                        // levelling: the points clicked so far
  const picked = () => (picking === 'scale' ? (firstPoint ? [firstPoint] : []) : picking ? pts : []);
  function startPick(kind) {
    picking = kind; firstPoint = null; pts = []; mouse = null;
    root.classList.add('pv-picking');
    toast(`${PICK_HINT[kind]} (Esc: 취소)`);
  }
  function stopPick() { picking = null; firstPoint = null; pts = []; root.classList.remove('pv-picking'); redraw(); }
  let down = null, mouse = null;      // mouse: the pointer over the canvas while picking, for the line to the next point
  root.addEventListener('pointermove', (e) => {
    if (!picking || !picked().length) return;
    const r = canvas.getBoundingClientRect(); mouse = [e.clientX - r.left, e.clientY - r.top]; redraw();
  });
  root.addEventListener('pointerleave', () => { if (mouse) { mouse = null; redraw(); } });
  // ours before the viewer's (capture on its root), so a pick click does not also orbit or fly
  for (const t of ['pointerdown', 'pointerup', 'click', 'dblclick']) {
    root.addEventListener(t, (e) => {
      if (!picking || e.target.tagName !== 'CANVAS') return;
      e.stopImmediatePropagation(); e.preventDefault();
      if (t === 'pointerdown') down = [e.clientX, e.clientY];
      if (t === 'pointerup' && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) pickAt(e);
    }, true);
  }
  window.addEventListener('keydown', (e) => { if (picking && e.code === 'Escape') { stopPick(); e.stopImmediatePropagation(); } }, true);

  async function pickAt(e) {
    const r = e.target.getBoundingClientRect();
    const hit = await getViewer()?.picker?.pickSurface((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (!hit) { toast('표면을 찾지 못했습니다. 조금 다른 곳을 클릭해 보세요'); return; }
    const p = [hit.position.x, hit.position.y, hit.position.z];
    if (picking === 'floor') { stopPick(); return saveGround({ scale: 1, scale_set: false, ...(ground || {}), y: p[1] }); }
    if (picking === 'anchor') { stopPick(); return saveGround({ ...ground, anchor: [p[0], p[2]] }); }
    if (picking === 'plane' || picking === 'pillar') {
      pts.push(p); redraw();
      if (picking === 'plane' && pts.length < 3) { toast(`다음 바닥 점을 클릭하세요 (${pts.length + 1}/3)`); return; }
      if (picking === 'pillar' && pts.length < 2) { toast('같은 기둥의 위쪽을 클릭하세요'); return; }
      const kind = picking, [a, b, c] = pts;
      stopPick();
      return previewLevel(kind, a, b, c);
    }
    if (!firstPoint) { firstPoint = p; redraw(); toast('이제 두 번째 점을 클릭하세요'); return; }
    const units = Math.hypot(p[0] - firstPoint[0], p[1] - firstPoint[1], p[2] - firstPoint[2]);
    stopPick();
    const m = parseFloat(String(prompt('찍은 두 점 사이의 실제 거리 (m)', (units * scale()).toFixed(2)) || '').replace(',', '.'));
    if (!(m > 0) || !(units > 1e-6)) return;
    saveGround({ ...ground, scale: m / units, scale_set: true });
  }
  /** turn the scene so the clicked floor (three points) is flat or the pillar (two points) is upright, show it, then save or undo */
  async function previewLevel(kind, a, b, c) {
    let up, pivot;
    if (kind === 'plane') {
      up = cross(sub(b, a), sub(c, a));
      pivot = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
    } else { up = sub(b, a); pivot = a[1] <= b[1] ? a : b; }
    if (Math.hypot(...up) < 1e-9) { toast('점들이 너무 가깝거나 한 줄 위에 있습니다. 다시 해 주세요'); return; }
    if (up[1] < 0) up = up.map((x) => -x);
    const qd = qToUp(up), deg = qAngle(qd);
    if (deg > 45) { toast(`${deg.toFixed(0)}°나 기울어 있습니다. 바닥(또는 기둥)을 제대로 찍었는지 확인해 주세요`); return; }
    const L0 = (ground && ground.level) || LEVEL0, L1 = levelThen(L0, qd, pivot), mv = levelMove(L0, L1);
    setLevel(L1);
    const k = await ask(`수평을 ${deg.toFixed(1)}° 맞췄습니다. 장면이 똑바로 섰나요?<br><small>저장하면 이 장면의 모든 설계(카메라·인물·메모)와 시작 시점도 함께 옮겨집니다.</small>`,
      [['save', '저장'], ['cancel', '되돌리기']], 'pv-ask-top');
    if (k !== 'save') { setLevel(L0); return; }
    const old = ground || { y: pivot[1], scale: 1, scale_set: false };
    const a0 = old.anchor || [0, 0], an = mv([a0[0], old.y, a0[1]]);
    const g = { ...old, level: L1, anchor: [an[0], an[2]], y: kind === 'plane' || !ground ? pivot[1] : mv([pivot[0], old.y, pivot[2]])[1] };
    const ch = { ground: g };
    if (meta.view && meta.view.eye && meta.view.target) ch.view = { eye: mv(meta.view.eye), target: mv(meta.view.target) };
    try { await api.update(id, ch); } catch (e) { setLevel(L0); toast(`저장하지 못했습니다: ${e.message}`); return; }
    toast('수평을 저장했습니다. 다시 불러옵니다…');
    setTimeout(() => location.reload(), 600);      // the open design moves to the new level as it loads (viewer.js)
  }
  async function saveGround(g) {
    try { const m = await api.update(id, { ground: g }); ground = m.ground || g; meta.ground = ground; toast('저장했습니다'); }
    catch (e) { toast(`저장하지 못했습니다: ${e.message}`); }
    renderList(); redraw();
  }

  // ---------------------------------------------------------------- camera markers in the scene (each frame, after the lens)
  function draw() {
    const c = getCam();
    if (!c) return;
    const rect = canvas.getBoundingClientRect(), W = rect.width, H = rect.height, dpr = Math.min(2, window.devicePixelRatio || 1);
    const m = c.getWorldTransform().data, cc = c.camera;
    const key = [open, W, H, cc.fov, cc.orthoHeight, cc.projection, cc.projectionOffset?.x, cc.projectionOffset?.y, JSON.stringify(shots), JSON.stringify(picked()), mouse, active, ground?.y, ground?.scale, ...Array.from(m, (x) => x.toFixed(4))].join(',');
    if (key === lastKey) return;
    lastKey = key;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const pos = c.getPosition(), fw = c.forward, tmp = new pos.constructor(), out = new pos.constructor();
    const proj = (p) => {
      if ((p[0] - pos.x) * fw.x + (p[1] - pos.y) * fw.y + (p[2] - pos.z) * fw.z < 0.02) return null;
      tmp.set(p[0], p[1], p[2]); cc.worldToScreen(tmp, out);
      return [out.x, out.y];
    };
    const seg = (a, b) => { if (a && b) { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } };
    // points clicked so far while picking (levelling, scale): numbered dots joined by a line (a triangle for the floor)
    const pk = picked().map(proj);
    if (pk.length) {
      const m = picking && mouse;                                     // still picking: the next point follows the pointer
      g.beginPath(); pk.forEach((a, i) => seg(a, pk[i + 1] || (pk.length === 3 ? pk[0] : null)));
      if (m) { seg(pk[pk.length - 1], m); if (picking === 'plane' && pk.length === 2) seg(m, pk[0]); }
      g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 5; g.stroke();                          // dark edge: visible on any ground
      g.strokeStyle = '#ffd54a'; g.lineWidth = 2.5; g.setLineDash([8, 5]); g.stroke(); g.setLineDash([]);
      g.font = '800 12px Pretendard, -apple-system, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      pk.forEach((a, i) => { if (!a) return; g.fillStyle = '#ffd54a'; g.strokeStyle = '#111'; g.lineWidth = 2.5; g.beginPath(); g.arc(a[0], a[1], 10, 0, 7); g.fill(); g.stroke(); g.fillStyle = '#111'; g.fillText(String(i + 1), a[0], a[1] + 0.5); });
    }
    if (!open || !shots.length || !marks.cam) return;
    const text = (t, x, y, f, color) => { g.font = f; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y); };
    const font = (px, w = 700) => `${w} ${px}px Pretendard, -apple-system, "Segoe UI", sans-serif`;
    const depth = 0.6 / scale();                                          // frame drawn 0.6 m in front of the lens
    for (const s of shots) {
      const e = s.eye;
      if (Math.hypot(e[0] - pos.x, e[1] - pos.y, e[2] - pos.z) < 0.03) continue;   // we are looking through it
      const f = norm(sub(s.target, e)), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f);
      const tx = Math.tan(hfovDeg(s.lens) * RAD / 2), ty = tx / parseFloat(s.aspect);
      const corner = (sx, sy) => proj(e.map((v, i) => v + depth * (f[i] + sx * tx * rt[i] + sy * ty * up[i])));
      const pe = proj(e), cs = [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)];
      const on = s.id === active, col = colorOf(s);
      // height: dashed line down to the floor
      if (ground) {
        const foot = proj([e[0], ground.y, e[2]]);
        if (pe && foot) {
          g.strokeStyle = col; g.globalAlpha = 0.8; g.lineWidth = 1.2; g.setLineDash([4, 4]);
          g.beginPath(); seg(pe, foot); g.stroke(); g.setLineDash([]);
          g.beginPath(); g.ellipse(foot[0], foot[1], 7, 3, 0, 0, 7); g.stroke(); g.globalAlpha = 1;
          g.textAlign = 'left'; g.textBaseline = 'middle';
          const fl = Math.hypot(foot[0] - pe[0], foot[1] - pe[1]) > 30;   // seen from above the line is short: label beside the camera
          text(height(e), fl ? (pe[0] + foot[0]) / 2 + 8 : pe[0] + 20, fl ? (pe[1] + foot[1]) / 2 : pe[1] + 16, font(13.5, 650), '#fff');
        }
      }
      const ahead = proj([e[0] + f[0], e[1], e[2] + f[2]]);
      if (fw.y < -0.9 && pe && ahead) {
        // seen from above (plan view): the horizontal field of view as a wedge on the floor
        const a = Math.atan2(ahead[1] - pe[1], ahead[0] - pe[0]), hh = hfovDeg(s.lens) * RAD / 2;
        g.fillStyle = col; g.globalAlpha = on ? 0.42 : 0.28;
        g.beginPath(); g.moveTo(pe[0], pe[1]); g.arc(pe[0], pe[1], 70, a - hh, a + hh); g.closePath(); g.fill();
        g.globalAlpha = 1; g.strokeStyle = col; g.lineWidth = on ? 2 : 1.3; g.stroke();
      } else {
        // which way it looks: lines to the frame's corners, the frame, a dot on its top edge
        g.strokeStyle = col; g.lineWidth = on ? 2.2 : 1.4;
        g.beginPath();
        for (const k of cs) seg(pe, k);
        for (let i = 0; i < 4; i++) seg(cs[i], cs[(i + 1) % 4]);
        g.stroke();
        if (cs[0] && cs[1]) { g.fillStyle = col; g.beginPath(); g.arc((cs[0][0] + cs[1][0]) / 2, (cs[0][1] + cs[1][1]) / 2, 2.5, 0, 7); g.fill(); }
      }
      // the camera itself: a body in its colour with its label
      if (pe) {
        g.font = font(14.5, 800);
        const bw = Math.max(30, g.measureText(s.n).width + 14);
        g.fillStyle = col; g.strokeStyle = on ? '#fff' : 'rgba(0,0,0,.55)'; g.lineWidth = on ? 2.5 : 1.2;
        g.beginPath(); g.roundRect(pe[0] - bw / 2, pe[1] - 12, bw, 24, 5); g.fill(); g.stroke();
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = ink(col); g.fillText(String(s.n), pe[0], pe[1] + 0.5);
      }
    }
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

  window.addEventListener('resize', redraw);
  renderList();
  if (shots.length) setOpen(true);
  return {
    draw, snap, setOpen, redraw, refresh: () => { renderList(); redraw(); },
    get open() { return open; }, get picking() { return !!picking; }, get ground() { return ground; },
    get list() { return shots; }, get active() { return active; }, set active(v) { active = v; renderList(); redraw(); },
    update, add, go, colorOf, height, gpsOf, bearing: (s) => sceneBearing(sub(s.target, s.eye), getGeo()),
  };
}
