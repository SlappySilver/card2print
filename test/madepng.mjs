// A made-up card picture (not card art) for the page tests: a 3 x 3 block of flat colours, 490 x 683 px, returned as PNG bytes.
// Block sizes differ (columns and rows 50 / 30 / 20 %), so every colour has its own area. `map[i]` = colour of block i (row by row).
import zlib from 'node:zlib';
export const COLOURS = ['#f2ead2', '#d6402b', '#f2c230', '#2b6fd6', '#1c1f1d', '#2fa04a', '#8a4fc0', '#f08a30', '#8fd0e8'];
export const MAPS = { 1: [0, 0, 0, 0, 0, 0, 0, 0, 0], 3: [0, 1, 2, 0, 1, 2, 0, 1, 2], 4: [0, 1, 2, 3, 2, 0, 3, 1, 0], 6: [0, 1, 2, 3, 4, 5, 2, 0, 1], 9: [0, 1, 2, 3, 4, 5, 6, 7, 8] };
export function madePixels(n, W = 490, H = 683) {   // { width, height, data } RGBA
  const cut = [0, 0.5, 0.8, 1.01], rgb = COLOURS.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const at = (f) => cut.findIndex((c, i) => f >= c && f < cut[i + 1]);
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...rgb[MAPS[n][at(y / H) * 3 + at(x / W)]], 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}
// The picture that reproduces the merge: the 6 blocks plus a 2 px wide stripe of a 7th colour (too thin to print, 0.26 mm), with or without +-4 noise
// (noise gives a flat block more than one colour to split into, so a seventh printable colour exists).
export function stripedPixels(noise) {
  const img = madePixels(6), W = img.width;
  for (let y = 0; y < img.height; y++) for (let x = 100; x < 102; x++) img.data.set([0x14, 0xa0, 0xa0, 255], (y * W + x) * 4);
  let s = 7; if (noise) for (let i = 0; i < img.data.length; i += 4) for (let c = 0; c < 3; c++) { s = (s * 1103515245 + 12345) & 0x7fffffff; img.data[i + c] = Math.max(0, Math.min(255, img.data[i + c] + ((s >> 16) % 9) - 4)); }
  return img;
}
export function madePng(n, W = 490, H = 683, pixels = null) {
  const { data } = pixels || madePixels(n, W, H), raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) raw.set(data.subarray(y * W * 4, (y + 1) * W * 4), y * (W * 4 + 1) + 1);
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
