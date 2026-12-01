import { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui';
import type { WindowRect } from '@/components/ui/FloatingBar';
import { haptic } from '@/design/haptics';
import { ease, spring, timing, useReducedMotion } from '@/design/motion';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';
import { FONT_MAIN } from '@/design/typography';
import { useLayout } from '@/hooks/useLayout';
import { useT } from '@/i18n/useT';

import { ShiftSheetContent } from './ShiftSheet';

const BTN_PHONE = 58;
const BTN_TABLET = 64;
const CLOSE_PHONE = 36;
const CLOSE_TABLET = 40;
/** Header starts fading in once the 400 ms card expansion is ~90% complete. */
const HEADER_DELAY_MS = 320;
/** Widgets start staggering in right after the header begins appearing. */
const WIDGETS_DELAY_MS = 350;
/** Content fades out quickly; the card starts shrinking right behind it. */
const CONTENT_EXIT_MS = 120;
/** The card begins collapsing this long after the content starts to leave. */
const CLOSE_DELAY_MS = 40;
/** Close is slightly longer than open so the landing on the button reads clearly. */
const CLOSE_MS = 380;
/** Soft in-out: no sudden start, no long creeping tail, so it lands cleanly on the button. */
const CLOSE_EASE = Easing.bezier(0.4, 0, 0.2, 1);
/** The card dissolves into the real button over this long once it has landed. */
const LAND_MS = 160;

/**
 * The center '+' becomes the Shift card as ONE object, in three layers:
 *  1. Shape: a plain rounded rect whose frame, radius and color travel from the
 *     button circle to the card (~400 ms, no bounce). Shadow appears only once
 *     the card is fully open to avoid per-frame shadow rasterization.
 *  2. Content: header fades in once the card is ~90% open, followed by widgets
 *     staggering 30 ms apart. On close, widgets and header leave first, then
 *     the card shrinks back into '+'.
 *  3. Glyph: the '+' itself flies to the close button and turns into '×'.
 */
export function ShiftMorph({
  visible,
  origin,
  onClose,
  onPresenceChange,
  progress,
}: {
  visible: boolean;
  origin: WindowRect | null;
  onClose: () => void;
  /** True while the morph is mounted and owns the center button visual. */
  onPresenceChange?: (mounted: boolean) => void;
  /** 0 = closed, 1 = open. Owned by the layout so the screen behind can recede. */
  progress: SharedValue<number>;
}) {
  const { c, isNight } = useTheme();
  // At night the card uses the lifted card tone (not the page bg) plus an edge glow,
  // so its growth stays visible against the dark screen.
  const surface = isNight ? c.card : c.bg;
  const colorEnd = isNight ? 0.85 : 0.65;
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const layout = useLayout();
  const { width: winW, height: winH, isTablet, isFloatingSheet, isLandscape, sheetMaxWidth, gutter, motionScale } = layout;

  const btnSize = isTablet ? BTN_TABLET : BTN_PHONE;
  const closeSize = isTablet ? CLOSE_TABLET : CLOSE_PHONE;
  const safeTop = Math.max(insets.top, 16);
  const safeBottom = Math.max(insets.bottom, 20);
  const availableH = Math.max(240, winH - safeTop - safeBottom);
  const maxCardH = isFloatingSheet
    ? Math.min(Math.round(availableH * (isLandscape ? 0.92 : 0.84)), 760)
    : Math.round(winH * 0.85);

  const [mounted, setMounted] = useState(visible);
  /** True only after the card has finished opening; gates the expensive boxShadow. */
  const [settled, setSettled] = useState(false);
  /** True once the card has landed on the button and is dissolving into the real one. */
  const [landing, setLanding] = useState(false);
  const [prevVisible, setPrevVisible] = useState(visible);
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  const drag = useSharedValue(0);
  /** Whole-overlay opacity: used to hand off to a new page without the shrink. */
  const fade = useSharedValue(1);
  /** Header opacity/rise progress, sequenced after the card opens and before it closes. */
  const headerProgress = useSharedValue(0);
  const navigatingRef = useRef(false);
  const initialCardH = Math.min(Math.round(maxCardH * 0.9), 640);
  const cardH = useSharedValue(initialCardH);
  const cardTop = useSharedValue(
    isFloatingSheet ? safeTop + Math.max(0, (availableH - initialCardH) / 2) : winH - initialCardH,
  );
  const rowY = useSharedValue(23);
  const rowH = useSharedValue(closeSize);

  if (visible && !mounted) setMounted(true);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (settled) setSettled(false);
    if (landing) setLanding(false);
  }

  // The real button reappears (fading in) the moment the card lands, not after it is gone.
  useEffect(() => {
    onPresenceChange?.(mounted && !landing);
  }, [mounted, landing, onPresenceChange]);

  const finishUnmount = () => {
    if (!visibleRef.current) setMounted(false);
  };

  /** Card is back at button size: reveal the real button, then dissolve the card over it. */
  const startLanding = () => {
    if (visibleRef.current) return;
    setLanding(true);
    fade.set(withTiming(0, { duration: LAND_MS, easing: ease.out }, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(finishUnmount);
    }));
  };

  const markSettled = () => {
    if (visibleRef.current) setSettled(true);
  };

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      navigatingRef.current = false;
      fade.set(1);
      drag.set(0);
      haptic.light();
      if (reduced) {
        progress.set(
          withTiming(1, { duration: 160, easing: ease.out }, (finished) => {
            'worklet';
            if (finished) scheduleOnRN(markSettled);
          }),
        );
        headerProgress.set(withTiming(1, { duration: 160, easing: ease.out }));
      } else {
        // 1. Card expands first (~400 ms, no bounce).
        progress.set(
          withTiming(1, { duration: timing.sheetOpen, easing: ease.drawer }, (finished) => {
            'worklet';
            if (finished) scheduleOnRN(markSettled);
          }),
        );
        // 2. Title fades in once card is ~90% open.
        headerProgress.set(
          withDelay(HEADER_DELAY_MS, withTiming(1, { duration: timing.contentFade, easing: ease.outStrong })),
        );
      }
    } else {
      const done = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(startLanding);
      };
      if (navigatingRef.current) {
        // A tile opened a page: fade the card away cleanly underneath the push transition.
        fade.set(
          withTiming(0, { duration: 180, easing: ease.outStrong }, (finished) => {
            'worklet';
            if (!finished) return;
            progress.set(0);
            headerProgress.set(0);
            scheduleOnRN(finishUnmount);
          }),
        );
        return;
      }
      if (reduced) {
        headerProgress.set(withTiming(0, { duration: 140, easing: ease.out }));
        progress.set(withTiming(0, { duration: 140, easing: ease.out }, done));
      } else {
        // Reverse of open: content leaves while the card collapses back into the button.
        // Any offset left by a swipe-down melts away on the same curve, so a dragged card
        // glides into the button instead of shrinking off-screen from where the finger let go.
        headerProgress.set(withTiming(0, { duration: CONTENT_EXIT_MS, easing: ease.out }));
        drag.set(withDelay(CLOSE_DELAY_MS, withTiming(0, { duration: CLOSE_MS, easing: CLOSE_EASE })));
        progress.set(withDelay(CLOSE_DELAY_MS, withTiming(0, { duration: CLOSE_MS, easing: CLOSE_EASE }, done)));
      }
    }
    // startLanding/finishUnmount only touch refs, state setters and shared values; listing them would restart the animation every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mounted, reduced, progress, headerProgress, drag, fade]);

  // Android hardware Back closes the open card.
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  // Geometry (JS constants captured by worklets).
  const cardW = isFloatingSheet ? Math.min(winW - gutter * 2, sheetMaxWidth) : Math.min(winW, sheetMaxWidth);
  const cardX = (winW - cardW) / 2;
  const originValid =
    !!origin &&
    origin.x >= 0 &&
    origin.y >= 0 &&
    origin.x + origin.width <= winW + 24 &&
    origin.y + origin.height <= winH + 24;
  const fromX = originValid ? origin.x + (origin.width - btnSize) / 2 : winW / 2 - btnSize / 2;
  const fromY = originValid ? origin.y + (origin.height - btnSize) / 2 : winH - Math.max(insets.bottom, 12) - btnSize;
  const closeCx = cardX + cardW - gutter - closeSize / 2;
  const sheetR = radius.sheet;
  const bottomR = isFloatingSheet ? sheetR : 0;
  const riseOffset = Math.round(8 * motionScale);

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      'worklet';
      // Follows the finger down; resists upward drags instead of hitting a wall.
      const y = e.translationY;
      drag.set(y >= 0 ? y : -Math.sqrt(-y) * 2.2);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 110 * motionScale || e.velocityY > 550) {
        scheduleOnRN(onClose);
      } else {
        drag.set(withSpring(0, spring.ui));
      }
    },
  });

  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.get() }));

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: 1 - (1 - Math.min(1, Math.max(0, progress.get()))) ** 2, // ease-out
  }));

  // 1. Shape: frame + radius + color, from the button circle to the card.
  const shapeStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const h = cardH.get();
    const toY = cardTop.get();
    if (reduced) {
      return {
        left: cardX,
        top: toY + drag.get(),
        width: cardW,
        height: h,
        borderTopLeftRadius: sheetR,
        borderTopRightRadius: sheetR,
        borderBottomLeftRadius: bottomR,
        borderBottomRightRadius: bottomR,
        opacity: p,
        backgroundColor: surface,
      };
    }
    const q = Math.max(0, p); // springs may dip below 0 on close; never invert the frame
    const top = interpolate(q, [0, 1], [btnSize / 2, sheetR], Extrapolation.CLAMP);
    const bottom = interpolate(q, [0, 1], [btnSize / 2, bottomR], Extrapolation.CLAMP);
    return {
      left: interpolate(q, [0, 1], [fromX, cardX]),
      top: interpolate(q, [0, 1], [fromY, toY]) + drag.get(),
      width: interpolate(q, [0, 1], [btnSize, cardW]),
      height: interpolate(q, [0, 1], [btnSize, h]),
      borderTopLeftRadius: top,
      borderTopRightRadius: top,
      borderBottomLeftRadius: bottom,
      borderBottomRightRadius: bottom,
      opacity: 1,
      backgroundColor: interpolateColor(q, [0, colorEnd], [c.accent, surface]),
    };
  });

  // 2. Content container follows drag; header & tiles handle their own sequenced fades.
  const contentDragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: drag.get() }],
  }));

  const headerStyle = useAnimatedStyle(() => {
    const hp = headerProgress.get();
    return {
      opacity: hp,
      transform: [{ translateY: reduced ? 0 : (1 - hp) * riseOffset }],
    };
  });

  // 3. Glyph: the '+' travels to the close button and turns into '×'.
  const glyphStyle = useAnimatedStyle(() => {
    const p = Math.max(0, progress.get());
    const closeCy = cardTop.get() + rowY.get() + rowH.get() / 2;
    const cx = interpolate(p, [0, 1], [fromX + btnSize / 2, closeCx]);
    const cy = interpolate(p, [0, 1], [fromY + btnSize / 2, closeCy]) + drag.get();
    return {
      opacity: reduced ? p : 1,
      transform: [
        { translateX: cx - GLYPH / 2 },
        { translateY: cy - GLYPH / 2 },
        { rotate: `${p * 45}deg` },
        { scale: interpolate(p, [0, 1], [1, 0.7]) },
      ],
    };
  });
  const glyphColor = useAnimatedStyle(() => ({
    color: interpolateColor(Math.max(0, progress.get()), [0, 0.6], [c.onAccent, c.text]),
  }));

  const navigateClose = () => {
    navigatingRef.current = true;
    onClose();
  };

  if (!mounted) return null;

  const cardContent = (
    <Animated.View
      onLayout={(e) => {
        const { height, y } = e.nativeEvent.layout;
        if (height > 0) {
          cardH.set(height);
          cardTop.set(isFloatingSheet ? y : winH - height);
        }
      }}
      style={[
        isFloatingSheet ? styles.contentFloating : styles.content,
        {
          ...(isFloatingSheet ? null : { left: cardX }),
          width: cardW,
          maxHeight: maxCardH,
          paddingHorizontal: gutter,
          paddingBottom: isFloatingSheet ? 20 : safeBottom,
          borderTopLeftRadius: sheetR,
          borderTopRightRadius: sheetR,
          borderBottomLeftRadius: bottomR,
          borderBottomRightRadius: bottomR,
        },
        contentDragStyle,
      ]}
    >
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.header, headerStyle]}>
          <View style={[styles.grabber, { backgroundColor: c.textTertiary }]} />
          <View
            style={styles.headerRow}
            onLayout={(e) => {
              rowY.set(e.nativeEvent.layout.y);
              rowH.set(e.nativeEvent.layout.height);
            }}
          >
            <Text variant="title" style={styles.flex}>
              {t.shift.title}
            </Text>
            {/* The visible × is the flying glyph; this is its hit target and disc. */}
            <Pressable
              onPress={() => {
                haptic.select();
                onClose();
              }}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t.common.close}
              style={({ pressed }) => [
                {
                  width: closeSize,
                  height: closeSize,
                  borderRadius: closeSize / 2,
                  backgroundColor: c.inset,
                  transform: [{ scale: pressed ? 0.92 : 1 }],
                },
              ]}
            />
          </View>
        </Animated.View>
      </GestureDetector>

      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled
        bounces={Platform.OS === 'ios'}
        contentContainerStyle={styles.scrollContent}
      >
        <ShiftSheetContent
          onClose={navigateClose}
          visible={visible}
          openDelayMs={WIDGETS_DELAY_MS}
          exitMs={CONTENT_EXIT_MS}
        />
      </ScrollView>
    </Animated.View>
  );

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, fadeStyle]}
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityViewIsModal
      accessibilityLabel={t.shift.title}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }, scrimStyle]}>
        <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t.common.close} />
      </Animated.View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.shape,
          settled &&
            (isFloatingSheet
              ? isNight
                ? styles.floatingShadowNight
                : styles.floatingShadow
              : isNight
                ? styles.shapeShadowNight
                : styles.shapeShadow),
          shapeStyle,
        ]}
      />

      {isFloatingSheet ? (
        <View
          pointerEvents="box-none"
          style={[StyleSheet.absoluteFill, styles.floatingWrap, { paddingTop: safeTop, paddingBottom: safeBottom }]}
        >
          {cardContent}
        </View>
      ) : (
        cardContent
      )}

      <Animated.View pointerEvents="none" style={[styles.glyph, glyphStyle]}>
        <Animated.Text allowFontScaling={false} style={[styles.plusGlyph, glyphColor]}>
          +
        </Animated.Text>
      </Animated.View>
    </Animated.View>
  );
}

const GLYPH = 40;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  shape: {
    position: 'absolute',
    ...(Platform.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : null),
  },
  shapeShadow: {
    boxShadow: '0 -6px 28px rgba(0,0,0,0.16)',
  },
  shapeShadowNight: {
    boxShadow: '0 -6px 28px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.08), inset 0 0 0 0.5px rgba(255,255,255,0.06)',
  },
  floatingShadow: {
    boxShadow: '0 18px 48px rgba(0,0,0,0.22)',
  },
  floatingShadowNight: {
    boxShadow: '0 18px 48px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.10), inset 0 0 0 0.5px rgba(255,255,255,0.08)',
  },
  floatingWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    position: 'absolute',
    bottom: 0,
    overflow: 'hidden',
  },
  contentFloating: {
    overflow: 'hidden',
  },
  header: { paddingTop: 10, paddingBottom: space.sm, gap: 8 },
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: 'center' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  scroll: { flexShrink: 1, minHeight: 0 },
  scrollContent: { paddingBottom: 8 },
  glyph: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: GLYPH,
    height: GLYPH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusGlyph: {
    fontFamily: FONT_MAIN,
    fontWeight: 'normal',
    fontSize: 34,
    lineHeight: 40,
    textAlign: 'center',
    includeFontPadding: false,
  },
});
