import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { router } from 'expo-router';

import { FeatureTile } from '@/components/ui';
import { ease, timing, useReducedMotion } from '@/design/motion';
import { space } from '@/design/tokens';
import { useLayout } from '@/hooks/useLayout';
import { useLive } from '@/hooks/useLive';
import { useT } from '@/i18n/useT';

import { BreakArt, DeckArt, FocusArt, IslaArt, MoonArt, TutorArt } from './ShiftArt';

/** One staggered widget tile: fades in after the card finishes opening, exits first on close. */
function ShiftTileMotion({
  index,
  visible,
  openDelayMs,
  exitMs,
  rise,
  style,
  children,
}: {
  index: number;
  visible: boolean;
  openDelayMs: number;
  exitMs: number;
  rise: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      if (reduced) {
        p.set(withTiming(1, { duration: 150, easing: ease.out }));
      } else {
        p.set(
          withDelay(
            openDelayMs + index * timing.widgetStagger,
            withTiming(1, { duration: timing.contentFade, easing: ease.outStrong }),
          ),
        );
      }
    } else {
      p.set(withTiming(0, { duration: reduced ? 120 : exitMs, easing: ease.out }));
    }
  }, [visible, index, openDelayMs, exitMs, reduced, p]);

  const anim = useAnimatedStyle(() => ({
    opacity: p.get(),
    transform: [{ translateY: reduced ? 0 : (1 - p.get()) * rise }],
  }));

  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/** Tile grid rendered inside `ShiftMorph`. */
export function ShiftSheetContent({
  onClose,
  visible = true,
  openDelayMs = 350,
  exitMs = 110,
}: {
  onClose: () => void;
  visible?: boolean;
  openDelayMs?: number;
  exitMs?: number;
}) {
  const t = useT();
  const live = useLive();
  const { cardGap, motionScale } = useLayout();
  const rise = Math.round(8 * motionScale);

  const go = (href: Parameters<typeof router.push>[0]) => {
    onClose();
    router.push(href);
  };

  let idx = 0;

  return (
    <View style={[styles.grid, { gap: cardGap }]}>
      {live.risk.lateNight ? (
        <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.wide}>
          <FeatureTile
            title={t.shift.windTitle}
            status={t.shift.windSub}
            statusAccent
            onPress={() => go('/winddown')}
            art={<MoonArt />}
          />
        </ShiftTileMotion>
      ) : (
        <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.wide}>
          <FeatureTile
            title={t.shift.breakTitle}
            status={t.shift.breakSub}
            statusAccent
            onPress={() => go({ pathname: '/break/[id]', params: { id: live.root } })}
            art={<BreakArt />}
          />
        </ShiftTileMotion>
      )}
      <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.tile}>
        <FeatureTile
          title={t.shift.feedTitle}
          status={t.shift.feedSub}
          onPress={() => go('/feed')}
          art={<DeckArt />}
        />
      </ShiftTileMotion>
      <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.tile}>
        <FeatureTile
          title={t.shift.tutorTitle}
          status={t.shift.tutorSub}
          onPress={() => go('/tutor')}
          art={<TutorArt />}
        />
      </ShiftTileMotion>
      <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.tile}>
        <FeatureTile
          title={t.shift.focusTitle}
          status={t.shift.focusSub}
          onPress={() => go('/focus')}
          art={<FocusArt />}
        />
      </ShiftTileMotion>
      <ShiftTileMotion index={idx++} visible={visible} openDelayMs={openDelayMs} exitMs={exitMs} rise={rise} style={styles.tile}>
        <FeatureTile
          title={t.isla.title}
          status={t.isla.how}
          onPress={() => go('/isla')}
          art={<IslaArt />}
        />
      </ShiftTileMotion>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.gap },
  tile: { flexBasis: '47%', flexGrow: 1 },
  wide: { flexBasis: '100%' },
});
