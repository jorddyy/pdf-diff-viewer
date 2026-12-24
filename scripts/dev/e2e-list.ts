// Resizable sidebar, search box, previous/next in the figure window (PASS/FAIL).
//   npx tsx scripts/dev/e2e-list.ts URL out-dir [old.pdf new.pdf word]      (without PDFs: the built-in example)
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';

const [url, outDir, ...rest] = process.argv.slice(2);
const word = rest[2] ?? 'penguin';
fs.mkdirSync(outDir, { recursive: true });
const tmp = path.resolve('e2e-tmp');
fs.mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp; // Snap Firefox cannot access /tmp.
const browser = await puppeteer.launch({ browser: 'firefox', executablePath: process.env.BROWSER_PATH || '/snap/bin/firefox', headless: true, defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
page.setDefaultTimeout(rest.length ? 150_000 : 20_000);
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(ok ? 'PASS' : 'FAIL', name, '—', detail);
};
page.on('pageerror', (e) => check('no page errors', false, (e as Error).message));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const shot = (name: string) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const settled = () => page.waitForFunction(() => document.querySelector('.change-list .chg') && !document.querySelector('.changes .note') && document.querySelectorAll('.col .page canvas').length > 1);
const layout = () =>
  page.evaluate(() => ({
    side: Math.round(document.querySelector('.side')!.getBoundingClientRect().width),
    zoom: document.querySelector('.zoom')!.textContent,
    pages: [...document.querySelectorAll<HTMLInputElement>('.pagebox input')].map((e) => e.value).join(),
  }));
const drag = async (dx: number) => {
  const b = (await (await page.$('.splitter'))!.boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + 300];
  await page.mouse.move(x, y);
  await page.mouse.down();
  const to = Math.max(1, Math.min(1398, x + dx));
  await page.mouse.move((x + to) / 2, y, { steps: 4 });
  const during = await layout();
  await page.mouse.move(to, y, { steps: 4 });
  await page.mouse.up();
  await pause(400);
  return during;
};
const titles = () => page.$$eval('.change-list .chg', (els) => els.map((e) => e.textContent!));
const search = async (q: string) => {
  await page.keyboard.press('/');
  await page.waitForFunction(() => document.activeElement?.matches('.search input'));
  await page.keyboard.type(q);
  await pause(500);
};
const figure = () => page.$eval('.modal', (m) => ({ title: m.querySelector('strong')!.textContent!, at: m.querySelector('.steps .small')?.textContent ?? '', mode: m.querySelector('.modes .on')?.textContent ?? '', x: Math.round(m.querySelector('[aria-label="Next figure"]')?.getBoundingClientRect().x ?? 0) }));

try {
  await page.goto(url, { waitUntil: 'load' });
  if (rest.length) await (await page.$('input[type=file]'))!.uploadFile(...rest.slice(0, 2).map((p) => path.resolve(p)));
  else await page.$$eval('.start .btn', (els) => (els[1] as HTMLElement).click());
  await settled();

  // Sidebar
  const before = await layout();
  const during = await drag(200);
  const wide = await layout();
  check('dragging the edge widens the sidebar', wide.side === before.side + 200, `${before.side} → ${wide.side}`);
  check('the pages are fitted again only at the end', during.zoom === before.zoom && wide.zoom !== before.zoom, `${before.zoom} → ${during.zoom} → ${wide.zoom}`);
  check('the pages stay where they were', wide.pages === before.pages, wide.pages);
  check('nothing got selected by dragging', (await page.evaluate(() => getSelection()!.toString())) === '');
  await shot('wide');
  await drag(2000);
  check('the pages keep at least 40% of the window', (await layout()).side <= 840, (await layout()).side);
  await drag(-2000);
  check('the sidebar stays usable', (await layout()).side === 240, (await layout()).side);
  await shot('narrow');
  await page.focus('.splitter');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  check('arrow keys resize too', (await layout()).side === 300, (await layout()).side);
  await pause(1200);
  await page.reload({ waitUntil: 'load' });
  await settled();
  check('the width is remembered', (await layout()).side === 300, (await layout()).side);
  const b = (await (await page.$('.splitter'))!.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + 200, { count: 2 });
  await pause(300);
  check('a double click resets it', (await layout()).side === 340, (await layout()).side);

  // Search
  const all = (await titles()).length;
  await search(word);
  const hits = await titles();
  check('the search shortens the list', hits.length > 0 && hits.length < all, `${hits.length} of ${all}`);
  check('the found words are marked', await page.evaluate(() => !('highlights' in CSS) || (CSS as any).highlights.has('found')));
  await shot('search');
  await page.keyboard.press('Enter');
  await pause(200);
  const first = await page.$eval('.chg.sel', (e) => (e as HTMLElement).dataset.key);
  await page.keyboard.press('Enter');
  await pause(200);
  const second = await page.$eval('.chg.sel', (e) => (e as HTMLElement).dataset.key);
  const keys = await page.$$eval('.chg', (els) => els.map((e) => (e as HTMLElement).dataset.key));
  check('Enter steps through what was found', first === keys[0] && second === keys[Math.min(1, keys.length - 1)], `${first}, ${second}`);
  await page.keyboard.press('Escape');
  await pause(300);
  check('Esc empties the search and keeps the selection', (await titles()).length === all && !!(await page.$('.chg.sel')));
  await search('zzzz');
  await shot('search-empty');
  check('an empty result says so', (await page.$eval('.change-list .empty', (e) => e.textContent!)).includes('Nothing found'));
  // A click on a highlight that the search leaves out brings its entry back.
  await page.$eval('.pane', (p) => (p.scrollTop = 0));
  await pause(500);
  const box = await page.evaluate(() => {
    for (const m of document.querySelectorAll('.pane .mk:not(.fig):not(.caret)')) {
      const r = m.getBoundingClientRect();
      if (r.width > 8 && r.top > 120 && r.bottom < innerHeight - 20) return [r.x + r.width / 2, r.y + r.height / 2];
    }
    return null;
  });
  if (box) {
    await page.mouse.click(box[0], box[1]);
    await pause(500);
    check('a click on a highlight finds its entry again', (await titles()).length === all && !!(await page.$('.chg.sel')));
  }

  // Previous and next figure
  await page.$eval('.chg.fig button.link', (e) => (e as HTMLElement).click());
  await page.waitForSelector('.modal .steps');
  const one = await figure();
  check('the figure window shows the position in the list', /^1 of \d+$/.test(one.at) && (await page.$eval('[aria-label="Previous figure"]', (e) => (e as HTMLButtonElement).disabled)), one.at);
  await page.click('[aria-label="Next figure"]');
  await page.waitForSelector('.modal .pair-view img');
  const two = await figure();
  check('Next shows the next figure', two.title !== one.title && two.at.startsWith('2 of'), `${one.title}, then ${two.title}`);
  check('the button stays under the mouse', one.x === two.x && one.x > 0, `${one.x}, ${two.x}`);
  await shot('figure');
  await page.keyboard.press('3');
  await page.waitForSelector('.modal img[alt^="Difference of "]').catch(() => {});
  await shot('figure-difference');
  await page.keyboard.press('k');
  await pause(300);
  const back = await figure();
  check('k goes back', back.title === one.title, back.title);
  await page.keyboard.press('j');
  await pause(300);
  const again = await figure();
  check('the chosen view stays', again.title === two.title && again.mode === 'Difference', again.mode);
  await page.keyboard.press('Escape');
  await pause(300);
  check('the list shows the last figure', two.title.includes((await page.$eval('.chg.sel .lbl', (e) => e.textContent!)).match(/\d+/)![0]), await page.$eval('.chg.sel .lbl', (e) => e.textContent));

  // A click just before a reload is kept.
  await pause(1200);
  await page.$$eval('.tabs button', (els) => (els[1] as HTMLElement).click());
  await pause(100);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.tabs .on');
  const tab = await page.$eval('.tabs .on', (e) => e.textContent);
  check('a tab chosen just before a reload is kept', tab === 'Contents', tab);

  // A second reload while the first is still opening keeps the scroll position.
  await page.waitForSelector('.col .page canvas');
  await pause(800);
  await page.$$eval('.pane', (ps) => (ps[1].scrollTop = 900));
  await pause(1200);
  const at = () => page.$$eval('.pane', (ps) => Math.round(ps[1].scrollTop));
  const was = await at();
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.tabs .on');
  await pause(100);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.col .page canvas');
  await pause(1200);
  const now = await at();
  check('two quick reloads keep the scroll position', was > 100 && Math.abs(now - was) < 30, `${was}px, then ${now}px`);

  // Compare works from its first moment, also while the PDFs are still opening.
  await page.$$eval('.tabs button', (els) => (els[0] as HTMLElement).click());
  await pause(1200);
  await page.evaluateOnNewDocument(() => {
    new MutationObserver((_, observer) => {
      const link = [...document.querySelectorAll<HTMLElement>('.chg.fig button.link')].find((b) => b.textContent === 'Compare');
      if (!link) return;
      observer.disconnect();
      (window as any).early = !document.querySelector('.col .page');
      link.click();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => 'early' in window);
  const opened = await page.waitForSelector('.modal .pair-view img', { timeout: 15_000 }).then(() => true, () => false);
  check('Compare opens the figure, also when clicked early', opened, (await page.evaluate(() => (window as any).early)) ? 'clicked before the pages were there' : 'the pages were there already');
} catch (e) {
  await shot('failed').catch(() => {});
  check('ran to the end', false, (e as Error).message);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
