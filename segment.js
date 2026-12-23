// Cut the people out of a photo, in the browser (from Into the Frame) (MediaPipe selfie multiclass segmenter, Apache-2.0; runtime and models
// in vendor/mp, so it works without the internet). shortcut: the model works at 256×256 and is made for selfies, so small full-body people get rough edges;
// swap in a bigger person / matting model if the demo needs cleaner cut-outs.
const MP = new URL('./vendor/mp/', import.meta.url).href;   // @mediapipe/tasks-vision 0.10.14 + the segmenter model
const MODEL = `${MP}selfie_multiclass_256x256.tflite`, POSE_MODEL = `${MP}pose_landmarker_full.task`;
let segmenter = null, poser = null;

async function load() {
  if (segmenter) return segmenter;
  const { FilesetResolver, ImageSegmenter } = await import(`${MP}vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MP}wasm`);
  segmenter = await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
    runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
  });
  return segmenter;
}

/** img (loaded <img> or a canvas) -> { canvas: the people only, cropped; box: [x0, y0, x1, y1] in photo pixels } or null */
export async function cutPeople(img) {
  const seg = await load();
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  const res = seg.segment(img);
  const bg = res.confidenceMasks[0];                 // class 0 = background
  const mw = bg.width, mh = bg.height, conf = bg.getAsFloat32Array();
  res.close();
  // the mask at its own size, scaled up smoothly (bilinear) to the photo
  const m = document.createElement('canvas'); m.width = mw; m.height = mh;
  const mg = m.getContext('2d'), mp = mg.createImageData(mw, mh);
  for (let i = 0; i < conf.length; i++) mp.data[i * 4 + 3] = Math.round((1 - conf[i]) * 255);
  mg.putImageData(mp, 0, 0);
  const big = document.createElement('canvas'); big.width = W; big.height = H;
  big.getContext('2d').drawImage(m, 0, 0, W, H);
  const ma = big.getContext('2d').getImageData(0, 0, W, H).data;
  const src = document.createElement('canvas'); src.width = W; src.height = H;
  const g = src.getContext('2d');
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, W, H), d = px.data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, on = ma[i + 3] > 127;
      d[i + 3] = on ? 255 : 0;
      if (on) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) < W * H * 0.002) return null;   // nobody (or only specks)
  g.putImageData(px, 0, 0);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(src, -x0, -y0);
  return { canvas: out, box: [x0, y0, x1 + 1, y1 + 1] };
}

/** where the feet are, in photo pixels [x, y], for the person in box (from Into the Frame; null when no body is found).
 *  The pose model also guesses joints outside the photo, so a photo cut off at the knees still gets feet below its edge */
export async function feetOf(img, box) {
  if (!poser) {
    const { FilesetResolver, PoseLandmarker } = await import(`${MP}vision_bundle.mjs`);
    const files = await FilesetResolver.forVisionTasks(`${MP}wasm`);
    poser = await PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 4 });
  }
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, [x0, y0, x1, y1] = box;
  // the biggest person whose shoulders are inside the cut-out (the hips may be below a photo cut off at the waist)
  const people = poser.detect(img).landmarks
    .map((l) => ({ l, sx: (l[11].x + l[12].x) / 2 * W, sy: (l[11].y + l[12].y) / 2 * H, size: Math.abs((l[23].y + l[24].y) / 2 - (l[11].y + l[12].y) / 2) }))
    .filter((p) => p.sx >= x0 && p.sx <= x1 && p.sy >= y0 && p.sy <= y1)
    .sort((a, b) => b.size - a.size);
  if (!people.length) return null;
  const l = people[0].l, heels = [l[29], l[30], l[31], l[32]];  // heels and toes
  return [heels.reduce((s, p) => s + p.x, 0) / 4 * W, Math.max(...heels.map((p) => p.y)) * H];
}
