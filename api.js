// Scenes are static files: scenes/<id>/meta.json, thumb.jpg, scene/ (LOD + SOG, converted with Previz).
// What a visitor changes stays in this browser: scene settings and the design (geo, ground, view, shots, people) in
// localStorage, the shots' pictures in IndexedDB. No server, no accounts.
const key = (id) => `scene-memory:${id}`;
const saved = (id) => JSON.parse(localStorage.getItem(key(id)) || '{}');

/** paths in meta are relative to the site */
export const url = (p) => p;

export async function get(id) {
  const r = await fetch(`scenes/${encodeURIComponent(id)}/meta.json`);
  if (!r.ok) return null;
  return { ...(await r.json()), ...saved(id) };
}

/** keep changes ({ geo }, { ground }, { view }, { shots }, { people } …) for this scene; returns everything kept */
export async function update(id, changes) {
  const m = { ...saved(id), ...changes };
  localStorage.setItem(key(id), JSON.stringify(m));
  return m;
}

// ---------------------------------------------------------------- shot pictures (IndexedDB, keyed "<scene>/<shot>")
const db = new Promise((ok, no) => {
  const r = indexedDB.open('scene-memory', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('shots');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function store(mode, fn) {
  const t = (await db).transaction('shots', mode), q = fn(t.objectStore('shots'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onerror = () => no(t.error); });
}
const urls = new Map();                          // "<scene>/<shot>" -> object URL, so <img> can show it right away
function setUrl(k, blob) { if (urls.has(k)) URL.revokeObjectURL(urls.get(k)); urls.set(k, URL.createObjectURL(blob)); }

// shortcut: pictures of shots dropped from the list stay in IndexedDB; clear site data if it ever grows too big
export async function putShot(id, sid, blob) {
  await store('readwrite', (s) => s.put(blob, `${id}/${sid}`));
  setUrl(`${id}/${sid}`, blob);
}
export const shotUrl = (id, s) => urls.get(`${id}/${s.id}`) || '';
// other pictures of a scene (people cut out of photos: cutout.js), same store
export const putBlob = (id, k, blob) => store('readwrite', (s) => s.put(blob, `${id}/${k}`));
export const getBlob = (id, k) => store('readonly', (s) => s.get(`${id}/${k}`));
export const dropBlob = (id, k) => store('readwrite', (s) => s.delete(`${id}/${k}`));
/** before the list is drawn: the saved pictures of these shots */
export async function loadShots(id, shots) {
  for (const s of shots) {
    const blob = await store('readonly', (st) => st.get(`${id}/${s.id}`)).catch(() => null);
    if (blob) setUrl(`${id}/${s.id}`, blob);
  }
}
