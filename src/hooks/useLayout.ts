import { useWindowDimensions } from 'react-native';

import { computeLayout, type LayoutMetrics } from '@/design/layout';

export { computeLayout, LARGE_TABLET_MIN, TABLET_MIN, type LayoutMetrics, type SizeClass } from '@/design/layout';

/**
 * Live responsive layout metrics driven by `useWindowDimensions`.
 * Reacts automatically to orientation changes, iPad Split View / Slide Over,
 * and Android multi-window resizing.
 */
export function useLayout(): LayoutMetrics {
  const { width, height } = useWindowDimensions();
  return computeLayout(width, height);
}
