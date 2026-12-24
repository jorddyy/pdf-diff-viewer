// Welcome page, built-in example, Help, and small behaviours around them (PASS/FAIL). Needs no PDFs.
//   npx tsx scripts/dev/e2e-welcome.ts URL out-dir      (BROWSER=chromium for Chromium)
import puppeteer from 'puppeteer-core';
import { PDFDocument, StandardFonts } from '@pdfme/pdf-lib';
import path from 'node:path';
import fs from 'node:fs';

const [url, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const tmp = path.resolve('e2e-tmp');
fs.mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp; // Snap Firefox cannot access /tmp.
const chromium = process.env.BROWSER === 'chromium';
const browser = await puppeteer.launch({
  browser: chromium ? 'chrome' : 'firefox',
  executablePath: process.env.BROWSER_PATH || (chromium ? '/snap/bin/chromium' : '/snap/bin/firefox'),
  headless: true,
  defaultViewport: { width: 1400, height: 900 },
  ...(chromium ? { userDataDir: fs.mkdtempSync(path.join(tmp, 'chromium-')) } : {}),
});
const page = await browser.newPage();
page.setDefaultTimeout(20_000);
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(ok ? 'PASS' : 'FAIL', name, '—', detail);
};
page.on('pageerror', (e) => check('no page errors', false, (e as Error).message));
const outside: string[] = [];
page.on('request', (r) => /^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin && outside.push(r.url()));
const shot = (name: string, fullPage = false) => page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage });
const clickText = (sel: string, text: string) =>
  page.evaluate((s, t) => {
    const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.textContent!.includes(t));
    el?.click();
    return !!el;
  }, sel, text);
const settled = () => page.waitForFunction(() => document.querySelector('.change-list .chg') && !document.querySelector('.changes .note'));
const entries = () => page.$$eval('.change-list .chg', (els) => els.map((e) => e.textContent!.replace(/\s+/g, ' ')));
const workspaces = () =>
  page.evaluate(() => new Promise<number>((resolve) => {
    const req = indexedDB.open('pdf-diff-workspaces');
    req.onsuccess = () => {
      const rows = req.result.transaction('workspaces').objectStore('workspaces').count();
      rows.onsuccess = () => { req.result.close(); resolve(rows.result); };
    };
  }));

try {
  // Figure drawing can be made to fail, to see what the dialog does then.
  await page.evaluateOnNewDocument(() => {
    const read = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (...args: Parameters<typeof read>) {
      if ((window as any).failRead) throw new Error('Synthetic drawing failure');
      return read.apply(this, args);
    };
  });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.welcome .guide');
  await shot('welcome');
  await page.setViewport({ width: 1400, height: 1700 });
  await shot('welcome-long');
  await page.setViewport({ width: 420, height: 900 });
  const wide = await page.$eval('.welcome', (e) => e.scrollWidth - e.clientWidth);
  check('the welcome page fits a narrow window', wide <= 0, `${wide}px too wide`);
  await shot('welcome-narrow');
  await page.setViewport({ width: 1400, height: 900 });
  await clickText('.view .btn', 'Auto');
  await clickText('.view .btn', 'Light');
  await shot('welcome-dark');
  await clickText('.view .btn', 'Dark');

  await clickText('.start .btn', 'Try an example');
  await settled();
  await new Promise((r) => setTimeout(r, 1500));
  await shot('example');
  const list = await entries();
  console.log(list.map((t) => '   ' + t.slice(0, 170)).join('\n'));
  check('the example lists number, text, moved and figure changes', ['Number', 'Moved', 'Figure added', 'Figure changed'].every((b) => list.some((t) => t.includes(b))) && list.some((t) => t.includes('preferred')), `${list.length} entries`);
  check('the caption of the new figure is listed once', list.filter((t) => t.includes('Sketch of the marked track')).length === 1);

  // A click on that caption's highlight opens the figure's entry.
  const key = await page.evaluate(() => {
    const e = [...document.querySelectorAll('.chg.fig')].find((x) => x.textContent!.includes('Sketch of the marked track'));
    (e?.querySelector('.chg-head') as HTMLElement)?.click();
    return e?.querySelector('.lbl')?.textContent;
  });
  await page.waitForSelector('.chg.fig.sel');
  check('the new figure can be selected', key === 'Figure 1', key);

  await clickText('.tabs button', 'Comments');
  await page.waitForSelector('.chg.cmt');
  check('the example has review comments', (await page.$$('.chg.cmt')).length === 5);
  await new Promise((r) => setTimeout(r, 500));
  await shot('example-comments');
  await clickText('.tabs button', 'Contents');
  await new Promise((r) => setTimeout(r, 300));
  await shot('example-contents');
  await clickText('.tabs button', 'Changes');

  // Help, and keys that must not reach the page behind it.
  await clickText('.view .btn', 'Help');
  await page.waitForSelector('.modal.help');
  await shot('help');
  const before = await page.$eval('.chg.sel', (e) => e.textContent);
  await page.keyboard.press('j');
  check('j does nothing behind the Help window', (await page.$eval('.chg.sel', (e) => e.textContent)) === before);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal'));
  check('Esc closes Help and keeps the selection', !!(await page.$('.chg.sel')));

  // "g" also works when the filters hide every change.
  for (let e; (e = await page.$('.filters .chip.on')); ) await e.click();
  await page.waitForFunction(() => !document.querySelector('.change-list .chg'));
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('g');
  check('g goes to the page box with an empty list', await page.evaluate(() => !!document.activeElement?.closest('.pagebox')));
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await new Promise((r) => setTimeout(r, 1200)); // Saved shortly after the last change.
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.filters .chip');
  for (const e of (await page.$$('.filters .chip')).slice(0, 5)) await e.click();
  await settled();

  await page.waitForFunction(() => document.querySelectorAll('.col .page canvas').length > 1);

  // A drawing failure in the Compare window is shown and can be tried again.
  await page.evaluate(() => ([...document.querySelectorAll('.chg.fig')].find((e) => e.textContent!.includes('Figure changed'))?.querySelector('button.link') as HTMLElement).click());
  await page.waitForSelector('.modal .side-by-side img');
  await page.evaluate(() => ((window as any).failRead = true));
  await clickText('.modal [role="tab"]', 'Difference');
  await page.waitForSelector('.modal .missing[role="alert"]');
  await shot('compare-failed');
  await page.evaluate(() => ((window as any).failRead = false));
  await clickText('.modal .missing .link', 'Try again');
  await page.waitForSelector('.modal img[alt^="Difference of "]');
  check('a failed difference is reported and can be tried again', true);
  await shot('compare');
  await page.keyboard.press('Escape');

  // Opening the example again continues with the saved one.
  await new Promise((r) => setTimeout(r, 1000));
  await clickText('.home', 'PDF diff');
  await page.waitForSelector('.recent li');
  await shot('welcome-recent');
  await clickText('.start .btn', 'Try an example');
  await page.waitForSelector('.chg');
  await new Promise((r) => setTimeout(r, 1500));
  const n = await workspaces();
  check('the example is saved only once', n === 1, `${n} saved`);

  // Long file names without a version number: the header stays on one row and shows where they differ.
  await new Promise((r) => setTimeout(r, 1000));
  await clickText('.home', 'PDF diff');
  await page.waitForSelector('.recent li');
  const long: string[] = [];
  for (const [name, colour] of [['before_the_summer_holidays', 'amber'], ['after_the_second_review', 'cobalt']]) {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const sheet = pdf.addPage([595, 842]);
    for (let i = 0; i < 12; i++) sheet.drawText(i === 5 ? `The sample colour is ${colour}.` : `This is invented paragraph ${i} describing a quiet garden and its plants.`, { x: 65, y: 760 - 30 * i, size: 11, font });
    const file = path.resolve(outDir, `Garden_measurements_of_the_whole_village_${name}.pdf`);
    fs.writeFileSync(file, await pdf.save());
    long.push(file);
  }
  await (await page.$('input[type=file]'))!.uploadFile(...long);
  await settled();
  const header = await page.evaluate(() => ({
    rows: new Set([...document.querySelectorAll('header.top > *')].map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 20))).size,
    chips: [...document.querySelectorAll('.vchip .vl')].map((e) => e.textContent),
    boxes: [...document.querySelectorAll('.col')].every((c) => c.querySelector('.pagebox')!.getBoundingClientRect().right < c.getBoundingClientRect().right),
    over: document.documentElement.scrollWidth - innerWidth,
  }));
  await shot('long-names');
  check('long file names keep the header on one row', header.rows === 1 && header.over <= 0, JSON.stringify(header));
  check('the page boxes stay in view', header.boxes);
  check('long file names are shortened to where they differ', header.chips.every((c) => c!.startsWith('…')), header.chips.join(' | '));
  check('nothing outside this site is contacted', outside.length === 0, outside.join(', '));
} catch (e) {
  await shot('failed').catch(() => {});
  check('ran to the end', false, (e as Error).message);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
