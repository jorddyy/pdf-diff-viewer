import { pageJob } from '../pdf/pageRendering';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Rect } from '../extract/types';

export interface Raster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Several regions of one page, each as a canvas `width` pixels wide, cut from a
 * single render of the area they cover. pdf.js executes the whole page for
 * every render, so one render per panel made many-panel figures very slow.
 */
export async function renderRegionsToCanvases(pdf: PDFDocumentProxy, pageIndex: number, rects: Rect[], width: number): Promise<HTMLCanvasElement[]> {
  const page = await pdf.getPage(pageIndex + 1);
  const x0 = Math.min(...rects.map((r) => r[0]));
  const y0 = Math.min(...rects.map((r) => r[1]));
  const x1 = Math.max(...rects.map((r) => r[2]));
  const y1 = Math.max(...rects.map((r) => r[3]));
  const minW = Math.min(...rects.map((r) => Math.max(1, r[2] - r[0])));
  // Sharp at `width` for the narrowest panel, within a sane canvas size.
  const s = Math.min(width / minW, Math.sqrt(24e6 / Math.max(1, (x1 - x0) * (y1 - y0))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil((x1 - x0) * s));
  canvas.height = Math.max(1, Math.ceil((y1 - y0) * s));
  await page.render({ canvas, viewport: page.getViewport({ scale: s }), transform: [1, 0, 0, 1, -x0 * s, -y0 * s] }).promise;
  const out = rects.map((r) => {
    const w = Math.max(1, r[2] - r[0]);
    const h = Math.max(1, r[3] - r[1]);
    const c = document.createElement('canvas');
    c.width = width;
    c.height = Math.max(1, Math.round((h * width) / w));
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(canvas, (r[0] - x0) * s, (r[1] - y0) * s, w * s, h * s, 0, 0, c.width, c.height);
    return c;
  });
  canvas.width = canvas.height = 0;
  return out;
}

export function rasterOf(canvas: HTMLCanvasElement): Raster {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return { data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
}

const LUMA = [0.299, 0.587, 0.114];

/** One colour channel (0–2), or the luminance by default, on white paper. */
function channel(r: Raster, c = -1): Float32Array {
  const out = new Float32Array(r.width * r.height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = r.data[p + 3] / 255;
    // Transparent pixels count as white paper.
    const v = c < 0 ? LUMA[0] * r.data[p] + LUMA[1] * r.data[p + 1] + LUMA[2] * r.data[p + 2] : r.data[p + c];
    out[i] = 255 * (1 - a) + a * v;
  }
  return out;
}

function blur(l: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(l.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += l[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

/** Block-average a luminance image by an integer factor. */
function downsample(l: Float32Array, w: number, h: number, f: number): [Float32Array, number, number] {
  const W = Math.max(1, Math.floor(w / f));
  const H = Math.max(1, Math.floor(h / f));
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) s += l[(y * f + dy) * w + x * f + dx];
      out[y * W + x] = s / (f * f);
    }
  }
  return [out, W, H];
}

function shiftCost(la: Float32Array, lb: Float32Array, wa: number, ha: number, wb: number, hb: number, dx: number, dy: number, step: number): number {
  let cost = 0;
  let n = 0;
  for (let y = 0; y < ha; y += step) {
    const yb = y + dy;
    if (yb < 0 || yb >= hb) continue;
    for (let x = 0; x < wa; x += step) {
      const xb = x + dx;
      if (xb < 0 || xb >= wb) continue;
      const va = la[y * wa + x];
      const vb = lb[yb * wb + xb];
      if (va > 235 && vb > 235) continue;
      cost += Math.abs(va - vb);
      n++;
    }
  }
  return n ? cost / n : Infinity;
}

/**
 * Global offset (dx, dy) of b relative to a: coarse search on a downsampled
 * image, then refinement at full resolution. Floats are often placed a few
 * points differently between versions.
 */
export function bestShift(la: Float32Array, wa: number, ha: number, lb: Float32Array, wb: number, hb: number, maxFrac = 0.04): [number, number] {
  const [dx, dy] = searchShift(la, wa, ha, lb, wb, hb, maxFrac);
  return [dx, dy];
}

function searchShift(la: Float32Array, wa: number, ha: number, lb: Float32Array, wb: number, hb: number, maxFrac: number, coarseOnly = false): [number, number, number] {
  // Coarse grid of at most ~120 px: at 160 a 240 px panel was searched at full
  // resolution, ~1 s of main-thread time per panel for the same verdicts.
  const f = Math.max(1, Math.floor(Math.max(wa, wb) / 120));
  const [sa, swa, sha] = downsample(la, wa, ha, f);
  const [sb, swb, shb] = downsample(lb, wb, hb, f);
  const r = Math.max(2, Math.ceil((maxFrac * Math.max(wa, ha)) / f));
  let best = [0, 0];
  let bestCost = shiftCost(sa, sb, swa, sha, swb, shb, 0, 0, 1);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const c = shiftCost(sa, sb, swa, sha, swb, shb, dx, dy, 1);
      if (c < bestCost - 0.01) {
        bestCost = c;
        best = [dx, dy];
      }
    }
  }
  let [bx, by] = [best[0] * f, best[1] * f];
  if (coarseOnly) return [bx, by, bestCost];
  const step = Math.max(1, Math.floor(Math.max(wa, ha) / 400));
  let fine = shiftCost(la, lb, wa, ha, wb, hb, bx, by, step);
  const [cx, cy] = [bx, by];
  for (let dy = -f; dy <= f; dy++) {
    for (let dx = -f; dx <= f; dx++) {
      const c = shiftCost(la, lb, wa, ha, wb, hb, cx + dx, cy + dy, step);
      if (c < fine - 0.01) {
        fine = c;
        [bx, by] = [cx + dx, cy + dy];
      }
    }
  }
  return [bx, by, fine];
}

/** `l` magnified by `s` about its centre (same size, white where nothing is left). */
function scaleAbout(l: Float32Array, w: number, h: number, s: number): Float32Array {
  const out = new Float32Array(l.length);
  const [cx, cy] = [(w - 1) / 2, (h - 1) / 2];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = cx + (x - cx) / s;
      const sy = cy + (y - cy) / s;
      if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) {
        out[y * w + x] = 255;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      out[y * w + x] = (l[y0 * w + x0] * (1 - fx) + l[y0 * w + x1] * fx) * (1 - fy) + (l[y1 * w + x0] * (1 - fx) + l[y1 * w + x1] * fx) * fy;
    }
  }
  return out;
}

/** A plot re-rendered at a slightly different size: scales tried besides 1. */
const SCALES = [0.9, 0.93, 0.96, 1.04, 1.07, 1.1];

/**
 * `b` registered onto `a`'s grid: best of a global shift and a small global
 * scale (a cropped or resized plot). A scale is only used when it clearly beats
 * the plain shift, so identical figures are never "improved" into a match.
 */
export function register(la: Float32Array, wa: number, ha: number, lb: Float32Array, wb: number, hb: number): { l: Float32Array; scaled: boolean; warp: (l: Float32Array) => Float32Array; sx: number; sy: number; scale: number } {
  let src = lb;
  let scale = 1;
  const [, , base] = searchShift(la, wa, ha, lb, wb, hb, 0.04, true);
  if (base > 2) {
    let bestCost = base * 0.8; // needs a clear gain
    let bestS = 1;
    const tryScale = (s: number) => {
      const ls = scaleAbout(lb, wb, hb, s);
      const [, , c] = searchShift(la, wa, ha, ls, wb, hb, 0.04, true);
      if (c < bestCost) {
        bestCost = c;
        bestS = s;
        scale = s;
        src = ls;
      }
    };
    for (const s of SCALES) tryScale(s);
    // Close in on the best scale.
    if (bestS !== 1) for (const step of [0.015, 0.007, 0.003]) for (const s of [bestS - step, bestS + step]) tryScale(s);
  }
  const [sx, sy] = bestShift(la, wa, ha, src, wb, hb);
  const shift = (l: Float32Array) => shiftImage(l, wb, hb, wa, ha, sx, sy);
  // The same transform for any other image of b (its colour channels).
  const warp = (l: Float32Array) => shift(scale === 1 ? l : scaleAbout(l, wb, hb, scale));
  return { l: shift(src), scaled: src !== lb, warp, sx, sy, scale };
}

/** `l` (wb × hb) moved by (sx, sy) onto a wa × ha grid, white outside. */
function shiftImage(l: Float32Array, wb: number, hb: number, wa: number, ha: number, sx: number, sy: number): Float32Array {
  const out = new Float32Array(wa * ha);
  for (let y = 0; y < ha; y++) {
    for (let x = 0; x < wa; x++) {
      const xb = x + sx;
      const yb = y + sy;
      out[y * wa + x] = xb < 0 || yb < 0 || xb >= wb || yb >= hb ? 255 : l[yb * wb + xb];
    }
  }
  return out;
}

/**
 * `register` for large images (the compare dialog): the search runs at about
 * 240 px like the figure comparison, then the shift is refined by ±2 px at
 * each doubling of the resolution. A full-size search took ~1 s per panel.
 */
function registerLarge(la: Float32Array, wa: number, ha: number, lb: Float32Array, wb: number, hb: number): Float32Array {
  const k = 2 ** Math.ceil(Math.log2(Math.max(wa, wb) / 240));
  if (k <= 1) return register(la, wa, ha, lb, wb, hb).l;
  const [sa, swa, sha] = downsample(la, wa, ha, k);
  const [sb, swb, shb] = downsample(lb, wb, hb, k);
  const r = register(sa, swa, sha, sb, swb, shb);
  const src = r.scale === 1 ? lb : scaleAbout(lb, wb, hb, r.scale);
  let [bx, by] = [r.sx, r.sy];
  for (let f = k / 2; f >= 1; f /= 2) {
    const [ga, gwa, gha] = f > 1 ? downsample(la, wa, ha, f) : [la, wa, ha];
    const [gb, gwb, ghb] = f > 1 ? downsample(src, wb, hb, f) : [src, wb, hb];
    const step = Math.max(1, Math.floor(Math.max(gwa, gha) / 400));
    const [cx, cy] = [bx * 2, by * 2];
    [bx, by] = [cx, cy];
    let best = shiftCost(ga, gb, gwa, gha, gwb, ghb, cx, cy, step);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const c = shiftCost(ga, gb, gwa, gha, gwb, ghb, cx + dx, cy + dy, step);
        if (c < best - 0.01) {
          best = c;
          [bx, by] = [cx + dx, cy + dy];
        }
      }
    }
  }
  return shiftImage(src, wb, hb, wa, ha, bx, by);
}

/**
 * Fraction of the ink that differs between two renderings of the same width,
 * tolerating one-pixel shifts and anti-aliasing. 0 = identical, 1 = nothing in common.
 * Rasters whose heights differ by more than 3% count as completely changed.
 */
export function inkDiff(a: Raster, b: Raster): number {
  return panelDiff(a, b).diff;
}

/**
 * `inkDiff` with whether any pixel differs at all. Pixels are compared in
 * colour: a contour that moved between two translucent fills, or a red curve
 * that turned green, keeps nearly the same brightness.
 */
export function panelDiff(a: Raster, b: Raster): { diff: number; differs: boolean } {
  if (a.width !== b.width || Math.abs(a.height - b.height) > 0.03 * Math.max(a.height, b.height) + 1) return { diff: 1, differs: true };
  const w = a.width;
  const h = a.height;
  const reg = register(blur(channel(a), w, h), w, h, blur(channel(b), w, b.height), w, b.height);
  const ca = [0, 1, 2].map((c) => blur(channel(a, c), w, h));
  const cb = [0, 1, 2].map((c) => reg.warp(blur(channel(b, c), w, b.height)));
  // A resampled plot has softer edges: allow two pixels instead of one.
  const tol = reg.scaled ? 2 : 1;
  const dist = (i: number, j: number) => Math.max(Math.abs(ca[0][i] - cb[0][j]), Math.abs(ca[1][i] - cb[1][j]), Math.abs(ca[2][i] - cb[2][j]));
  const paper = (l: Float32Array[], i: number) => l[0][i] > 225 && l[1][i] > 225 && l[2][i] > 225;
  let ink = 0;
  let diff = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (paper(ca, i) && paper(cb, i)) continue;
      ink++;
      let best = dist(i, i);
      for (let dy = -tol; dy <= tol && best > 40; dy++) {
        if (y + dy < 0 || y + dy >= h) continue;
        for (let dx = -tol; dx <= tol && best > 40; dx++) {
          if (x + dx < 0 || x + dx >= w) continue;
          const j = i + dy * w + dx;
          best = Math.min(best, dist(i, j), dist(j, i));
        }
      }
      if (best > 40) diff++;
    }
  }
  const ratio = diff / Math.max(ink, 50);
  // Resampling a plot leaves a noise floor of a percent or two that is not a change.
  return { diff: reg.scaled ? Math.max(0, ratio - SCALED_NOISE) : ratio, differs: diff > 0 };
}

const SCALED_NOISE = 0.02;

/** Bump when rendering, registration or the ink comparison changes, so cached figure results are ignored. */
export const COMPARE_VERSION = 4;

/** Threshold above which a figure panel is reported as changed. */
export const CHANGED_THRESHOLD = 0.01;

/** Panel width of the comparison, and of the second look at close calls. */
const WIDTH = 240;
const FINE_WIDTH = 480;
/**
 * At 240 px a moved data point, a rescaled colour bar or an edited legend
 * changes a few pixels, below the threshold, as do re-rendered plots that
 * look the same. At 480 px they separate: identical re-renders stayed below
 * 0.12% in the sample notes, such edits measured 0.24% and more.
 */
const FINE_THRESHOLD = 0.002;

/**
 * Scores (`CHANGED_THRESHOLD` scale) of figure panels `ra[k]` → `rb[k]`.
 * Panels that differ a little get a second look at twice the width; most
 * panels are byte-identical, identical after rendering or clearly changed.
 */
export async function comparePanels(pa: PDFDocumentProxy, pageA: number, ra: Rect[], pb: PDFDocumentProxy, pageB: number, rb: Rect[]): Promise<number[]> {
  const [xa, xb] = await Promise.all([renderRegions(pa, pageA, ra, WIDTH), renderRegions(pb, pageB, rb, WIDTH)]);
  return scorePanels(xa, xb, (close) => Promise.all([
    renderRegions(pa, pageA, close.map((k) => ra[k]), FINE_WIDTH),
    renderRegions(pb, pageB, close.map((k) => rb[k]), FINE_WIDTH),
  ]));
}

export interface PageRegion { page: number; rect: Rect }

/**
 * Visual evidence for unpaired panels. Keep this separate from the changed
 * verdict: an edited plot can still be the best match for its old version.
 * Ambiguous and unrelated panels are left for the caller to handle.
 */
export function pairPanelRasters(a: Raster[], b: Raster[]): Array<[number, number]> {
  if (!a.length || !b.length || a.length * b.length > 64) return [];
  const ink = (r: Raster) => {
    let n = 0;
    for (let p = 0; p < r.data.length; p += 4)
      if (r.data[p + 3] > 127 && Math.min(r.data[p], r.data[p + 1], r.data[p + 2]) < 220) n++;
    return n / (r.width * r.height);
  };
  const densityA = a.map(ink);
  const densityB = b.map(ink);
  const costs = a.map((ra, i) => b.map((rb, j) => {
    if (Math.min(densityA[i], densityB[j]) < 0.012) return 1;
    if (Math.abs(ra.height / ra.width - rb.height / rb.width) > 0.08) return 1;
    // Registration and its edge tolerance are direction dependent. Require
    // agreement in both directions before treating a drawing as evidence.
    return (panelDiff(ra, rb).diff + panelDiff(rb, ra).diff) / 2;
  }));
  const winner = (scores: number[]): number => {
    let best = -1;
    let first = Infinity;
    let second = Infinity;
    scores.forEach((cost, i) => {
      if (cost < first) { second = first; first = cost; best = i; }
      else if (cost < second) second = cost;
    });
    // A generic frame or axis may be shared by many plots. Require both
    // absolute resemblance and a substantial lead over alternatives.
    return first <= 0.32 && (second === Infinity || second - first >= Math.max(0.06, first * 0.25)) ? best : -1;
  };
  const fromA = costs.map(winner);
  const fromB = b.map((_, j) => winner(costs.map((row) => row[j])));
  return fromA.flatMap((j, i): Array<[number, number]> => j >= 0 && fromB[j] === i ? [[i, j]] : []);
}

/** Pair only clear visual correspondences, with one grouped render per page. */
export async function visuallyPairPanels(pa: PDFDocumentProxy, ra: PageRegion[], pb: PDFDocumentProxy, rb: PageRegion[]): Promise<Array<[number, number]>> {
  if (!ra.length || !rb.length || ra.length * rb.length > 64) return [];
  const [a, b] = await Promise.all([renderPageRegions(pa, ra, 96), renderPageRegions(pb, rb, 96)]);
  return pairPanelRasters(a, b);
}

/** Render each distinct page once per pass, returning panels in their input order. */
async function renderPageRegions(pdf: PDFDocumentProxy, regions: PageRegion[], width: number): Promise<Raster[]> {
  const byPage = new Map<number, { indices: number[]; rects: Rect[] }>();
  regions.forEach(({ page, rect }, i) => {
    let group = byPage.get(page);
    if (!group) byPage.set(page, (group = { indices: [], rects: [] }));
    group.indices.push(i);
    group.rects.push(rect);
  });
  const out: Raster[] = Array(regions.length);
  for (const [page, group] of byPage) {
    const rasters = await renderRegions(pdf, page, group.rects, width);
    group.indices.forEach((index, i) => { out[index] = rasters[i]; });
  }
  return out;
}

/** Scores for corresponding panels, including panels on continuation pages. */
export async function comparePanelRegions(pa: PDFDocumentProxy, ra: PageRegion[], pb: PDFDocumentProxy, rb: PageRegion[]): Promise<number[]> {
  if (ra.length !== rb.length) throw new Error('Mismatched panel count');
  if (!ra.length) return [];
  if (ra.every((r) => r.page === ra[0].page) && rb.every((r) => r.page === rb[0].page))
    return comparePanels(pa, ra[0].page, ra.map((r) => r.rect), pb, rb[0].page, rb.map((r) => r.rect));
  const [xa, xb] = await Promise.all([renderPageRegions(pa, ra, WIDTH), renderPageRegions(pb, rb, WIDTH)]);
  return scorePanels(xa, xb, (close) => Promise.all([
    renderPageRegions(pa, close.map((k) => ra[k]), FINE_WIDTH),
    renderPageRegions(pb, close.map((k) => rb[k]), FINE_WIDTH),
  ]));
}

async function scorePanels(xa: Raster[], xb: Raster[], fine: (close: number[]) => Promise<[Raster[], Raster[]]>): Promise<number[]> {
  const first = xa.map((x, k) => panelDiff(x, xb[k]));
  const close = first.flatMap((d, k) => (d.differs && d.diff <= CHANGED_THRESHOLD ? [k] : []));
  const scores = first.map((d) => d.diff);
  if (close.length) {
    const [fa, fb] = await fine(close);
    close.forEach((k, i) => (scores[k] = (panelDiff(fa[i], fb[i]).diff * CHANGED_THRESHOLD) / FINE_THRESHOLD));
  }
  return scores;
}

/** Difference image (after registration): ink only in the old version red, only in the new one green, shared ink grey. */
export function diffImage(a: Raster, b: Raster): ImageData {
  const w = a.width;
  const h = a.height;
  const la = channel(a);
  const lb = registerLarge(la, a.width, a.height, channel(b), b.width, b.height);
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const va = la[y * a.width + x];
      const vb = lb[y * w + x];
      const p = (y * w + x) * 4;
      if (va < vb - 40) out.data.set([200, 40, 40, 255], p);
      else if (vb < va - 40) out.data.set([30, 150, 60, 255], p);
      else {
        const g = 255 - (255 - Math.min(va, vb)) * 0.35;
        out.data.set([g, g, g, 255], p);
      }
    }
  }
  return out;
}

/**
 * Render each page once and cut out several regions, each resampled to
 * `width` pixels. Much cheaper than one render per region for pages with many
 * panels, since the whole page content is executed for every render.
 */
export async function renderRegions(pdf: PDFDocumentProxy, pageIndex: number, rects: Rect[], width: number): Promise<Raster[]> {
  const page = await pdf.getPage(pageIndex + 1);
  const minW = Math.min(...rects.map((r) => Math.max(1, r[2] - r[0])));
  const s = Math.min(4, Math.max(1, width / minW));
  const viewport = page.getViewport({ scale: s });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  // Separate PDF workers still draw on the same browser thread as the panes.
  const job = pageJob(null);
  try {
    await new Promise<void>((resolve) => job.enqueue(resolve));
    const task = page.render({ canvas, viewport });
    task.onContinue = job.enqueue;
    await task.promise;
  } finally {
    job.finish();
  }
  return rects.map((r) => {
    const w = Math.max(1, r[2] - r[0]);
    const h = Math.max(1, r[3] - r[1]);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = Math.max(1, Math.round((h * width) / w));
    const ctx = out.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, r[0] * s, r[1] * s, w * s, h * s, 0, 0, out.width, out.height);
    return rasterOf(out);
  });
}
