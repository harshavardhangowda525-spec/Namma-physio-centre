/**
 * Turns a phone photo of a pen signature or an ink stamp on white paper into a clean,
 * transparent PNG: removes the paper (including shadows), crops to the ink and turns a
 * sideways photo upright. Everything runs on this device; the photo is never uploaded as-is.
 */

const MAX_WORK_SIDE = 1600;
const MAX_OUTPUT_WIDTH = 1000;

async function loadBitmap(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  try {
    // Applies the camera's EXIF rotation so portrait/landscape photos come in the right way round
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  }
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Rotates a PNG data URL by 90° clockwise. */
export async function turnClockwise(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = canvas(img.height, img.width);
  const g = c.getContext("2d")!;
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(img, 0, 0);
  return c.toDataURL("image/png");
}

export type CleanedInk = { dataUrl: string; width: number; height: number };

export async function cleanInkPhoto(file: Blob, opts: { autoLandscape?: boolean } = {}): Promise<CleanedInk> {
  const bmp = await loadBitmap(file);
  const scale = Math.min(1, MAX_WORK_SIDE / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * scale);
  const H = Math.round(bmp.height * scale);

  // Photo on white (so transparent PNGs that are already clean also work)
  const src = canvas(W, H);
  const sg = src.getContext("2d", { willReadFrequently: true })!;
  sg.fillStyle = "#fff";
  sg.fillRect(0, 0, W, H);
  sg.drawImage(bmp, 0, 0, W, H);
  const px = sg.getImageData(0, 0, W, H).data;

  // Local paper colour: shrink hard and blow back up = a cheap wide blur (handles shadows and uneven light)
  const small = canvas(Math.max(4, W / 28), Math.max(4, H / 28));
  const smg = small.getContext("2d")!;
  smg.imageSmoothingEnabled = true;
  smg.imageSmoothingQuality = "high";
  smg.drawImage(src, 0, 0, small.width, small.height);
  const bg = canvas(W, H);
  const bgg = bg.getContext("2d", { willReadFrequently: true })!;
  bgg.imageSmoothingEnabled = true;
  bgg.imageSmoothingQuality = "high";
  bgg.drawImage(small, 0, 0, W, H);
  const bgPx = bgg.getImageData(0, 0, W, H).data;

  const alpha = new Uint8ClampedArray(W * H);
  let sr = 0, sgS = 0, sb = 0, n = 0;
  for (let i = 0, p = 0; p < W * H; p++, i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const bgLum = 0.299 * bgPx[i] + 0.587 * bgPx[i + 1] + 0.114 * bgPx[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const bgChroma = Math.max(bgPx[i], bgPx[i + 1], bgPx[i + 2]) - Math.min(bgPx[i], bgPx[i + 1], bgPx[i + 2]);
    const score = (bgLum - lum) + 0.6 * Math.max(0, chroma - bgChroma);
    const a = Math.max(0, Math.min(255, (score - 14) * 8));
    alpha[p] = a;
    if (a > 220) {
      sr += r; sgS += g; sb += b; n++;
    }
  }
  if (n < 30) throw new Error("No ink found. Use dark ink on plain white paper, in good light, and fill most of the photo.");
  // One even ink colour that looks like fresh pen/stamp ink (phone photos wash blue ink out to grey)
  const ink = vividInk(sr / n, sgS / n, sb / n);

  // Crop to the ink: keep rows/columns with at least a few ink pixels (ignores single specks)
  const rows = new Uint32Array(H), cols = new Uint32Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[y * W + x] > 120) { rows[y]++; cols[x]++; }
  const minCount = 3;
  let y0 = 0, y1 = H - 1, x0 = 0, x1 = W - 1;
  while (y0 < H && rows[y0] < minCount) y0++;
  while (y1 > y0 && rows[y1] < minCount) y1--;
  while (x0 < W && cols[x0] < minCount) x0++;
  while (x1 > x0 && cols[x1] < minCount) x1--;
  const pad = Math.round(Math.max(W, H) * 0.012) + 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;

  const out = canvas(cw, ch);
  const og = out.getContext("2d")!;
  const od = og.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const a = alpha[(y + y0) * W + (x + x0)];
      const o = (y * cw + x) * 4;
      od.data[o] = ink[0]; od.data[o + 1] = ink[1]; od.data[o + 2] = ink[2];
      od.data[o + 3] = a < 40 ? 0 : a;
    }
  }
  og.putImageData(od, 0, 0);

  // Signatures and stamps are wider than tall: a tall result means the photo was taken sideways
  let source: HTMLCanvasElement = out;
  if (opts.autoLandscape !== false && ch > cw * 1.15) {
    const r = canvas(ch, cw);
    const rg = r.getContext("2d")!;
    rg.translate(r.width, 0);
    rg.rotate(Math.PI / 2);
    rg.drawImage(out, 0, 0);
    source = r;
  }

  const k = Math.min(1, MAX_OUTPUT_WIDTH / source.width);
  const final = canvas(source.width * k, source.height * k);
  const fg = final.getContext("2d")!;
  fg.imageSmoothingQuality = "high";
  fg.drawImage(source, 0, 0, final.width, final.height);
  return { dataUrl: final.toDataURL("image/png"), width: final.width, height: final.height };
}

/** Keeps the ink's hue but makes it rich and dark enough: blue stays clearly blue, black stays black. */
function vividInk(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  let h = 0;
  const l0 = (max + min) / 2;
  const d = max - min;
  const s0 = d === 0 ? 0 : d / (1 - Math.abs(2 * l0 - 1));
  if (d !== 0) {
    const R = r / 255, G = g / 255, B = b / 255;
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const coloured = s0 > 0.12;
  const sat = coloured ? Math.max(s0, 0.6) : s0;
  const l = Math.min(Math.max(l0, 0.18), coloured ? 0.42 : 0.25);
  const c = (1 - Math.abs(2 * l - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r1 + m, g1 + m, b1 + m].map((v) => Math.round(v * 255)) as [number, number, number];
}
