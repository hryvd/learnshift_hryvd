import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { ease, timing, useReducedMotion } from '@/design/motion';
import { useTheme } from '@/design/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

type Props = {
  progress: number;
  size: number;
  stroke?: number;
  color?: string;
  track?: string;
  /** When false, holds at empty placeholder track until the screen transition finishes. Default true. */
  active?: boolean;
  children?: ReactNode;
  accessibilityLabel?: string;
};

/** Progress ring that draws on smoothly without bounce. Starts at 12 o'clock. */
export function Ring({ progress, size, stroke = 10, color, track, active = true, children, accessibilityLabel }: Props) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const p = useSharedValue(reduced ? progress : 0);

  useEffect(() => {
    const v = Math.max(0, Math.min(1, progress));
    if (reduced) {
      p.set(v);
      return;
    }
    if (!active) {
      p.set(0);
      return;
    }
    p.set(withTiming(v, { duration: timing.chartDraw, easing: ease.outStrong }));
  }, [progress, active, reduced, p]);

  const props = useAnimatedProps(() => ({ strokeDashoffset: circ * (1 - p.get()) }));

  return (
    <View
      style={{ width: size, height: size }}
      accessible={!!accessibilityLabel || undefined}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
    >
      <Svg width={size} height={size} style={styles.rotate}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track ?? c.chartIdle} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color ?? c.accent}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circ} ${circ}`}
          animatedProps={props}
        />
      </Svg>
      {children ? <View style={styles.center}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rotate: { transform: [{ rotate: '-90deg' }] },
  center: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
