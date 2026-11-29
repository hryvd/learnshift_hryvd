// Visual regression + tab-flicker check for the student app (pitch build, offline).
//
//   EXPO_PUBLIC_PITCH=1 npx expo start --web --port 8099   (in another terminal)
//   node scripts/e2e-visual.mjs [baseUrl]
//
// Saves Day and Night screenshots of Shift, Attention Mirror, Insights and Profile
// to e2e-shots/visual/, then switches tabs while sampling the screen background.
// A Night frame brighter than the threshold is a flash (fails the run).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://localhost:8099';
const OUT = path.resolve('e2e-shots/visual');
const NIGHT_MAX_LUMA = 60; // Night bg #0D1020 ≈ 15; a light flash is > 150.
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
const ok = (cond, label, extra) => {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${label}`, cond ? '' : (extra ?? ''));
};

/** Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced): returns mean luma. */
function meanLuma(buf) {
  let pos = 8;
  let w = 0;
  let h = 0;
  let type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const name = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      type = data[9];
    } else if (name === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  let sum = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < stride; x += bpp) sum += 0.2126 * cur[x] + 0.7152 * cur[x + 1] + 0.0722 * cur[x + 2];
    cur.copy(prev);
  }
  return sum / (w * h);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const warnings = [];
page.on('console', (m) => {
  if ((m.type() === 'error' || m.type() === 'warning') && /Received `|non-boolean|Each child/.test(m.text())) warnings.push(m.text().slice(0, 160));
});

async function setTheme(pref) {
  await page.goto(`${BASE}/home?full`);
  await page.waitForTimeout(2500);
  await page.evaluate((p) => {
    const key = 'learnshift-pitch';
    const raw = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":0}');
    raw.state.themePref = p;
    localStorage.setItem(key, JSON.stringify(raw));
  }, pref);
  await page.goto(`${BASE}/home?full`);
  await page.waitForTimeout(3000);
}

const tab = (name) => page.getByRole('tab', { name }).or(page.getByLabel(name, { exact: true })).first();

for (const theme of ['day', 'night']) {
  console.log(`${theme === 'day' ? 'Day' : 'Night'} mode`);
  await setTheme(theme);
  await page.getByLabel('Shift', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, `${theme}-shift.png`) });
  ok(await page.getByText('Your little isla').first().isVisible(), 'Shift card opens with all tiles');
  await page.getByText('Attention Mirror').first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, `${theme}-mirror.png`), fullPage: true });
  ok(await page.getByText('Start here').first().isVisible(), 'Mirror leads with the setup checklist');
  for (const route of ['insights', 'profile']) {
    await page.goto(`${BASE}/${route}?full`);
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(OUT, `${theme}-${route}.png`) });
  }

  // Tab flicker: sample a background strip (above the tab bar) while switching tabs.
  // The strip above each screen title is plain canvas on every tab.
  const clip = { x: 0, y: 4, width: 400, height: 16 };
  let peak = 0;
  let low = 255;
  let base = 0;
  await page.goto(`${BASE}/home?full`);
  await page.waitForTimeout(4000);
  base = meanLuma(await page.screenshot({ clip }));
  for (const [from, to] of [['Insights', 'Insights'], ['Profile', 'Profile'], ['Home', 'Home'], ['Insights', 'Insights']]) {
    void from;
    await tab(to).click();
    const t0 = Date.now();
    while (Date.now() - t0 < 450) {
      const l = meanLuma(await page.screenshot({ clip }));
      peak = Math.max(peak, l);
      low = Math.min(low, l);
    }
    await page.waitForTimeout(400);
  }
  console.log(`    canvas luma at rest ${base.toFixed(0)}; while switching: darkest ${low.toFixed(0)}, brightest ${peak.toFixed(0)}`);
  if (theme === 'night') ok(peak < NIGHT_MAX_LUMA, `no light flash between Night tabs (peak ${peak.toFixed(0)} < ${NIGHT_MAX_LUMA})`);
  else ok(low > 180, `no dark dip between Day tabs (darkest ${low.toFixed(0)} > 180)`);
}

ok(errors.length === 0, 'no page errors', errors.slice(0, 3));
// Known, pre-existing: one `accessible={false}` web warning when the Shift card opens.
if (warnings.length) console.log(`  note: ${warnings.length} React dev warning(s) in the console (not failing the run)`);
await browser.close();
console.log(`\n${failed ? `${failed} failed` : 'all passed'} · screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
