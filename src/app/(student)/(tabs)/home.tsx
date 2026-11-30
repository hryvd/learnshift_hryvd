import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import {
  ArrowRight,
  BookOpen,
  Clock,
  Flame,
  GearSix,
  MoonStars,
  ShieldCheck,
  UsersThree,
  WarningCircle,
} from '@/components/ui/icons';

import { IslaScene } from '@/components/isla/IslaScene';
import { SagwanIcon } from '@/components/isla/SagwanIcon';
import { Paty } from '@/components/mascot/Paty';
import { Screen } from '@/components/student/Screen';
import {
  AnimatedNumber,
  Card,
  Chip,
  PillButton,
  PressableScale,
  ProgressBar,
  Stagger,
  Text,
  TickGauge,
} from '@/components/ui';
import { SUBJECTS } from '@/data/localQuestions';
import { haptic } from '@/design/haptics';
import { timing } from '@/design/motion';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';
import { fontFor } from '@/design/typography';
import { useLayout } from '@/hooks/useLayout';
import { useLive } from '@/hooks/useLive';
import { useScreenReady } from '@/hooks/useScreenReady';
import { splitDuration } from '@/hooks/useWeek';
import { formatDuration, useT } from '@/i18n/useT';
import { IS_PITCH } from '@/lib/config';
import { throwSagwan, useSocial } from '@/services/backend/social';
import { pullStudent } from '@/services/backend/sync';
import { platform, reportNow } from '@/services/monitor';
import { useDevice } from '@/services/monitor/bridge';
import { todayKey, useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/store/useAuth';
import { useSession } from '@/store/useSession';

/** Pull-to-refresh: fresh on-device minutes, a usage report, then the latest server state. */
async function refreshHome() {
  await useDevice.getState().refresh();
  const id = useAuth.getState().profile?.id;
  if (IS_PITCH || !id) return;
  await reportNow().catch(() => {});
  await pullStudent(id);
}

export default function Home() {
  const { c } = useTheme();
  const t = useT();
  const { width, isTablet, columns, contentMaxWidth, gutter, cardGap } = useLayout();
  const twoCol = columns === 2;
  const name = useAppStore((s) => s.studentName);
  const grade = useAppStore((s) => s.learningGrade);
  const subject = useAppStore((s) => s.learningSubject);
  const paused = useAppStore((s) => s.paused);
  const lang = useAppStore((s) => s.lang);
  const usage = useAppStore((s) => s.usage);
  const learnMinutes = useAppStore((s) => s.learnMinutes);
  const breaksToday = useAppStore((s) => s.breaksToday);
  const built = useAppStore((s) => s.built);
  const coins = useAppStore((s) => s.coins);
  const archipelagos = useSocial((s) => s.archipelagos);
  const selectedArchipelagoId = useSocial((s) => s.selectedArchipelagoId);
  const socialEnabled = useSocial((s) => s.socialEnabled);
  const incomingCount = useSocial((s) => s.incomingRequests.length);
  const [sagwanBanner, setSagwanBanner] = useState<string | null>(null);
  const fil = lang === 'fil';
  const dev = useDevice((s) => s.status);
  const live = useLive();
  const splashActive = useSession((s) => s.splashActive);
  const homeReady = useScreenReady(timing.tabTransition, splashActive);
  const protectedApps = platform === 'android' && dev.access && dev.overlay && dev.running && !paused;

  const containerW = Math.min(width, contentMaxWidth) - gutter * 2;
  const colW = twoCol ? Math.floor((containerW - cardGap) / 2) : containerW;
  const gaugeW = Math.min(isTablet ? 310 : 300, Math.max(200, colW - space.card * 2));
  const islaW = Math.min(isTablet ? 360 : 340, Math.max(220, colW - space.card * 2));

  const summary = useMemo(() => {
    const today = todayKey();
    const todayRow = usage.find((u) => u.day === today);
    const videoMin = todayRow?.video ?? 0;
    const socialMin = todayRow?.social ?? 0;
    const gamesMin = todayRow?.games ?? 0;
    const trackedLeisure = videoMin + socialMin + gamesMin;
    const hasTrackedUsage = todayRow != null && (todayRow.total > 0 || trackedLeisure > 0);
    // Learning tracks actual LearnShift study & ScrollShift answering time, never uncategorized phone apps.
    const learningMinutes = Math.max(
      todayRow?.learning ?? 0,
      learnMinutes[today] ?? 0,
      breaksToday > 0 ? Math.max(1, breaksToday) : 0,
    );
    const otherAppsMin = Math.max(0, live.usedMinutes - trackedLeisure - learningMinutes);
    const entertainmentMinutes = hasTrackedUsage
      ? trackedLeisure + otherAppsMin
      : Math.max(0, live.usedMinutes - learningMinutes);
    const [num, unit] = splitDuration(entertainmentMinutes);
    const cap = formatDuration(live.capMinutes);
    const leisureProgress = live.capMinutes > 0 ? Math.min(1, entertainmentMinutes / live.capMinutes) : 0;
    const totalActive = entertainmentMinutes + learningMinutes;
    const leisureShare = totalActive > 0 ? Math.round((entertainmentMinutes / totalActive) * 100) : 0;
    const learningShare = totalActive > 0 ? Math.max(0, 100 - leisureShare) : 0;
    const tooMuchLeisure =
      leisureProgress >= 0.7 || (entertainmentMinutes >= 30 && entertainmentMinutes > learningMinutes * 2);
    return {
      videoMin,
      socialMin,
      gamesMin,
      otherAppsMin,
      learningMinutes,
      entertainmentMinutes,
      num,
      unit,
      cap,
      leisureProgress,
      totalActive,
      leisureShare,
      learningShare,
      tooMuchLeisure,
    };
  }, [usage, learnMinutes, breaksToday, live.usedMinutes, live.capMinutes]);

  const entText = formatDuration(summary.entertainmentMinutes);
  const entBreakdown =
    summary.otherAppsMin > 0
      ? `Video ${summary.videoMin}m · Social ${summary.socialMin}m · Games ${summary.gamesMin}m · ${fil ? 'Iba' : 'Other'} ${summary.otherAppsMin}m`
      : `Video ${summary.videoMin}m · Social ${summary.socialMin}m · Games ${summary.gamesMin}m`;

  const leisureCard = (
    <Card style={[styles.leisureCard, twoCol && styles.cardFill]}>
      <View style={styles.center}>
        <TickGauge
          progress={summary.leisureProgress}
          width={gaugeW}
          active={homeReady}
          color={summary.tooMuchLeisure ? c.accent : live.risk.level === 'winddown' ? c.indigo : c.accent}
          accessibilityLabel={`${entText} entertainment screen time today`}
        >
          <View style={styles.heroNum}>
            <AnimatedNumber value={summary.num} variant="display" fromZero active={homeReady} />
            <Text variant="displayUnit" style={styles.unit}>
              {summary.unit}
            </Text>
          </View>
          <Text variant="subhead">
            {fil ? 'Oras sa libangan · ngayon' : 'Entertainment screen time · today'}
          </Text>
          <Text variant="caption" color="textSecondary">
            {fil ? 'Social, video at ibang app' : 'Social, video & other apps'}
          </Text>
        </TickGauge>
        {summary.tooMuchLeisure ? (
          <Chip
            label={fil ? 'Sobra sa libangan' : 'Too much leisure'}
            icon={<WarningCircle size={12} weight="fill" color={c.accent} />}
            tint={{ bg: c.accentTint, fg: c.accent }}
            style={styles.warnChip}
          />
        ) : null}
      </View>

      {summary.totalActive > 0 ? (
        <ProgressBar
          height={10}
          segments={[
            {
              value: Math.max(0.02, summary.entertainmentMinutes),
              color: summary.tooMuchLeisure ? c.accent : c.warning,
            },
            { value: Math.max(0.02, summary.learningMinutes), color: c.success },
          ]}
          accessibilityLabel={`${summary.leisureShare}% entertainment vs ${summary.learningShare}% learning`}
        />
      ) : null}

      <View style={styles.row}>
        <View style={[styles.compareBox, { backgroundColor: c.inset }]}>
          <Text variant="caption" color={summary.tooMuchLeisure ? 'accent' : 'textSecondary'} style={fontFor(700)}>
            {fil ? `Libangan (${summary.leisureShare}%)` : `Entertainment (${summary.leisureShare}%)`}
          </Text>
          <Text variant="title">{entText}</Text>
          <Text variant="caption" color="textSecondary" numberOfLines={2}>
            {entBreakdown}
          </Text>
        </View>
        <View style={[styles.compareBox, { backgroundColor: c.inset }]}>
          <Text variant="caption" color="success" style={fontFor(700)}>
            {fil ? `Pag-aaral (${summary.learningShare}%)` : `Learning (${summary.learningShare}%)`}
          </Text>
          <Text variant="title">{formatDuration(summary.learningMinutes)}</Text>
          <Text variant="caption" color="textSecondary" numberOfLines={2}>
            {breaksToday > 0
              ? `${fil ? 'LearnShift at ScrollShift' : 'LearnShift & ScrollShift'} · ${breaksToday} ${breaksToday === 1 ? 'ScrollShift' : 'ScrollShifts'}`
              : fil
                ? 'Oras sa LearnShift'
                : 'LearnShift study time'}
          </Text>
        </View>
      </View>
    </Card>
  );

  const heroCard = (
    <Card style={[styles.hero, twoCol && styles.heroTablet]}>
      <View style={styles.heroTop}>
        <View style={styles.heroHead}>
          <View style={styles.flex}>
            <Text variant="overline" color="accent">
              {fil ? 'MALIIT NA HAKBANG, BAGONG KAALAMAN' : 'A LITTLE BREAK. A NEW IDEA.'}
            </Text>
            <Text variant="largeTitle" style={styles.headline}>
              {'Scrolling\nbetter minutes.'}
            </Text>
          </View>
          <Paty size={isTablet ? 98 : 88} expression="happy" prop="pencil" />
        </View>
        <Text variant="body" color="textSecondary">
          {fil
            ? 'Pumili ng sagot. Alamin kung bakit. Mag-swipe kapag handa ka na.'
            : 'Pick an answer. Find out why. Swipe when you’re ready.'}
        </Text>
      </View>
      <View style={styles.heroBottom}>
        <View style={[styles.tag, { backgroundColor: c.inset }]}>
          <BookOpen size={18} color={c.accent} />
          <Text variant="subhead">
            Grade {grade} ·{' '}
            {SUBJECTS.find((s) => s.id === subject)?.label ?? (fil ? 'Lahat ng paksa' : 'All subjects')} · Offline
          </Text>
        </View>
        <PillButton
          label={fil ? 'Tara, matuto!' : 'Let’s learn'}
          block
          size="lg"
          icon={<ArrowRight size={20} color={c.onAccent} />}
          onPress={() => router.push('/feed')}
        />
      </View>
    </Card>
  );

  const islaCard = (
    <Card style={[styles.gap, styles.islaCard, twoCol && styles.cardFill]} padded={false}>
      <PressableScale
        onPress={() => router.push('/isla')}
        accessibilityLabel={t.home.islaTitle}
        style={styles.islaArt}
      >
        <IslaScene built={built} width={islaW} interactive={false} />
      </PressableScale>
      <View style={styles.islaBody}>
        {(() => {
          const activeArch = archipelagos.find((a) => a.id === selectedArchipelagoId) ?? archipelagos[0] ?? null;
          const driftingMate = activeArch?.members.find((m) => !m.isMe && m.driftLevel >= 0.25) ?? null;
          const mateFirst = driftingMate?.displayName.split(' ')[0] ?? '';
          return (
            <>
              <View style={styles.islaHead}>
                <PressableScale
                  onPress={() => router.push('/isla')}
                  accessibilityLabel={t.home.openIsla}
                  style={styles.flex}
                >
                  <Text variant="headline">{t.home.islaTitle}</Text>
                  <Text variant="subhead" numberOfLines={1}>
                    {t.home.islaSub(coins.toLocaleString('en-US'))}
                  </Text>
                </PressableScale>
                {socialEnabled ? (
                  <PillButton
                    label={incomingCount > 0 ? t.home.friendsBtnRequests(incomingCount) : t.home.friendsBtn}
                    size="sm"
                    kind={incomingCount > 0 ? 'secondary' : 'neutral'}
                    icon={<UsersThree size={14} weight="bold" color={incomingCount > 0 ? c.accent : c.text} />}
                    onPress={() => router.push('/friends')}
                  />
                ) : null}
              </View>

              {socialEnabled && activeArch ? (
                <View style={styles.islaStatusRow}>
                  <Chip
                    label={t.home.kapuluanStreak(activeArch.streakDays)}
                    kind="tinted"
                    icon={<Flame size={13} weight="fill" color={c.accent} />}
                  />
                  <Text
                    variant="caption"
                    color={driftingMate ? 'warning' : 'textSecondary'}
                    numberOfLines={1}
                    style={styles.flex}
                  >
                    {sagwanBanner ??
                      (driftingMate
                        ? t.home.kapuluanDrift(mateFirst)
                        : t.home.kapuluanAllGood(activeArch.members.length))}
                  </Text>
                </View>
              ) : null}

              {socialEnabled && activeArch && driftingMate ? (
                <View style={styles.islaActions}>
                  <PillButton
                    label={t.home.throwSagwan}
                    size="sm"
                    kind="secondary"
                    icon={<SagwanIcon size={14} color={c.accent} />}
                    onPress={() => {
                      haptic.success();
                      void throwSagwan(activeArch.id, driftingMate.studentId).then(() => {
                        setSagwanBanner(t.home.sagwanSent(mateFirst));
                      });
                    }}
                  />
                </View>
              ) : null}
            </>
          );
        })()}
      </View>
    </Card>
  );

  const quickRow = (
    <View style={[styles.row, { gap: cardGap }]}>
      <Card style={styles.flex} onPress={() => router.push('/focus')} accessibilityLabel="Start a focus break">
        <Clock size={25} color={c.accent} />
        <Text variant="title" style={styles.mt}>
          {fil ? 'Oras para tumutok' : 'Time to focus'}
        </Text>
        <Text variant="subhead">{fil ? 'Magpahinga sa pag-scroll.' : 'Take a break from scrolling.'}</Text>
      </Card>
      <Card style={styles.flex} onPress={() => router.push('/insights')} accessibilityLabel="Total screen time">
        <MoonStars size={25} color={c.indigo} />
        <Text variant="title" style={styles.mt}>
          {formatDuration(live.usedMinutes)}
        </Text>
        <Text variant="subhead">{fil ? 'Kabuuang oras sa screen' : 'Total screen time today'}</Text>
      </Card>
    </View>
  );

  const controlCard = (
    <Card style={[styles.gap, twoCol && styles.cardFill]}>
      <View style={styles.row}>
        <ShieldCheck size={24} color={protectedApps ? c.success : c.accent} />
        <Text variant="headline" style={styles.flex}>
          {protectedApps
            ? fil
              ? 'Handa ang learning breaks'
              : 'Learning breaks are ready'
            : fil
              ? 'Ikaw ang may kontrol'
              : 'You’re in control'}
        </Text>
      </View>
      <Text variant="body" color="textSecondary">
        {fil
          ? 'Pagkatapos ng timer, lalabas ang learning card sa susunod mong pag-swipe pataas.'
          : 'When your timer ends, the learning card slides up on your next upward swipe.'}
      </Text>
      <PillButton
        label={fil ? 'Mga setting ng pahinga' : 'Break settings'}
        kind="secondary"
        onPress={() => router.push('/profile')}
      />
    </Card>
  );

  return (
    <Screen tabs wide onRefresh={refreshHome}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text variant="overline">LEARN SHIFT</Text>
          <Text variant="largeTitle">
            {fil ? 'Kumusta' : 'Hey'}
            {name ? `, ${name.split(' ')[0]}` : ''}!
          </Text>
        </View>
        <PressableScale
          accessibilityLabel="Open settings"
          onPress={() => router.push('/profile')}
          style={[styles.icon, { backgroundColor: c.card }]}
        >
          <GearSix size={24} color={c.text} />
        </PressableScale>
      </View>

      {twoCol ? (
        <>
          <View style={[styles.twoCol, { gap: cardGap }]}>
            <Stagger index={0} style={styles.col}>
              {leisureCard}
            </Stagger>
            <Stagger index={1} style={styles.col}>
              {heroCard}
            </Stagger>
          </View>
          <View style={[styles.twoCol, { gap: cardGap }]}>
            <Stagger index={2} style={styles.col}>
              {islaCard}
            </Stagger>
            <View style={[styles.colStack, { gap: cardGap }]}>
              <Stagger index={3}>{quickRow}</Stagger>
              <Stagger index={4} style={styles.flex}>
                {controlCard}
              </Stagger>
            </View>
          </View>
        </>
      ) : (
        <>
          <Stagger index={0}>{leisureCard}</Stagger>
          <Stagger index={1}>{heroCard}</Stagger>
          <Stagger index={2}>{islaCard}</Stagger>
          <Stagger index={3}>{quickRow}</Stagger>
          <Stagger index={4}>{controlCard}</Stagger>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  col: { flex: 1 },
  colStack: { flex: 1 },
  twoCol: { flexDirection: 'row', alignItems: 'stretch' },
  cardFill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  leisureCard: { gap: 14 },
  warnChip: { marginTop: 8 },
  center: { alignItems: 'center' },
  islaHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  islaStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  islaCard: { overflow: 'hidden' },
  islaArt: { alignItems: 'center', paddingTop: 8 },
  islaBody: { gap: 10, padding: space.card, paddingTop: 4 },
  islaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2 },
  heroNum: { flexDirection: 'row', alignItems: 'flex-end' },
  unit: { marginBottom: 8, marginLeft: 2 },
  compareBox: { flex: 1, borderRadius: radius.inset, padding: 12, gap: 4 },
  hero: { gap: 20, paddingVertical: 24 },
  heroTablet: { flex: 1, justifyContent: 'space-between' },
  heroTop: { gap: 16 },
  heroBottom: { gap: 14 },
  heroHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headline: { marginTop: 12, fontSize: 30, lineHeight: 36 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14 },
  row: { flexDirection: 'row', gap: space.gap },
  mt: { marginTop: 12, marginBottom: 6 },
  gap: { gap: 14 },
});
