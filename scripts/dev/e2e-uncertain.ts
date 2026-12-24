// "Uncertain match" on figure entries: take an alternative, keep a pair, and find both choices again after a reload.
//   npx tsx scripts/dev/e2e-uncertain.ts URL out-dir old.pdf new.pdf      (a pair with at least two uncertain figures)
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';

const [url, outDir, ...pdfs] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const tmp = path.resolve('e2e-tmp');
fs.mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp; // Snap Firefox cannot access /tmp.
const browser = await puppeteer.launch({ browser: 'firefox', executablePath: process.env.BROWSER_PATH || '/snap/bin/firefox', headless: true, defaultViewport: { width: 1500, height: 900 } });
const page = await browser.newPage();
page.setDefaultTimeout(150_000);
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(ok ? 'PASS' : 'FAIL', name, '—', detail);
};
page.on('pageerror', (e) => check('no page errors', false, (e as Error).message));
const settled = () => page.waitForFunction(() => document.querySelector('.change-list .chg') && !document.querySelector('.changes .note'));
const unsure = () => page.$$eval('.chg.fig', (els) => els.filter((e) => e.querySelector('.unsure')).map((e) => e.querySelector('.lbl')!.textContent!));
const shot = (name: string) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
/** Select the entry with this title by clicking its heading. */
const open = async (title: string) => {
  for (const e of await page.$$('.chg.fig')) {
    if ((await e.$eval('.lbl', (x) => x.textContent)) !== title) continue;
    await (await e.$('.chg-head'))!.click();
    await page.waitForSelector('.chg.fig.sel');
    return;
  }
  throw new Error(`no entry ${title}`);
};
const selected = () =>
  page.$eval('.chg.fig.sel', (e) => ({ unsure: !!e.querySelector('.unsure'), links: [...e.querySelectorAll('.unsure .link')].map((x) => x.textContent!) }));
const click = (i: number) => page.$$eval('.chg.fig.sel .unsure .link', (els, k) => (els.at(k as number) as HTMLElement).click(), i);

try {
  await page.goto(url, { waitUntil: 'load' });
  await (await page.$('input[type=file]'))!.uploadFile(...pdfs.map((p) => path.resolve(p)));
  await settled();
  const first = await unsure();
  check('uncertain figures are labelled', first.length > 1, `${first.length}: ${first.slice(0, 6).join(', ')}`);
  check('alternatives are not clickable before the entry is selected', (await page.$$('.unsure .link')).length === 0);

  await open(first[0]);
  await shot('uncertain-1-selected');
  const { links } = await selected();
  check('the selected entry offers alternatives and "Keep this pair"', links.length >= 2 && links.at(-1) === 'Keep this pair', links.join(' | '));
  await click(0);
  const [a, b] = links[0].split(' → ');
  const title = a === b ? `Figure ${a}` : `Figure ${a} → Figure ${b}`;
  await page.waitForFunction((t) => document.querySelector('.chg.fig.sel .lbl')?.textContent === t, {}, title);
  check('the chosen pair is selected and no longer uncertain', !(await selected()).unsure, title);
  const inView = await page.$eval('.chg.fig.sel', (e) => {
    const r = e.getBoundingClientRect();
    const l = e.closest('.change-list')!.getBoundingClientRect();
    return r.bottom > l.top && r.top < l.bottom;
  });
  check('its entry is on screen', inView);
  await settled();
  await shot('uncertain-2-chosen');

  const rest = await unsure();
  await open(rest[0]);
  await click(-1);
  await page.waitForFunction((t) => {
    const e = document.querySelector('.chg.fig.sel');
    return e?.querySelector('.lbl')?.textContent === t && !e?.querySelector('.unsure');
  }, {}, rest[0]);
  check('"Keep this pair" removes the label and keeps the pair', true, rest[0]);
  await settled();

  const left = await unsure();
  if (left.length) {
    await open(left[0]);
    await page.evaluate(() => ([...document.querySelectorAll('.chg.fig.sel .link')].find((x) => x.textContent === 'Compare') as HTMLElement).click());
    const head = await (await page.waitForSelector('.modal-head strong'))!.evaluate((e) => e.textContent!);
    check('the Compare dialog says so too', head.includes('uncertain match'), head);
    await new Promise((r) => setTimeout(r, 2500));
    await shot('uncertain-3-dialog');
    await page.keyboard.press('Escape');
  }
  await new Promise((r) => setTimeout(r, 2000)); // The workspace is saved with a delay.
  await page.reload({ waitUntil: 'load' });
  await settled();
  const again = await unsure();
  const titles = await page.$$eval('.chg.fig .lbl', (els) => els.map((e) => e.textContent!));
  check('both choices survive a reload', again.join() === left.join() && titles.includes(title) && titles.includes(rest[0]), `${left.length} labels before, ${again.length} after`);
} catch (e) {
  check('script completed', false, (e as Error).message.split('\n')[0]);
  await shot('uncertain-error');
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
