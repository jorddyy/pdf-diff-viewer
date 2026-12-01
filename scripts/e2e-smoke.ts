// Public CI smoke test: generate invented PDFs, then exercise the production build in Firefox.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@pdfme/pdf-lib';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';

const root = path.resolve('e2e-tmp');
await fs.mkdir(root, { recursive: true });
// Snap Firefox cannot access /tmp.
process.env.TMPDIR = root;
const dir = await fs.mkdtemp(path.join(root, 'smoke-'));
const files: string[] = [];
for (const version of [1, 2]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  // Invented drawings as form XObjects, like \includegraphics of a PDF plot.
  const drawing = async (shape: 'bar' | 'ring' | 'ring-mark' | 'cross', barWidth = 45) => {
    const art = await PDFDocument.create();
    const sheet = art.addPage([150, 100]);
    const color = rgb(0.2, 0.3, 0.4);
    if (shape === 'bar') sheet.drawRectangle({ x: 10, y: 10, width: barWidth, height: 70, color });
    if (shape === 'ring' || shape === 'ring-mark') {
      sheet.drawCircle({ x: 75, y: 50, size: 35, borderColor: color, borderWidth: 6 });
      if (shape === 'ring-mark') sheet.drawRectangle({ x: 67, y: 42, width: 16, height: 16, color });
    }
    if (shape === 'cross') {
      sheet.drawLine({ start: { x: 10, y: 10 }, end: { x: 140, y: 90 }, thickness: 5, color });
      sheet.drawLine({ start: { x: 10, y: 90 }, end: { x: 140, y: 10 }, thickness: 5, color });
    }
    return (await pdf.embedPdf(await art.save()))[0];
  };
  // v1: bars (changes), ring (unchanged). v2: a new first figure, so both are renumbered.
  const figures = version === 1
    ? [
        { form: await drawing('bar'), caption: 'Figure 1: An invented geometric pattern of bars.' },
        { form: await drawing('ring'), caption: 'Figure 2: An invented ring of small stones.' },
      ]
    : [
        { form: await drawing('cross'), caption: 'Figure 1: Watering cans lined up beside the shed.' },
        { form: await drawing('bar', 100), caption: 'Figure 2: An invented geometric pattern of bars.' },
        { form: await drawing('ring'), caption: 'Figure 3: An invented ring of small stones.' },
      ];
  for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
    const page = pdf.addPage([595, 842]);
    for (let row = 0; row < (pageIndex === 2 ? 6 : 18); row++) {
      const line = pageIndex * 18 + row + 1;
      const text = line === 5 ? `The sample colour is ${version === 1 ? 'amber' : 'cobalt'}.`
        : line === 9 ? `The box contains ${version === 1 ? '12' : '18'} wooden blocks.`
        : `This is invented paragraph ${line} describing a quiet garden and its plants.`;
      page.drawText(String(line), { x: 30, y: 780 - row * 30, size: 9, font });
      page.drawText(text, { x: 65, y: 780 - row * 30, size: 11, font });
    }
    if (pageIndex === 2) {
      figures.forEach(({ form, caption }, slot) => {
        const y = 490 - slot * 170;
        page.drawPage(form, { x: 100, y, width: 200, height: 130 });
        page.drawText(caption, { x: 65, y: y - 25, size: 9, font });
      });
    }
  }
  // Page 4: display equations numbered flush right (v2 inserts one, renumbering the rest) and a ruled table.
  {
    const page = pdf.addPage([595, 842]);
    const prose = (line: number) => `This is invented paragraph ${line} describing a quiet garden and its plants.`;
    const right = 65 + font.widthOfTextAtSize(prose(55), 11);
    let y = 780;
    let line = 43;
    const paragraph = () => {
      page.drawText(String(line), { x: 30, y, size: 9, font });
      page.drawText(prose(line++), { x: 65, y, size: 11, font });
      y -= 30;
    };
    for (let i = 0; i < 6; i++) paragraph();
    const formulas = version === 1 ? ['E = m c^2', 'p = m v'] : ['F = m a', 'E = m c^2', 'p = m v'];
    formulas.forEach((formula, i) => {
      const label = `(${i + 1})`;
      page.drawText(formula, { x: 180, y, size: 11, font });
      page.drawText(label, { x: right - font.widthOfTextAtSize(label, 11), y, size: 11, font });
      y -= 30;
    });
    for (let i = 0; i < 6; i++) paragraph();
    y -= 10;
    page.drawText('Table 1: An invented list of garden measurements.', { x: 65, y, size: 9, font });
    y -= 14;
    const rule = (at: number) => page.drawLine({ start: { x: 100, y: at }, end: { x: 400, y: at }, thickness: 0.8, color: rgb(0, 0, 0) });
    rule(y);
    [['Bed', 'Plants', 'Height'], ['North', version === 1 ? '31' : '37', '0.8'], ['South', '9', '0.6']].forEach((row, i) => {
      y -= 16;
      row.forEach((cell, c) => page.drawText(cell, { x: 110 + c * 90, y, size: 10, font }));
      if (i === 0) { y -= 6; rule(y); }
    });
    rule(y - 8);
  }
  // Pages 5–6: one logical figure with the same number on consecutive pages.
  // A tile moves from the first page to the second, another is edited, and v2 adds one.
  const splitNumber = version === 1 ? 3 : 4;
  const splitCaption = `Figure ${splitNumber}: An invented sequence of patterned tiles.`;
  {
    const page = pdf.addPage([595, 842]);
    const tiles = version === 1
      ? [{ shape: 'bar' as const, width: 60, x: 85 }, { shape: 'ring' as const, width: 0, x: 330 }]
      : [{ shape: 'ring-mark' as const, width: 0, x: 85 }];
    for (const tile of tiles) page.drawPage(await drawing(tile.shape, tile.width), { x: tile.x, y: 560, width: 175, height: 115 });
    page.drawText(splitCaption, { x: 65, y: 520, size: 9, font });
  }
  {
    const page = pdf.addPage([595, 842]);
    const tiles = version === 1
      ? [{ shape: 'bar' as const, width: 80, x: 85, y: 560 }]
      : [{ shape: 'bar' as const, width: 60, x: 85, y: 560 }, { shape: 'bar' as const, width: 80, x: 330, y: 560 }, { shape: 'cross' as const, width: 0, x: 85, y: 340 }];
    for (const tile of tiles) page.drawPage(await drawing(tile.shape, tile.width), { x: tile.x, y: tile.y, width: 175, height: 115 });
    page.drawText(`${splitCaption} Continued on this page.`, { x: 65, y: 285, size: 9, font });
  }
  // Pages 7–8: the exact bar anchors the end, but cannot decide which earlier
  // panel should pair with the edited ring. That requires visual evidence.
  const ambiguousNumber = version === 1 ? 4 : 5;
  const ambiguousCaption = `Figure ${ambiguousNumber}: An invented display of simple symbols.`;
  {
    const page = pdf.addPage([595, 842]);
    const panels = version === 1
      ? [{ shape: 'ring' as const, x: 85 }, { shape: 'bar' as const, x: 330 }]
      : [{ shape: 'cross' as const, x: 85 }, { shape: 'ring-mark' as const, x: 330 }];
    for (const panel of panels) page.drawPage(await drawing(panel.shape), { x: panel.x, y: 560, width: 175, height: 115 });
    page.drawText(ambiguousCaption, { x: 65, y: 520, size: 9, font });
  }
  {
    const page = pdf.addPage([595, 842]);
    if (version === 2) {
      page.drawPage(await drawing('bar'), { x: 85, y: 560, width: 175, height: 115 });
      page.drawText(`${ambiguousCaption} Continued on this page.`, { x: 65, y: 520, size: 9, font });
    }
  }
  const file = path.join(dir, `synthetic.v${version}.pdf`);
  await fs.writeFile(file, await pdf.save());
  files.push(file);
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
try {
  const address = server.httpServer.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await puppeteer.launch({
    browser: 'firefox', executablePath: process.env.BROWSER_PATH || '/snap/bin/firefox',
    headless: true, defaultViewport: { width: 1600, height: 1000 },
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(30_000);
  const errors: string[] = [];
  const unexpectedRequests: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && (new URL(url).origin !== origin || request.method() !== 'GET')) {
      unexpectedRequests.push(`${request.method()} ${url}`);
    }
  });
  await page.evaluateOnNewDocument(() => {
    const readPixels = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (...args: Parameters<typeof readPixels>) {
      if ((window as any).failFigureRead) throw new Error('Synthetic figure rendering failure');
      return readPixels.apply(this, args);
    };
    const NativeWorker = window.Worker;
    (window as any).liveWorkers = 0;
    window.Worker = class extends NativeWorker {
      private stopped = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        if ((window as any).workerFailures > 0) {
          (window as any).workerFailures--;
          throw new Error('Synthetic transient worker failure');
        }
        super(url, options);
        (window as any).liveWorkers++;
      }
      terminate() {
        if (!this.stopped) (window as any).liveWorkers--;
        this.stopped = true;
        super.terminate();
      }
    };
  });
  const clickText = async (selector: string, text: string) => {
    assert(await page.evaluate((selector, text) => {
      const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.textContent?.includes(text));
      el?.click();
      return !!el;
    }, selector, text), `Missing button: ${text}`);
  };
  // Wait for the actual IndexedDB transaction, rather than a fixed autosave delay.
  const saved = async (comments: string, doneCount: number) => {
    await page.waitForFunction(async (comments, doneCount) => {
      const workspaces = await new Promise<any[]>((resolve, reject) => {
        const req = indexedDB.open('pdf-diff-workspaces', 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('workspaces');
          const rows = tx.objectStore('workspaces').getAll();
          tx.oncomplete = () => { db.close(); resolve(rows.result); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
      });
      return workspaces.some((ws) => ws.versions.length === 2 && ws.comments === comments && ws.done.length === doneCount);
    }, {}, comments, doneCount);
  };

  await page.goto(origin, { waitUntil: 'load' });
  await page.waitForSelector('.welcome');
  await page.evaluate(() => {
    // Vite retries an inline worker with a data URL after a blob URL fails.
    (window as any).workerFailures = 2;
    (window as any).failFigureRead = true;
  });
  await (await page.$('input[type=file]'))!.uploadFile(files[0]);
  await page.waitForSelector('.vchip.err');
  await (await page.$('input[type=file]'))!.uploadFile(...files);
  await page.waitForFunction(() => {
    const text = document.querySelector('.change-list')?.textContent ?? '';
    return text.includes('amber') && text.includes('cobalt') && text.includes('Number');
  }, { timeout: 90_000 });
  await page.waitForFunction(() => document.querySelectorAll('.page .textLayer span').length > 0);
  // Scroll far enough to release the first page, then revisit and zoom.
  const firstPage = '.col:first-child .pane .page:first-child';
  await page.waitForSelector(firstPage + ' .textLayer span');
  await page.$eval('.pane', (pane) => { pane.scrollTop = pane.scrollHeight; });
  await page.waitForFunction((selector) => !document.querySelector(selector)?.querySelector('canvas'), {}, firstPage);
  await page.$eval('.pane', (pane) => { pane.scrollTop = 0; });
  await page.waitForSelector(firstPage + ' .textLayer span');
  const widthBefore = await page.$eval(firstPage + ' canvas', (c) => (c as HTMLCanvasElement).width);
  await page.click('button[title="Zoom in"]');
  await page.waitForFunction((selector, width) =>
    (document.querySelector<HTMLCanvasElement>(selector + ' canvas')?.width ?? 0) > width, {}, firstPage, widthBefore);
  await page.click('button[title="Fit page width"]');
  console.log('PASS an evicted page restores selectable text and redraws at the new zoom');
  assert.equal(await page.$$eval('.vchip.err', (es) => es.length), 0);
  assert.equal(await page.$$eval('.vchip', (es) => es.length), 2);
  console.log('PASS a failed PDF can be retried without duplicate versions');
  console.log('PASS synthetic PDFs render and text/number changes are detected');
  // Equation numbers are placeholders, so the inserted formula is the only equation entry.
  const listed = await page.$$eval('.change-list .chg:not(.fig)', (es) => es.map((e) => e.textContent ?? ''));
  assert.deepEqual(listed.filter((t) => t.includes('Equation')).length, 1, listed.join('\n'));
  assert.match(listed.find((t) => t.includes('Equation')) ?? '', /F = m a/);
  assert.ok(listed.some((t) => t.includes('Number') && t.includes('31') && t.includes('37')), 'table value change');
  assert.ok(!listed.some((t) => /Renumbered/.test(t)), 'renumbering is hidden by default');
  console.log('PASS a new numbered equation and a changed table value are listed, renumbering is not');
  await page.waitForFunction(() => document.querySelector('.note')?.textContent?.includes('could not be compared'));
  // A new figure, and the old first figure now numbered 2. The unchanged ring is only a renumbering.
  const figureEntries = () => page.$$eval('.chg.fig', (es) => es.map((e) => e.textContent ?? ''));
  const entries = await figureEntries();
  assert.equal(entries.length, 4);
  assert.match(entries.find((t) => t.includes('New in this version')) ?? '', /Figure 1/);
  const pair = entries.find((t) => t.includes('Figure 1 → Figure 2')) ?? '';
  assert.match(pair, /change status unknown/);
  assert.doesNotMatch(pair, /Figure changed/i);
  assert.match(entries.find((t) => t.includes('Figure 3 → Figure 4')) ?? '', /change status unknown/);
  console.log('PASS a figure rendering failure stays unknown with a visible note');

  await clickText('.tabs button', 'Comments');
  const review = '## Round 1\n\nL5: "amber" -> "cobalt"\nL9: Please check the block count.\n';
  await page.$eval('.comments textarea', (el, text) => {
    (el as HTMLTextAreaElement).value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, review);
  await page.waitForSelector('.comments .btn.primary:not(:disabled)');
  await clickText('.comments .btn.primary', 'Use these comments');
  await page.waitForFunction(() => document.querySelectorAll('.chg.cmt').length === 2);
  await page.click('.chg.cmt .done-box');
  await saved(review, 1);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('.chg.cmt').length === 2 && document.querySelectorAll('.chg.cmt.done').length === 1);
  assert.equal(await page.$$eval('.vchip', (es) => es.length), 2);
  console.log('PASS reload restores PDFs, review comments and done ticks');

  // After the reload nothing blocks rendering: the re-rendered bars are compared and reported as changed.
  await clickText('.tabs button', 'Changes');
  await page.waitForFunction(() => [...document.querySelectorAll('.chg.fig')].some((e) => /Figure 1 → Figure 2/.test(e.textContent ?? '') && /changed/i.test(e.querySelector('.badge')?.textContent ?? '')));
  await page.waitForFunction(() => !document.querySelector('.note'));
  const settled = await page.$$eval('.chg.fig', (es) => es.map((e) => e.textContent ?? ''));
  assert.equal(settled.length, 4);
  assert.ok(settled.every((t) => !/status unknown/.test(t)));
  assert.match(settled.find((t) => t.includes('Figure 3 → Figure 4')) ?? '', /changed/i);
  console.log('PASS figures are paired across renumbering and a re-rendered figure is reported as changed');

  assert(await page.evaluate(() => {
    const entry = [...document.querySelectorAll('.chg.fig')].find(e => e.querySelector('.badge')?.textContent === 'Figure changed');
    const compare = entry?.querySelector<HTMLButtonElement>('button.link');
    compare?.click();
    return !!compare;
  }), 'Changed figure has a Compare button');

  const waitForImages = async (selector: string, count: number) => {
    await page.waitForFunction(async (selector, count) => {
      const images = [...document.querySelectorAll<HTMLImageElement>(selector)];
      if (images.length !== count) return false;
      await Promise.all(images.map(image => image.decode()));
      return images.every(image => image.naturalWidth > 0 && image.naturalHeight > 0);
    }, { timeout: 15_000 }, selector, count);
  };
  await waitForImages('.modal .side-by-side img', 2);
  await clickText('.modal [role="tab"]', 'Difference');
  await waitForImages('.modal .single img[alt^="Difference of "]', 1);
  await page.click('.modal button[title="Close (Esc)"]');
  await page.waitForSelector('.modal', { hidden: true });
  await page.waitForSelector('.change-list .chg.fig', { visible: true });
  console.log('PASS Compare shows both figures, renders their difference and closes back to the viewer');

  assert(await page.evaluate(() => {
    const entry = [...document.querySelectorAll('.chg.fig')].find((e) => e.textContent?.includes('Figure 3 → Figure 4'));
    const compare = entry?.querySelector<HTMLButtonElement>('button.link');
    compare?.click();
    return !!compare;
  }), 'Split figure has a Compare button');
  await page.waitForFunction(() => document.querySelectorAll('.modal .pair-view:not(.loading)').length === 2);
  const visibleStates = await page.$$eval('.modal .pair-view .pstate', (es) => es.map((e) => e.textContent?.trim()));
  assert.deepEqual(visibleStates.sort(), ['changed', 'new']);
  await waitForImages('.modal .side-by-side img', 3);
  await clickText('.modal button', 'Show 2 unchanged panels');
  await page.waitForFunction(() => document.querySelectorAll('.modal .pair-view:not(.loading)').length === 4);
  await waitForImages('.modal .side-by-side img', 7);
  const panelInfo = await page.$$eval('.modal .pair-view figcaption', (es) => es.map((e) => e.textContent ?? ''));
  assert.equal(panelInfo.filter((t) => t.includes('unchanged')).length, 2);
  assert.ok(panelInfo.some((t) => /p\.5 → p\.6.*unchanged/.test(t)), panelInfo.join('\n'));
  assert.ok(panelInfo.some((t) => /p\.6 → p\.6.*unchanged/.test(t)), panelInfo.join('\n'));
  assert.ok(panelInfo.some((t) => /— → p\.6.*new/.test(t)), panelInfo.join('\n'));
  await clickText('.modal [role="tab"]', 'Difference');
  await waitForImages('.modal .single img[alt^="Difference of "]', 3);
  await page.click('.modal button[title="Close (Esc)"]');
  await page.waitForSelector('.modal', { hidden: true });
  console.log('PASS multi-page figure keeps moved, edited and new panels with decoded images and differences');

  assert(await page.evaluate(() => {
    const entry = [...document.querySelectorAll('.chg.fig')].find(e => e.textContent?.includes('Figure 4 → Figure 5'));
    const compare = entry?.querySelector<HTMLButtonElement>('button.link');
    compare?.click();
    return !!compare;
  }), 'The figure with an inserted first panel has a Compare button');
  await waitForImages('.modal .side-by-side img', 3);
  const labels = await page.$$eval('.modal .pair-view figcaption', es => es.map(e => e.textContent ?? ''));
  assert.ok(labels.some(t => /Panel \(a\).*— → p\.7.*new/.test(t)), labels.join('\n'));
  assert.ok(labels.some(t => /Panel \(b\).*p\.7 → p\.7.*changed/.test(t)), labels.join('\n'));
  await page.click('.modal button[title="Close (Esc)"]');
  await page.waitForSelector('.modal', { hidden: true });
  console.log('PASS the edited ring pairs with its original and the inserted cross is new');

  await clickText('.tabs button', 'Comments');

  await page.click('.chg.cmt .x.del');
  await page.waitForSelector('.toast');
  await page.click('.top h1 .home');
  await page.waitForSelector('.recent li');
  assert.equal(await page.$('.toast'), null, 'Undo must not carry comments into another comparison');
  await page.waitForFunction(() => (window as any).liveWorkers === 0);
  console.log('PASS leaving a comparison clears undo and terminates PDF workers');

  page.on('dialog', (dialog) => void dialog.accept());
  await clickText('button', 'Clear stored data');
  await page.waitForFunction(() => document.querySelectorAll('.recent li').length === 0);
  const counts = await page.evaluate(async () => Promise.all([
    ['pdf-diff-workspaces', 'workspaces'], ['pdf-diff-workspaces', 'files'], ['pdf-diff-cache', 'docs'],
  ].map(([name, store]) => new Promise<number>((resolve, reject) => {
      const req = indexedDB.open(name);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(store);
        const rows = tx.objectStore(store).count();
        tx.oncomplete = () => { db.close(); resolve(rows.result); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    }))));
  assert.deepEqual(counts, [0, 0, 0]);
  assert.deepEqual(errors, [], 'Browser errors');
  assert.deepEqual(unexpectedRequests, [], 'Unexpected network requests');
  console.log('PASS clear stored data removes comparisons, PDFs and extracted text');
} finally {
  await browser?.close();
  await new Promise<void>((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
}
