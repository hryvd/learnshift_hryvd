import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { ease, spring, useReducedMotion } from '@/design/motion';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';
import { useLayout } from '@/hooks/useLayout';

type Props = {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Sheet surface color override (wind-down uses the card color, Shift the bg). */
  surface?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** Max width on wide screens (web dashboards & tablets). */
  maxWidth?: number;
};

/**
 * In-screen bottom sheet on phones; centered floating modal card on tablets.
 * Scrim fades, sheet springs in, drag the grabber down to dismiss. Exit animates before unmount.
 */
export function BottomSheet({ visible, onClose, children, surface, style, accessibilityLabel, maxWidth = 560 }: Props) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { height: winH, isFloatingSheet, sheetMaxWidth, gutter, motionScale } = useLayout();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const h = useSharedValue(winH);

  const resolvedMaxW = isFloatingSheet ? Math.max(maxWidth, sheetMaxWidth) : maxWidth;
  const floatingLift = Math.round(24 * motionScale);

  if (visible && !mounted) setMounted(true);

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      drag.set(0);
      progress.set(
        reduced ? withTiming(1, { duration: 150, easing: ease.out }) : withSpring(1, spring.smooth),
      );
    } else {
      const done = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(setMounted, false);
      };
      progress.set(
        reduced
          ? withTiming(0, { duration: 130, easing: ease.out }, done)
          : withSpring(0, { ...spring.snappy, overshootClamping: true }, done),
      );
    }
  }, [visible, mounted, reduced, progress, drag]);

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      'worklet';
      drag.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 110 * motionScale || e.velocityY > 900) {
        scheduleOnRN(onClose);
      } else {
        drag.set(withSpring(0, spring.snappy));
      }
    },
  });

  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const sheet = useAnimatedStyle(() => {
    const p = progress.get();
    if (isFloatingSheet) {
      return {
        opacity: p,
        transform: [
          { translateY: (1 - p) * floatingLift + drag.get() },
          { scale: reduced ? 1 : 0.96 + p * 0.04 },
        ],
      };
    }
    return {
      transform: [{ translateY: (1 - p) * (h.get() + 40) + drag.get() }],
    };
  });

  if (!mounted) return null;

  const card = (
    <Animated.View
      accessibilityViewIsModal
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => h.set(e.nativeEvent.layout.height)}
      style={[
        isFloatingSheet ? styles.floating : styles.sheet,
        {
          backgroundColor: surface ?? c.card,
          paddingBottom: isFloatingSheet ? 20 : Math.max(insets.bottom, 16),
          paddingHorizontal: gutter,
          maxWidth: resolvedMaxW,
          maxHeight: Math.round(winH * 0.86),
        },
        style,
        sheet,
      ]}
    >
      <GestureDetector gesture={pan}>
        <View style={styles.handleZone}>
          <View style={[styles.grabber, { backgroundColor: c.textTertiary }]} />
        </View>
      </GestureDetector>
      {children}
    </Animated.View>
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={visible ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }, scrim]}>
        <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      </Animated.View>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        pointerEvents="box-none"
        style={[
          StyleSheet.absoluteFill,
          isFloatingSheet && [
            styles.floatingWrap,
            {
              paddingHorizontal: gutter,
              paddingTop: Math.max(insets.top, 20),
              paddingBottom: Math.max(insets.bottom, 20),
            },
          ],
        ]}
      >
        {card}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  floatingWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignSelf: 'center',
    marginHorizontal: 'auto',
    width: '100%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderCurve: 'continuous',
    paddingHorizontal: space.screen,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  floating: {
    width: '100%',
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
    paddingHorizontal: space.screen,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 32,
    shadowOffset: { width: 0, height: 12 },
    elevation: 20,
    overflow: 'hidden',
  },
  handleZone: { alignItems: 'center', paddingTop: 8, paddingBottom: 12 },
  grabber: { width: 36, height: 5, borderRadius: 3 },
});
