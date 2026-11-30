import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { timing, useReducedMotion } from '@/design/motion';

/**
 * Returns true once the current tab screen is focused, not paused (e.g. by the
 * launch splash), and its tab transition fade has finished. Resets to false on
 * blur so charts, gauges, and counters stay idle during the fade and animate
 * cleanly once the screen is visible.
 */
export function useScreenReady(delayMs = timing.tabTransition, paused = false): boolean {
  const reduced = useReducedMotion();
  const [focused, setFocused] = useState(false);
  const [delayedReady, setDelayedReady] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
      };
    }, []),
  );

  const canShow = focused && !paused;
  const [prevCanShow, setPrevCanShow] = useState(canShow);
  if (canShow !== prevCanShow) {
    setPrevCanShow(canShow);
    if (delayedReady) setDelayedReady(false);
  }

  useEffect(() => {
    if (!canShow || reduced || delayMs <= 0) return;
    const id = setTimeout(() => setDelayedReady(true), delayMs);
    return () => clearTimeout(id);
  }, [canShow, reduced, delayMs]);

  return canShow && (reduced || delayMs <= 0 || delayedReady);
}
