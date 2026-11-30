import assert from 'node:assert/strict';

import { computeLayout } from '../src/design/layout';

const CASES: Array<{
  name: string;
  w: number;
  h: number;
  sizeClass: 'phone' | 'tablet' | 'largeTablet';
  columns: 1 | 2;
  floating: boolean;
  landscape: boolean;
}> = [
  { name: 'iPhone 15', w: 393, h: 852, sizeClass: 'phone', columns: 1, floating: false, landscape: false },
  { name: 'iPad Split View 1/3', w: 375, h: 1024, sizeClass: 'phone', columns: 1, floating: false, landscape: false },
  { name: 'Android 7" portrait', w: 600, h: 960, sizeClass: 'tablet', columns: 1, floating: true, landscape: false },
  { name: 'Android 7" landscape', w: 960, h: 600, sizeClass: 'tablet', columns: 1, floating: true, landscape: true },
  { name: 'Android 10" portrait', w: 800, h: 1280, sizeClass: 'tablet', columns: 1, floating: true, landscape: false },
  { name: 'Android 10" landscape', w: 1280, h: 800, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: true },
  { name: 'iPad mini portrait', w: 744, h: 1133, sizeClass: 'tablet', columns: 1, floating: true, landscape: false },
  { name: 'iPad mini landscape', w: 1133, h: 744, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: true },
  { name: 'iPad 10.9" portrait', w: 820, h: 1180, sizeClass: 'tablet', columns: 1, floating: true, landscape: false },
  { name: 'iPad 10.9" landscape', w: 1180, h: 820, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: true },
  { name: 'iPad Pro 11" portrait', w: 834, h: 1210, sizeClass: 'tablet', columns: 1, floating: true, landscape: false },
  { name: 'iPad Pro 11" landscape', w: 1210, h: 834, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: true },
  { name: 'iPad Pro 13" portrait', w: 1032, h: 1376, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: false },
  { name: 'iPad Pro 13" landscape', w: 1376, h: 1032, sizeClass: 'largeTablet', columns: 1, floating: true, landscape: true },
];

for (const tc of CASES) {
  const m = computeLayout(tc.w, tc.h);
  assert.equal(m.sizeClass, tc.sizeClass, `${tc.name}: sizeClass`);
  assert.equal(m.columns, tc.columns, `${tc.name}: columns`);
  assert.equal(m.isFloatingSheet, tc.floating, `${tc.name}: isFloatingSheet`);
  assert.equal(m.isLandscape, tc.landscape, `${tc.name}: isLandscape`);
  assert.equal(m.isPortrait, !tc.landscape, `${tc.name}: isPortrait`);
  assert.ok(m.touchMin >= 44, `${tc.name}: touchMin >= 44`);
  if (tc.floating) {
    assert.ok(m.tabBarMaxWidth && m.tabBarMaxWidth <= 440, `${tc.name}: tabBarMaxWidth phone-sized`);
    assert.ok(m.contentMaxWidth === 680, `${tc.name}: contentMaxWidth matches Review (680)`);
  }
}

console.log(`PASS: tablet layout breakpoints verified across ${CASES.length} viewports (phone, split-screen, 6 tablets portrait & landscape).`);
