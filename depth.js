// depthLayers(image, opts): split a flat card picture into 3-5 stacked depth layers, 0 = back.
// Way: fixed card layout (everything outside the artwork window = "frame", the front-most layer, like a
// shadow-box bezel) + a depth model (Depth Anything V2 Small, transformers.js) inside the artwork window.
// Offline: the model files are kept by transformers.js in the browser's Cache Storage after the first
// use, but the library script itself is imported from opts.lib (default jsDelivr): offline it only works
// if the page serves that script from its own copy / service worker (pass opts.lib). Otherwise this throws.
// shortcut: window box is the classic (1999-2003) layout; other eras need opts.window, or a detector.
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MODEL = 'onnx-community/depth-anything-v2-small';
const MODEL_REV = '4472b7362082ad9968fee890ca0f1e5aca36b93d';   // fixed Hugging Face commit of the model files, so a change to the model repository cannot change layered cards
const NAMES = { 3: ['background', 'character', 'frame'], 4: ['background', 'middle', 'character', 'frame'], 5: ['background', 'far', 'middle', 'character', 'frame'] };
let pipe;

export async function depthLayers(image, opts = {}) {
  const { width: W, height: H, data } = image;
  const count = opts.layers ?? 3;
  if (!NAMES[count]) throw new Error('layers must be 3, 4 or 5');
  const win = opts.window ?? { x0: 0.11, y0: 0.118, x1: 0.895, y1: 0.519 };   // fractions of the card
  const X0 = Math.round(win.x0 * W), X1 = Math.round(win.x1 * W), Y0 = Math.round(win.y0 * H), Y1 = Math.round(win.y1 * H);
  const w = X1 - X0, h = Y1 - Y0;
  // depth of the artwork window: 0..255, larger = nearer
  let depth = opts.depthFn ? await opts.depthFn(crop(data, W, X0, Y0, w, h), w, h) : await modelDepth(crop(data, W, X0, Y0, w, h), w, h, opts);
  // robust range (2nd..98th percentile) so one stray pixel does not squash the layers
  const s = Uint8Array.from(depth).sort(), lo = s[Math.floor(s.length * 0.02)], hi = s[Math.floor(s.length * 0.98)];
  const art = count - 1;   // layers 0..art-1 are artwork, `art` is the frame
  const layer = new Uint8Array(W * H).fill(art);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = Math.min(0.999, Math.max(0, (depth[y * w + x] - lo) / Math.max(1, hi - lo)));
    layer[(Y0 + y) * W + X0 + x] = Math.floor(t * art);
  }
  return { layer, count, names: NAMES[count], window: { X0, Y0, X1, Y1 } };
}

function crop(d, W, x0, y0, w, h) {
  const o = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) o.set(d.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
  return o;
}

async function modelDepth(rgba, w, h, opts) {
  if (!pipe) {
    let lib;
    try { lib = await import(/* @vite-ignore */ opts.lib ?? LIB); }
    catch (e) { throw new Error('depth model library could not be loaded (offline? pass opts.lib = a local copy of transformers.js): ' + e.message); }
    pipe = await lib.pipeline('depth-estimation', MODEL, { revision: MODEL_REV, dtype: 'q4f16', progress_callback: opts.progress });   // 19 MB; cached by the browser afterwards. opts.progress gets transformers.js events {status, file, loaded, total, progress}
    pipe.RawImage = lib.RawImage;
  }
  const out = await pipe(new pipe.RawImage(rgba, w, h, 4));
  const d = out.depth;   // grey RawImage, may be a different size than the input
  if (d.width === w && d.height === h) return d.data;
  const r = new Uint8Array(w * h);   // nearest-neighbour resize back to the crop size
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) r[y * w + x] = d.data[Math.floor(y * d.height / h) * d.width + Math.floor(x * d.width / w)];
  return r;
}
