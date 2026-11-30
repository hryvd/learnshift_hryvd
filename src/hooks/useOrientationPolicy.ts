import { useEffect } from 'react';
import { Dimensions, Platform } from 'react-native';
import * as Device from 'expo-device';

import { TABLET_MIN } from './useLayout';

type ScreenOrientationModule = typeof import('expo-screen-orientation');

/**
 * Loads `expo-screen-orientation` defensively so older dev builds that haven't
 * re-linked native modules yet never crash on startup.
 */
function loadScreenOrientation(): ScreenOrientationModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-screen-orientation') as ScreenOrientationModule;
  } catch {
    return null;
  }
}

/**
 * Enforces the device orientation policy at runtime:
 * - Tablets & iPads: unlocked so they start and stay in whatever orientation
 *   the user holds (portrait or landscape) with zero startup flip.
 * - Phones: locked to portrait so phone layouts stay crisp and predictable.
 */
export function useOrientationPolicy() {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const mod = loadScreenOrientation();
    if (!mod) return;

    let cancelled = false;
    const apply = async () => {
      try {
        const screen = Dimensions.get('screen');
        const shortest = Math.min(screen.width, screen.height);
        const type = await Device.getDeviceTypeAsync().catch(() => Device.DeviceType.UNKNOWN);
        if (cancelled) return;
        const isTabletHardware =
          type === Device.DeviceType.TABLET ||
          type === Device.DeviceType.DESKTOP ||
          shortest >= TABLET_MIN;

        if (isTabletHardware) {
          await mod.unlockAsync();
        } else {
          await mod.lockAsync(mod.OrientationLock.PORTRAIT_UP);
        }
      } catch {
        // Ignore on unsupported runtimes or when the host restricts orientation changes.
      }
    };

    void apply();
    return () => {
      cancelled = true;
    };
  }, []);
}
