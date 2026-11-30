import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, type AppStateStatus } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { Paty } from '@/components/mascot/Paty';
import { Text } from '@/components/ui';
import { ease, useReducedMotion } from '@/design/motion';
import { useLayout } from '@/hooks/useLayout';
import { useSession } from '@/store/useSession';

const SPLASH_BG = '#FDF1E2';
const BRAND_INK = '#C2410C'; // accent: 4.65:1 on the splash cream
const SUB_INK = '#575C63'; // 6.05:1
/** Matches `expo-splash-screen` imageWidth (150) in app.json for a seamless handover. */
const PATY_SIZE = 150;

/**
 * Timing comes from Paty's wave: frames swap every 300 ms, so one full wave
 * is 600 ms. Two full waves (1200 ms) + 400 ms lift-away = ~1.6 s total.
 */
const HOLD_MS = 1200;
const HOLD_REDUCED_MS = 350;
/** Never keep the greeting up longer than this, even if startup stalls. */
const CEILING_MS = 4500;
/** Native splash is hidden on first layout; this is the backstop. */
const NATIVE_HIDE_MS = 300;

function hideNative() {
  SplashScreen.hideAsync().catch(() => {});
}

/**
 * Seamless mascot launch intro bridging the native #FDF1E2 splash screen
 * directly into the live app. Renders from the very first frame (before fonts
 * or persisted data finish loading), replays whenever the app is reopened from
 * its icon (background -> active), and can be skipped with a tap.
 */
export function SplashTransition({
  ready,
  fontsReady = true,
}: {
  ready: boolean;
  fontsReady?: boolean;
}) {
  const reduced = useReducedMotion();
  const { width, height, isLargeTablet, isLandscape, motionScale } = useLayout();
  const patySize =
    height < 520 ? Math.max(108, Math.round(height * 0.28)) : isLargeTablet ? 168 : PATY_SIZE;
  const brandTop = Math.round(height / 2 + patySize / 2 + (isLandscape ? 14 : 20));
  const exitLift = Math.round(-36 * motionScale);
  const [runId, setRunId] = useState(0);
  const [done, setDone] = useState(false);
  const [exitingUI, setExitingUI] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const hidNative = useRef(false);
  const exiting = useRef(false);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef<AppStateStatus>((AppState.currentState as AppStateStatus | null) ?? 'active');

  const mascotScale = useSharedValue(1);
  const mascotY = useSharedValue(0);
  const bgOpacity = useSharedValue(1);
  const wordOpacity = useSharedValue(reduced ? 1 : 0);

  // Sync splash visibility to session store so Home holds its counter roll until Paty exits.
  useEffect(() => {
    useSession.getState().setSplashActive(!done && !exitingUI);
    return () => {
      useSession.getState().setSplashActive(false);
    };
  }, [done, exitingUI]);

  // Replay the waving Paty intro every time the app is reopened from its icon (background -> active).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const prev = appStateRef.current;
      appStateRef.current = next;
      if (prev === 'background' && next === 'active') {
        if (exitTimer.current) {
          clearTimeout(exitTimer.current);
          exitTimer.current = null;
        }
        cancelAnimation(mascotScale);
        cancelAnimation(mascotY);
        cancelAnimation(bgOpacity);
        cancelAnimation(wordOpacity);
        mascotScale.set(1);
        mascotY.set(0);
        bgOpacity.set(1);
        wordOpacity.set(reduced ? 1 : 0);
        exiting.current = false;
        setExitingUI(false);
        setMinElapsed(false);
        setTimedOut(false);
        setDone(false);
        setRunId((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, [reduced, mascotScale, mascotY, bgOpacity, wordOpacity]);

  // Hold timers + native splash hide backstop per run.
  useEffect(() => {
    if (done) return;
    const minId = setTimeout(() => setMinElapsed(true), reduced ? HOLD_REDUCED_MS : HOLD_MS);
    const ceilingId = setTimeout(() => setTimedOut(true), CEILING_MS);
    const nativeId = setTimeout(hideNative, NATIVE_HIDE_MS);
    return () => {
      clearTimeout(minId);
      clearTimeout(ceilingId);
      clearTimeout(nativeId);
    };
  }, [runId, done, reduced]);

  // Fade the LearnShift wordmark in once fonts are ready (Paty renders on frame 0 without fonts).
  useEffect(() => {
    if (done || !fontsReady) return;
    if (reduced) {
      wordOpacity.set(1);
      return;
    }
    wordOpacity.set(withDelay(90, withTiming(1, { duration: 240, easing: ease.outStrong })));
  }, [runId, done, fontsReady, reduced, wordOpacity]);

  useEffect(
    () => () => {
      if (exitTimer.current) clearTimeout(exitTimer.current);
    },
    [],
  );

  const startExit = useCallback(
    (fast = false) => {
      if (exiting.current) return;
      exiting.current = true;
      setExitingUI(true);
      if (reduced || fast) {
        bgOpacity.set(withTiming(0, { duration: 150, easing: ease.out }));
        exitTimer.current = setTimeout(() => setDone(true), 160);
        return;
      }
      mascotY.set(withTiming(exitLift, { duration: 360, easing: ease.inOut }));
      mascotScale.set(withTiming(0.9, { duration: 360, easing: ease.inOut }));
      wordOpacity.set(withTiming(0, { duration: 180, easing: ease.out }));
      bgOpacity.set(withDelay(80, withTiming(0, { duration: 320, easing: ease.outStrong })));
      exitTimer.current = setTimeout(() => setDone(true), 420);
    },
    [reduced, exitLift, bgOpacity, mascotScale, mascotY, wordOpacity],
  );

  useEffect(() => {
    if (done || exiting.current) return;
    if (!timedOut && (!ready || !minElapsed)) return;
    startExit(false);
  }, [ready, minElapsed, timedOut, done, startExit]);

  const handleSkip = () => {
    if (!ready) return;
    startExit(true);
  };

  const rootStyle = useAnimatedStyle(() => ({ opacity: bgOpacity.get() }));
  const patyStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: mascotY.get() }, { scale: mascotScale.get() }],
  }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: wordOpacity.get() }));

  if (done) return null;

  return (
    <Animated.View
      pointerEvents={exitingUI ? 'none' : 'auto'}
      onLayout={() => {
        if (hidNative.current) return;
        hidNative.current = true;
        hideNative();
      }}
      style={[styles.overlay, rootStyle]}
    >
      <Pressable
        style={[styles.center, { width, height }]}
        onPress={handleSkip}
        accessibilityRole="button"
        accessibilityLabel="Skip intro"
      >
        <Animated.View style={patyStyle}>
          <Paty expression="waving" size={patySize} alive interactive={false} />
        </Animated.View>
        {fontsReady ? (
          <Animated.View style={[styles.brand, { top: brandTop }, labelStyle]} pointerEvents="none">
            <Text variant="largeTitle" color={BRAND_INK} align="center">
              LearnShift
            </Text>
            <Text variant="subhead" color={SUB_INK} align="center">
              Scrolling better minutes
            </Text>
          </Animated.View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: SPLASH_BG,
    zIndex: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
    position: 'absolute',
    left: 24,
    right: 24,
    gap: 4,
    alignItems: 'center',
  },
});
