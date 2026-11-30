import { Platform } from 'react-native';
import {
  Easing,
  FadeIn,
  FadeInDown,
  ReduceMotion,
  useReducedMotion,
  type WithSpringConfig,
} from 'react-native-reanimated';

/** Spring presets. UI chrome uses critically damped / clamped springs (no bounce); only playful mascot/reward pops use `bouncy`. */
export const spring = {
  snappy: { damping: 24, stiffness: 300, mass: 1, overshootClamping: true, reduceMotion: ReduceMotion.System },
  smooth: { damping: 28, stiffness: 200, mass: 1, overshootClamping: true, reduceMotion: ReduceMotion.System },
  bouncy: { damping: 12, stiffness: 200, mass: 1, reduceMotion: ReduceMotion.System },
  /** Gauges and rings: calm settle with zero overshoot. */
  draw: { damping: 26, stiffness: 140, mass: 1, overshootClamping: true, reduceMotion: ReduceMotion.System },
  /** Switch knob and track: crisp ~200 ms settle, no overshoot. */
  toggle: { duration: 200, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** Rows a switch reveals or hides: ~240 ms, no bounce. */
  reveal: { duration: 240, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** Critically damped UI settle (~240 ms): release, thumbs, toggles. Never wobbles. */
  ui: { duration: 240, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** Press release back to rest (~260 ms, no overshoot). */
  release: { duration: 260, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** + button → Shift card. Smooth ~400 ms, critically damped (no bounce). */
  morphOpen: { duration: 400, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** Card → + button. Crisp ~320 ms, no overshoot. */
  morphClose: { duration: 320, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  /** Night: matched pace, critically damped. */
  morphOpenNight: { duration: 420, dampingRatio: 1, reduceMotion: ReduceMotion.System },
  morphCloseNight: { duration: 340, dampingRatio: 1, reduceMotion: ReduceMotion.System },
} as const satisfies Record<string, WithSpringConfig>;

export const pressScale = {
  button: 0.96,
  card: 0.98,
} as const;

export const timing = {
  stagger: 40,
  widgetStagger: 30,
  tabTransition: 200,
  counterRoll: 900,
  digitTick: 320,
  chartDraw: 650,
  sheetOpen: 400,
  sheetClose: 320,
  contentFade: 180,
  themeCrossfade: 1200,
  blinkMin: 3000,
  blinkMax: 6000,
  breath: 3000,
  shimmer: 1100,
} as const;

export const ease = {
  inOut: Easing.bezier(0.45, 0, 0.55, 1),
  out: Easing.bezier(0.22, 1, 0.36, 1),
  /** Strong ease-out for press-in and entrances. */
  outStrong: Easing.bezier(0.23, 1, 0.32, 1),
  /** iOS drawer curve. */
  drawer: Easing.bezier(0.32, 0.72, 0, 1),
} as const;

/** Press-in duration: fast enough to feel instant, long enough to be seen. */
export const PRESS_IN_MS = 110;

/**
 * Entry for stacked cards: a quiet fade with a 6 px rise (280 ms strong
 * ease-out), 30 ms stagger capped at 6 items. It plays alongside the native
 * screen slide, so it stays small: content arriving, not a second animation.
 */
export function enterAt(index: number, reduced: boolean, scale = 1) {
  const delay = Math.min(index, 6) * 30;
  // Reanimated's web layout animations leave content hidden (visibility:
  // hidden until a keyframe that never starts), so web renders without them.
  if (Platform.OS === 'web') return undefined;
  if (reduced) return FadeIn.delay(delay).duration(200);
  const rise = Math.round(6 * scale);
  return FadeInDown.delay(delay)
    .duration(280)
    .easing(ease.outStrong)
    .withInitialValues({ opacity: 0, transform: [{ translateY: rise }] });
}

export { useReducedMotion };

/** Layout animations are native-only; see `enterAt`. */
export function nativeOnly<T>(anim: T): T | undefined {
  return Platform.OS === 'web' ? undefined : anim;
}
