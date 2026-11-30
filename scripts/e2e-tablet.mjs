// Tablet & iPad responsive visual + Shift scroll verification across all target sizes.
//
//   $env:EXPO_PUBLIC_PITCH="1"; npx expo start --web --port 8099
//   node scripts/e2e-tablet.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://localhost:8099';
const OUT = path.resolve('e2e-shots/tablet');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { id: 'ipad-mini-portrait', w: 744, h: 1133, shot: true },
  { id: 'ipad-mini-landscape', w: 1133, h: 744, shot: true },
  { id: 'ipad-portrait', w: 820, h: 1180, shot: false },
  { id: 'ipad-landscape', w: 1180, h: 820, shot: true },
  { id: 'ipad-pro11-portrait', w: 834, h: 1210, shot: false },
  { id: 'ipad-pro11-landscape', w: 1210, h: 834, shot: false },
  { id: 'ipad-pro13-portrait', w: 1032, h: 1376, shot: false },
  { id: 'ipad-pro13-landscape', w: 1376, h: 1032, shot: true },
  { id: 'android7-portrait', w: 600, h: 960, shot: false },
  { id: 'android7-landscape', w: 960, h: 600, shot: true },
  { id: 'android10-portrait', w: 800, h: 1280, shot: false },
  { id: 'android10-landscape', w: 1280, h: 800, shot: true },
  { id: 'ipad-split-view', w: 375, h: 1024, shot: true },
];

let failed = 0;
const ok = (cond, label, extra) => {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${label}`, cond ? '' : (extra ?? ''));
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Seed pitch onboarding done so /home renders directly.
await page.goto(`${BASE}/home?full`);
await page.waitForTimeout(2600);

for (const vp of VIEWPORTS) {
  console.log(`\n${vp.id} (${vp.w}x${vp.h})`);
  await page.setViewportSize({ width: vp.w, height: vp.h });
  await page.waitForTimeout(450);

  // Check home renders without horizontal overflow.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  ok(!overflow, 'Home has no horizontal overflow');

  if (vp.shot) {
    await page.screenshot({ path: path.join(OUT, `${vp.id}-home.png`) });
  }

  // Open the '+' Shift sheet and verify it opens + scrolls when height is tight.
  const shiftBtn = page.getByLabel('Shift', { exact: true }).first();
  if (await shiftBtn.isVisible()) {
    await shiftBtn.click();
    await page.waitForTimeout(850);
    if (vp.shot) {
      await page.screenshot({ path: path.join(OUT, `${vp.id}-shift.png`) });
    }
    const scrollInfo = await page.evaluate(() => {
      // Find the Shift modal overlay (rendered with aria-label="Shift" or containing "Your little isla")
      const candidates = Array.from(document.querySelectorAll('[aria-label="Shift"], [aria-label="LearnShift"]'));
      const overlay =
        candidates.find((el) => el.textContent && el.textContent.includes('Your little isla')) ??
        Array.from(document.querySelectorAll('div')).find(
          (el) => el.getAttribute('aria-label') && el.textContent?.includes('Your little isla'),
        );
      if (!overlay) return { found: false, scrollable: false, overflows: false, scrolled: false };
      const scrollers = Array.from(overlay.querySelectorAll('div')).filter((el) => {
        const s = getComputedStyle(el);
        return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.clientHeight > 0;
      });
      const scroller = scrollers.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!scroller) return { found: true, scrollable: false, overflows: false, scrolled: false };
      const before = scroller.scrollTop;
      const overflows = scroller.scrollHeight > scroller.clientHeight + 2;
      if (overflows) scroller.scrollTop = 120;
      return {
        found: true,
        scrollable: true,
        overflows,
        scrolled: overflows ? scroller.scrollTop > before : true,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      };
    });
    ok(scrollInfo.found && scrollInfo.scrollable, 'Shift sheet mounts scrollable container', JSON.stringify(scrollInfo));
    ok(scrollInfo.scrolled, 'Shift sheet scrolls when content exceeds height', JSON.stringify(scrollInfo));
    // Close Shift sheet via its header close button (last 'Close' element; first is the backdrop scrim).
    await page.getByLabel('Close', { exact: true }).last().click();
    await page.waitForTimeout(650);
  }
}

// Capture Insights, Learn, Profile on iPad Landscape (1180x820) & iPad Pro 13" Landscape (1376x1032)
for (const vp of [
  { id: 'ipad-landscape', w: 1180, h: 820 },
  { id: 'ipad-pro13-landscape', w: 1376, h: 1032 },
]) {
  await page.setViewportSize({ width: vp.w, height: vp.h });
  for (const route of ['insights', 'learn', 'profile']) {
    await page.goto(`${BASE}/${route}?full`);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(OUT, `${vp.id}-${route}.png`) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    ok(!overflow, `${vp.id} /${route} has no horizontal overflow`);
  }
}

// Bottom bar stays phone-sized (<= 440 px) on every tablet viewport.
await page.goto(`${BASE}/home?full`);
await page.waitForTimeout(1600);
for (const vp of VIEWPORTS.filter((v) => v.w >= 600)) {
  await page.setViewportSize({ width: vp.w, height: vp.h });
  await page.waitForTimeout(350);
  const barW = await page.evaluate(() => {
    // The bar itself is the tall flex row inside the tablist (the tablist is the full-width pinned wrapper).
    const rows = [...document.querySelectorAll('[role="tablist"], [role="tablist"] *')].filter(
      (e) => getComputedStyle(e).flexDirection === 'row' && e.getBoundingClientRect().height >= 60,
    );
    return rows.length ? Math.max(...rows.map((e) => e.getBoundingClientRect().width)) : -1;
  });
  ok(barW > 0 && barW <= 441, `${vp.id} bottom bar is phone-sized (${Math.round(barW)}px)`);
}

// Teacher Modules / Classes and Guardian: single centered column (<= 680 px) on tablet widths below laptop web.
for (const vp of [
  { id: 'ipad-mini-portrait', w: 744, h: 1133 },
  { id: 'ipad-pro11-portrait', w: 834, h: 1210 },
  { id: 'android7-landscape', w: 960, h: 600 },
]) {
  await page.setViewportSize({ width: vp.w, height: vp.h });
  for (const route of ['teacher', 'teacher/modules', 'teacher/review', 'guardian']) {
    await page.goto(`${BASE}/${route}?full`);
    await page.waitForTimeout(1800);
    const name = `${vp.id}-${route.replace('/', '-')}`;
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    ok(!overflow, `${name} has no horizontal overflow`);
    if (vp.w < 960) {
      // Widest card-like block on the page must respect the 680 px column.
      const widest = await page.evaluate(() => {
        let max = 0;
        for (const el of document.querySelectorAll('div')) {
          const cs = getComputedStyle(el);
          if (cs.position === 'absolute' || cs.position === 'fixed') continue;
          const r = el.getBoundingClientRect();
          if (r.height > 40 && r.height < 2000 && r.width < window.innerWidth - 4) max = Math.max(max, r.width);
        }
        return max;
      });
      ok(widest <= 681, `${name} content column <= 680px (${Math.round(widest)}px)`);
      if (route.startsWith('teacher')) {
        const barW = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('[role="tablist"], [role="tablist"] *')].filter(
            (e) => getComputedStyle(e).flexDirection === 'row' && e.getBoundingClientRect().height >= 60,
          );
          return rows.length ? Math.max(...rows.map((e) => e.getBoundingClientRect().width)) : -1;
        });
        ok(barW > 0 && barW <= 441, `${name} teacher bar is phone-sized (${Math.round(barW)}px)`);
      }
    }
  }
}

ok(errors.length === 0, 'zero uncaught page errors', errors.join(' | '));
await browser.close();
console.log(`\nDone. Screenshots saved to ${OUT}`);
process.exit(failed ? 1 : 0);
