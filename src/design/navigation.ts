import { Animated, Easing, Platform } from 'react-native';

/**
 * One navigation motion system for every navigator.
 *
 * - Push: iOS keeps its native interactive slide. Android uses the iOS-style
 *   slide with parallax ('ios_from_right') instead of the platform default,
 *   so both phones feel the same.
 * - Sheets: native modal on iOS; Android slides up from the bottom.
 * - Web: no route animation (instant, like a website).
 */
const isAndroid = Platform.OS === 'android';
const isWeb = Platform.OS === 'web';

export const pushTransition = isWeb
  ? ({ animation: 'none' } as const)
  : isAndroid
    ? ({ animation: 'ios_from_right', gestureEnabled: true } as const)
    : ({ animation: 'default', gestureEnabled: true, fullScreenGestureEnabled: true } as const);

export const sheetTransition = isAndroid
  ? ({ presentation: 'modal', animation: 'slide_from_bottom' } as const)
  : ({ presentation: 'modal' } as const);

/**
 * Tab switch: a clean 200 ms fade where the outgoing screen reaches 0 opacity
 * before the incoming screen starts appearing, preventing double-exposure ghosting.
 */
type Progress = Animated.AnimatedInterpolation<number>;

export function makeTabTransition(bg: string, reduced = false) {
  if (reduced) {
    return {
      transitionSpec: {
        animation: 'timing' as const,
        config: { duration: 0 },
      },
      sceneStyleInterpolator: ({ current }: { current: { progress: Progress } }) => ({
        sceneStyle: {
          backgroundColor: bg,
          opacity: current.progress.interpolate({
            inputRange: [-0.01, 0, 0.01],
            outputRange: [0, 1, 0],
            extrapolate: 'clamp',
          }),
        },
      }),
    };
  }
  return {
    transitionSpec: {
      animation: 'timing' as const,
      config: { duration: 200, easing: Easing.bezier(0.23, 1, 0.32, 1) },
    },
    sceneStyleInterpolator: ({ current }: { current: { progress: Progress } }) => ({
      sceneStyle: {
        backgroundColor: bg,
        // Outgoing screen is fully gone by 0.45; incoming fades in only from 0.45 → 0.
        opacity: current.progress.interpolate({
          inputRange: [-1, -0.45, 0, 0.45, 1],
          outputRange: [0, 0, 1, 0, 0],
          extrapolate: 'clamp',
        }),
      },
    }),
  };
}

export const tabTransition = makeTabTransition('transparent');
export const tabTransitionReduced = makeTabTransition('transparent', true);
