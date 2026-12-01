import { describe, expect, it } from 'vitest';
import { CHANGED_THRESHOLD, inkDiff, pairPanelRasters, type Raster } from '../src/figures/compare';

/** A made-up plot: frame, ticks, a curve and some blocks standing in for labels. */
function plot(opts: { scale?: number; dx?: number; dy?: number; extra?: boolean; fill?: [number, number, number] } = {}): Raster {
  const [w, h] = [240, 160];
  const { scale = 1, dx = 0, dy = 0, extra = false, fill } = opts;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const dot = (x: number, y: number, r: number) => {
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++) {
        const px = Math.round(x + i);
        const py = Math.round(y + j);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const p = (py * w + px) * 4;
        data[p] = data[p + 1] = data[p + 2] = 0;
      }
  };
  // Drawing coordinates are mapped about the centre, like a figure included at another size.
  const T = (x: number, y: number): [number, number] => [(w - 1) / 2 + (x - (w - 1) / 2) * scale + dx, (h - 1) / 2 + (y - (h - 1) / 2) * scale + dy];
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2 * scale);
    for (let k = 0; k <= n; k++) dot(...T(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n), 1);
  };
  line(30, 20, 210, 20);
  line(30, 140, 210, 140);
  line(30, 20, 30, 140);
  line(210, 20, 210, 140);
  for (let t = 0; t <= 8; t++) line(30 + t * 22.5, 140, 30 + t * 22.5, 132);
  let [px, py] = [30, 130];
  for (let x = 31; x <= 210; x++) {
    const y = 80 + 40 * Math.sin(x / 17) * Math.exp(-(x - 30) / 120);
    line(px, py, x, y);
    [px, py] = [x, y];
  }
  for (const [x, y] of [[60, 40], [120, 50], [170, 35]]) for (let k = 0; k < 14; k++) line(x + k, y, x + k, y + 8);
  if (extra) for (let k = 0; k < 40; k++) line(100 + k, 100, 100 + k, 125);
  // A coloured band, like a confidence region.
  if (fill)
    for (let y = 95; y < 125; y++)
      for (let x = 40; x < 200; x++) {
        const p = (y * w + x) * 4;
        if (data[p] === 255) data.set(fill, p);
      }
  return { data, width: w, height: h };
}

describe('inkDiff', () => {
  it('sees identical plots as identical', () => {
    expect(inkDiff(plot(), plot())).toBeLessThan(CHANGED_THRESHOLD);
  });

  it('tolerates a shift', () => {
    expect(inkDiff(plot(), plot({ dx: 3, dy: -2 }))).toBeLessThan(CHANGED_THRESHOLD);
  });

  it('tolerates a slightly different size of the same plot', () => {
    expect(inkDiff(plot(), plot({ scale: 1.05 }))).toBeLessThan(CHANGED_THRESHOLD);
    expect(inkDiff(plot(), plot({ scale: 0.95, dx: 2 }))).toBeLessThan(CHANGED_THRESHOLD);
  });

  it('sees a colour change that keeps the brightness', () => {
    // Red and green of almost the same luminance.
    expect(inkDiff(plot({ fill: [220, 60, 60] }), plot({ fill: [220, 60, 60] }))).toBeLessThan(CHANGED_THRESHOLD);
    expect(inkDiff(plot({ fill: [220, 60, 60] }), plot({ fill: [40, 140, 60] }))).toBeGreaterThan(CHANGED_THRESHOLD);
  });

  it('still reports a real change', () => {
    expect(inkDiff(plot(), plot({ extra: true }))).toBeGreaterThan(CHANGED_THRESHOLD);
    expect(inkDiff(plot(), plot({ scale: 1.05, extra: true }))).toBeGreaterThan(CHANGED_THRESHOLD);
  });
});

function sketch(kind: 'ring' | 'cross' | 'bars', edited = false): Raster {
  const [width, height] = [96, 64];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const dot = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const p = ((y + dy) * width + x + dx) * 4;
      data[p] = data[p + 1] = data[p + 2] = 0;
    }
  };
  const stroke = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let t = 0; t <= n; t++) dot(Math.round(x0 + (x1 - x0) * t / n), Math.round(y0 + (y1 - y0) * t / n));
  };
  if (kind === 'ring') {
    for (let t = 0; t < 360; t++) {
      const rad = t * Math.PI / 180;
      dot(Math.round(48 + 24 * Math.cos(rad)), Math.round(32 + 20 * Math.sin(rad)));
    }
    if (edited) {
      stroke(42, 25, 54, 25);
      stroke(54, 25, 54, 37);
      stroke(54, 37, 42, 37);
      stroke(42, 37, 42, 25);
    }
  } else if (kind === 'cross') {
    stroke(12, 10, 84, 54);
    stroke(84, 10, 12, 54);
  } else {
    for (let x = 14; x <= 76; x += 15) stroke(x, 53, x, 12 + (x % 4) * 8);
  }
  return { data, width, height };
}

describe('pairPanelRasters', () => {
  it('finds an edited panel across an inserted unrelated panel', () => {
    const old = [sketch('ring'), sketch('bars')];
    const next = [sketch('cross'), sketch('ring', true), sketch('bars')];
    expect(pairPanelRasters(old, next)).toEqual([[0, 1], [1, 2]]);
    expect(pairPanelRasters(next, old)).toEqual([[1, 0], [2, 1]]);
  });

  it('abstains for unrelated and tied panels', () => {
    expect(pairPanelRasters([sketch('ring')], [sketch('cross')])).toEqual([]);
    expect(pairPanelRasters([sketch('ring')], [sketch('ring'), sketch('ring')])).toEqual([]);
    expect(pairPanelRasters([sketch('ring'), sketch('ring')], [sketch('ring')])).toEqual([]);
  });
});
