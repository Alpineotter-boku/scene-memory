# Scene Memory — notes for working on this repo (any computer)

HCI Korea creative award demo: step into a film / drama location's digital twin (3DGS), stand yourself in it like the
protagonist, frame the shot with the camera mode, and keep the picture as a "virtual memory".
Research framing: 디지털 트윈 공간에 들어가 버추얼 메모리를 캡처하는 방식에 관한 연구 (NRF personal-memory grant).
Talk to the owner in Korean; keep UI text Korean.

- Started 2026-12-21 as a copy of Previz (`C:\3DGS_VR_Project\Previz`, history kept) with the server, accounts, upload,
  field map / AR and the plan-view notes (메모 · 화살표 · 자 · 영역) taken out. Previz goes on separately (it is the
  line toward SIGGRAPH Emerging Technologies); don't modify the Previz repo from here.
- People from a photo (2026-12-21, from Into the Frame segment.js / billboard.js): toolbar person+ button → photo →
  MediaPipe cuts the people out in the browser → one card stands on the floor where the view looks, facing the camera.
  No photo registration (정합): placed by hand (옮기기 = click the floor, 키 −/+, 돌리기, ✕). Shot pictures include it.
  Feet: the pose model (vendor/mp/pose_landmarker_full.task, segment.js feetOf) guesses them, also below a photo cut
  off at the knees or waist; the card is padded with nothing down to there, so the cut-off body floats at its true
  height instead of standing on its knees. No body found: the cut-out's bottom.
  To blend in: 빛 맞춤 (per-channel colour transfer toward the scene right around the card, read from a 320 px render
  with the card hidden; slider 0–100 %, 70 % by default; 다시 읽기). A shadow under the feet was tried and removed: photos often
  end above the feet, so the shadow sat at the photo's edge when the card was moved up or down.
- Places: outdoor, deep, layered (the autumn forest was liked best; tourist spots like 광화문 are not). Now one place:
  `scenes/ginkgo` (서울숲 은행나무, `261110 Seoul Forest\[SeoulForest] 03 Ginkgo Tree.ply`, 5.0M splats, 115 MB in 121 files)
  until film locations are scanned. Floor set in meta.json (ground.y 0.087 = median of 20 floor picks, path ±0.1;
  ground.scale 0.929 m per unit: from the capture's camera path (Spirula dataset
  `VID_20261110_134244_00_025_dataset/.progress/model.bin`, 164-byte records, [R|t] float32 at the start, t = camera
  centre, same frame as the splat). The first lap (stick fully up, about 2.45 m) runs 2.64 units above the ground
  (IQR 2.60–2.68); the chest lap starts near 1.5 units but drifts lower, so it was not used). No geo / north yet.
- Gangnam alley (`gangnam_ab` = spots A+B merged, from Previz library; `gangnam_c` = spot C, converted with
  Previz's vendor/st/convert-lod.js in node). No camera path for these (only .insv on D:). ground.y = floor-plane fit
  of viewer picks under the start view (A·B −0.82, C −0.18). scale 0.93: Spirula scenes look near-metric and consistent
  (A and B registered at scale 0.999; ginkgo measured 0.929); checks: manhole ≈ 0.8 units (~0.7–0.75 m),
  C's pipe barricade ≈ 0.84 units (~0.8 m type). Expect ±10 %. Both upright (poles within 1°); A·B's 4° floor tilt is the road.
- GitHub: `Alpineotter-boku/scene-memory` (public), Pages from `main` root → https://alpineotter-boku.github.io/scene-memory/
  Commit / push only when the owner asks ("올려줘"). `index.html` has `noindex, nofollow`; remove it when going public.

## How it fits together

Plain static files, no build, no server: open with any static server, e.g. `python -m http.server 8097` in the repo,
then http://127.0.0.1:8097/.

| Piece | What it does |
|---|---|
| index.html · style.css | place list from `scenes/index.json` |
| scenes/<id>/ | meta.json (name, view, geo, ground, file, thumb), thumb.jpg, scene/ (LOD + SOG from the Previz converter) |
| api.js | no server: scene meta from scenes/, visitor changes (geo, ground, view, shots, people) in localStorage `scene-memory:<id>`, shot pictures in IndexedDB `scene-memory` |
| viewer.html · viewer.js · viewer.css | SuperSplat viewer (PlayCanvas) + camera mode (aspect + lens mm), level, eye-button list |
| shots.js | saved camera angles (컷) and their pictures; 장면 보정 panel parts (level, floor, scale, anchor) |
| plan.js · design.js · people3d.js | plan view; cameras and people (silhouettes + blocking) placed from above |
| cutout.js · segment.js | people cut out of a photo (MediaPipe selfie segmenter, vendor/mp, offline) as cards in the scene; panel top left |
| phone.js · send.html · vendor/peer | photo from a phone (2026-12-24): person+ menu → "휴대폰으로 보내기 (QR)" → QR of send.html?p=<peer id>; the phone shrinks the photo to 2048 px JPEG and sends it over WebRTC (PeerJS 1.5.4, free 0.peerjs.com signalling + its TURN). Needs internet on both; tested tab-to-tab, not yet on a real phone |
| sun.js · geo.js | sun path, GPS from capture video, 장면 보정 (location, north arrow) |
| vendor/pc | PlayCanvas + supersplat-viewer (MIT). vendor/st + tools/ are the PLY converter, unused here (left from Previz) |

Adding a place: convert the PLY in Previz (library page), copy `library/<id>/scene` and `thumb.jpg` to
`scenes/<new-id>/`, write `scenes/<new-id>/meta.json` (see ginkgo; `file` = `scenes/<id>/scene/lod-meta.json`),
add it to `scenes/index.json`. GitHub refuses files over 100 MB; big scenes may need hosting elsewhere.
For the cover, open the scene once in Previz (it saves a real render as thumb.jpg) and copy that.
Converting without the upload dialog (how ginkgo was done): hard-link the PLY into the Previz root (`*.ply` is
gitignored; `_test/` is hidden by server.py when PREVIZ_LIB is under it), run Previz server.py on a test library,
log in there and call `window.__addUrl('<file>.ply', size)` on the library page; keep the browser pane in view.

## Things that bite (from Previz)

- World up in the viewer is +Y. North = heading `geo.north` (deg): north = (sin θ, 0, −cos θ), east = (cos θ, 0, sin θ).
- Camera mode moves the lens axis to the frame centre with `camera.projectionOffset` and sets a vertical fov each frame after the viewer's own update.
- Shot pictures are rendered from the shot's own pose (viewer.js renderPose + captureFrame), people drawn in.
- The pointer is never locked (canvas.requestPointerLock is a no-op), so you can turn with the mouse while moving with WASD.
- Files are CRLF in the working copy. In edit scripts normalise `\r\n` first.
- Visitor data lives per browser and per origin: localhost and the live site keep separate shots.
