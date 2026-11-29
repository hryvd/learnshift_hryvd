import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';

import { FeatureTile } from '@/components/ui';
import { space } from '@/design/tokens';
import { useLive } from '@/hooks/useLive';
import { useT } from '@/i18n/useT';

import {
  BreakArt,
  DeckArt,
  FocusArt,
  IslaArt,
  MirrorArt,
  MoonArt,
  OverlayArt,
  QuizFeedArt,
  TutorArt,
} from './ShiftArt';

/** Tile grid rendered inside `ShiftMorph`. */
export function ShiftSheetContent({ onClose }: { onClose: () => void }) {
  const t = useT();
  const live = useLive();

  const go = (href: Parameters<typeof router.push>[0]) => {
    onClose();
    router.push(href);
  };

  return (
    <View style={styles.grid}>
      {live.risk.lateNight ? (
        <FeatureTile
          title={t.shift.windTitle}
          status={t.shift.windSub}
          statusAccent
          style={styles.wide}
          onPress={() => go('/winddown')}
          art={<MoonArt />}
        />
      ) : (
        <>
          <FeatureTile
            title={t.shift.overlayQuizTitle}
            status={t.shift.overlayQuizSub}
            statusAccent
            style={styles.tile}
            onPress={() => go({ pathname: '/simulate', params: { app: 'tiktok', start: 'quiz' } })}
            art={<QuizFeedArt />}
          />
          <FeatureTile
            title={t.shift.breakTitle}
            status={t.shift.breakSub}
            statusAccent
            style={styles.tile}
            onPress={() => go({ pathname: '/break/[id]', params: { id: live.root } })}
            art={<BreakArt />}
          />
        </>
      )}
      <FeatureTile
        title={t.shift.scrollSimTitle}
        status={t.shift.scrollSimSub}
        statusAccent
        style={styles.tile}
        onPress={() => go({ pathname: '/simulate', params: { app: 'tiktok' } })}
        art={<OverlayArt />}
      />
      <FeatureTile
        title={t.shift.feedTitle}
        status={t.shift.feedSub}
        style={styles.tile}
        onPress={() => go('/feed')}
        art={<DeckArt />}
      />
      <FeatureTile
        title={t.shift.tutorTitle}
        status={t.shift.tutorSub}
        style={styles.tile}
        onPress={() => go('/tutor')}
        art={<TutorArt />}
      />
      <FeatureTile
        title={t.shift.focusTitle}
        status={t.shift.focusSub}
        style={styles.tile}
        onPress={() => go('/focus')}
        art={<FocusArt />}
      />
      <FeatureTile
        title="Attention Mirror"
        status="Neutral Feed & Low-Stim Shift"
        statusAccent
        style={styles.wide}
        onPress={() => go('/mirror' as unknown as Href)}
        art={<MirrorArt />}
      />
      <FeatureTile
        title={t.isla.title}
        status={t.isla.how}
        style={styles.wide}
        onPress={() => go('/isla')}
        art={<IslaArt />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.gap },
  tile: { flexBasis: '47%', flexGrow: 1 },
  wide: { flexBasis: '100%' },
});
