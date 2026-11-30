import { useEffect, useRef } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { ease, timing, useReducedMotion } from '@/design/motion';
import { variants, type Variant } from '@/design/typography';

import { Text, type TextProps } from './Text';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

type Props = {
  value: string | number;
  variant?: Variant;
  color?: TextProps['color'];
  style?: StyleProp<ViewStyle>;
  /** Roll from 0 on mount / re-activation. Default true. */
  fromZero?: boolean;
  /** When false, holds at 0 (when fromZero) until the screen transition finishes. Default true. */
  active?: boolean;
  /** Duration of the initial roll from 0 in ms. Default 900 ms. */
  duration?: number;
  accessibilityLabel?: string;
};

/**
 * Digit-wheel number. Each digit is a clipped column of 0–9 that scrolls
 * smoothly with strong ease-out (strictly zero rebound or overshoot).
 * Non-digits (":", "h", ",") render as static glyphs.
 */
export function AnimatedNumber({
  value,
  variant = 'statNumber',
  color,
  style,
  fromZero = true,
  active = true,
  duration = timing.counterRoll,
  accessibilityLabel,
}: Props) {
  const text = String(value);
  const chars = text.split('');
  const line = variants[variant].line;
  return (
    <View
      style={[styles.row, style]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={accessibilityLabel ?? text}
    >
      {chars.map((ch, i) => {
        // Key by position from the right so units/tens keep their wheel.
        const key = `${chars.length - i}`;
        if (ch >= '0' && ch <= '9') {
          return (
            <Digit
              key={key}
              digit={Number(ch)}
              variant={variant}
              color={color}
              line={line}
              fromZero={fromZero}
              active={active}
              duration={duration}
            />
          );
        }
        return (
          <Text key={key + ch} variant={variant} color={color} importantForAccessibility="no">
            {ch}
          </Text>
        );
      })}
    </View>
  );
}

function Digit({
  digit,
  variant,
  color,
  line,
  fromZero,
  active,
  duration,
}: {
  digit: number;
  variant: Variant;
  color: TextProps['color'];
  line: number;
  fromZero: boolean;
  active: boolean;
  duration: number;
}) {
  const reduced = useReducedMotion();
  const pos = useSharedValue(fromZero && !reduced ? 0 : digit);
  const hasRolled = useRef(!fromZero || reduced);

  useEffect(() => {
    if (reduced) {
      pos.set(digit);
      hasRolled.current = true;
      return;
    }
    if (!active) {
      if (fromZero) {
        pos.set(0);
        hasRolled.current = false;
      }
      return;
    }
    if (!hasRolled.current && fromZero) {
      pos.set(0);
      pos.set(withTiming(digit, { duration, easing: ease.outStrong }));
      hasRolled.current = true;
      return;
    }
    // Live update while already active: only changed digits roll smoothly.
    pos.set(withTiming(digit, { duration: timing.digitTick, easing: ease.outStrong }));
  }, [digit, active, fromZero, duration, reduced, pos]);

  const column = useAnimatedStyle(() => ({ transform: [{ translateY: -pos.get() * line }] }));

  return (
    <View style={{ height: line, overflow: 'hidden' }} importantForAccessibility="no-hide-descendants">
      {/* Invisible sizer keeps the width of the real digit. */}
      <Text variant={variant} style={styles.sizer}>
        {digit}
      </Text>
      <Animated.View style={[styles.column, column]}>
        {DIGITS.map((d) => (
          <Text key={d} variant={variant} color={color} style={{ height: line }}>
            {d}
          </Text>
        ))}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  sizer: { opacity: 0 },
  column: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
});
