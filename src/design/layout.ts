import { space } from '@/design/tokens';

export type SizeClass = 'phone' | 'tablet' | 'largeTablet';

export const TABLET_MIN = 600;
export const LARGE_TABLET_MIN = 1024;
/** Tablet bottom bar width: roughly a phone-width pill. */
export const TAB_BAR_TABLET_W = 440;
/** Single-column staff/guardian page width on tablets (matches Review and Settings). */
export const PAGE_TABLET_W = 680;

export type LayoutMetrics = {
  width: number;
  height: number;
  shortestSide: number;
  sizeClass: SizeClass;
  /** True when the active window is at least tablet width (>= 600 dp). Automatically drops to false in narrow split-screen. */
  isTablet: boolean;
  /** True on large tablets / iPad Pro (>= 1024 dp). */
  isLargeTablet: boolean;
  /** True when width > height. */
  isLandscape: boolean;
  /** True when height >= width. */
  isPortrait: boolean;
  /** Number of primary content columns (1 on phone, 2 on tablet). */
  columns: 1 | 2;
  /** Max width for multi-column dashboard screens (Home, Insights, Learn, Profile). */
  contentMaxWidth: number;
  /** Max width for focused single-column forms and reading flows (Account, Onboarding). */
  formMaxWidth: number;
  /** Horizontal screen padding. */
  gutter: number;
  /** Gap between cards/columns. */
  cardGap: number;
  /** True when sheets and modals should present as centered floating cards instead of edge-to-edge bottom sheets. */
  isFloatingSheet: boolean;
  /** Max width for centered sheets/modals on tablets. */
  sheetMaxWidth: number;
  /** Max width for the floating bottom tab bar on tablets (undefined = full width with side margins on phone). */
  tabBarMaxWidth: number | undefined;
  /** Max width for single-column staff and guardian pages on native/tablet (teacher Modules, Classes, guardian). */
  pageMaxWidth: number;
  /** Multiplier for subtle motion travel distances on larger screens. */
  motionScale: number;
  /** Minimum interactive touch target size. */
  touchMin: number;
  /** Subtle typography scale multiplier on larger screens. */
  typeScale: number;
};

/** Pure computation of responsive metrics from window dimensions (shared by hook and tests). */
export function computeLayout(width: number, height: number): LayoutMetrics {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const shortestSide = Math.min(safeW, safeH);
  const isLandscape = safeW > safeH;
  const isPortrait = !isLandscape;
  const isLargeTablet = safeW >= LARGE_TABLET_MIN;
  const isTablet = safeW >= TABLET_MIN;
  const sizeClass: SizeClass = isLargeTablet ? 'largeTablet' : isTablet ? 'tablet' : 'phone';

  // One focused column on tablets, matching the teacher Review width.
  const columns: 1 | 2 = 1;
  const contentMaxWidth = isTablet ? PAGE_TABLET_W : 560;
  const formMaxWidth = isLargeTablet ? 680 : isTablet ? 620 : 560;
  const gutter = isLargeTablet ? 32 : isTablet ? 28 : space.screen;
  const cardGap = isTablet ? 16 : space.gap;
  const isFloatingSheet = isTablet;
  const sheetMaxWidth = isLargeTablet ? 620 : isTablet ? 580 : 560;
  // Phone-sized pill on every tablet so the bar never stretches across the screen.
  const tabBarMaxWidth = isTablet ? TAB_BAR_TABLET_W : undefined;
  const pageMaxWidth = isTablet ? PAGE_TABLET_W : 560;
  const motionScale = isLargeTablet ? 1.25 : isTablet ? 1.15 : 1;
  const touchMin = isTablet ? 48 : 44;
  const typeScale = isLargeTablet ? 1.06 : isTablet ? 1.03 : 1;

  return {
    width: safeW,
    height: safeH,
    shortestSide,
    sizeClass,
    isTablet,
    isLargeTablet,
    isLandscape,
    isPortrait,
    columns,
    contentMaxWidth,
    formMaxWidth,
    gutter,
    cardGap,
    isFloatingSheet,
    sheetMaxWidth,
    tabBarMaxWidth,
    pageMaxWidth,
    motionScale,
    touchMin,
    typeScale,
  };
}
