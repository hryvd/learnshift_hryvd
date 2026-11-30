import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Lightning, Moon, Sparkle, Timer } from '@/components/ui/icons';

import { Screen } from '@/components/student/Screen';
import { BarChart, Card, Chip, Heatmap, LargeTitleHeader, Ring, Stagger, StatTile, Text } from '@/components/ui';
import { heatmapMonths, seedHeatmap } from '@/data/seed';
import { SHORT } from '@/data/skills';
import { IS_PITCH } from '@/lib/config';
import { gapEngine } from '@/services/ai/gapEngine';
import { flushStudent, pullStudent } from '@/services/backend/sync';
import { reportNow } from '@/services/monitor';
import { useDevice } from '@/services/monitor/bridge';
import { timing } from '@/design/motion';
import { useTheme } from '@/design/theme';
import { space } from '@/design/tokens';
import { useLayout } from '@/hooks/useLayout';
import { useScreenReady } from '@/hooks/useScreenReady';
import { useWeek, weeklyGrade, heatmapDate, learnHeatmap, masteryGain } from '@/hooks/useWeek';
import { formatDuration, useT, useL } from '@/i18n/useT';
import { todayKey, useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/store/useAuth';

const WEEKS = 22;

async function refreshInsights() {
  await useDevice.getState().refresh();
  const id = useAuth.getState().profile?.id;
  if (IS_PITCH || !id) return;
  await reportNow().catch(() => {});
  await flushStudent(id).catch(() => {});
  await pullStudent(id);
}

export default function Insights() {
  const { c } = useTheme();
  const t = useT();
  const L = useL();
  const { isTablet, isLargeTablet, isLandscape, columns, cardGap } = useLayout();
  const twoCol = columns === 2;
  const insightsReady = useScreenReady(timing.tabTransition);
  const week = useWeek();
  const breaksToday = useAppStore((s) => (s.breaksDay === todayKey() ? s.breaksToday : 0));
  const mastery = useAppStore((s) => s.mastery);
  const feed = useAppStore((s) => s.feed);
  const learnDays = useAppStore((s) => s.learnDays);
  const learnMinutes = useAppStore((s) => s.learnMinutes);
  const usage = useAppStore((s) => s.usage);
  const nudges = useAppStore((s) => s.nudges);
  const history = useAppStore((s) => s.history);

  const scrollShiftDays = useMemo(() => {
    const map: Record<string, number> = {};
    for (const u of usage) {
      if (u.breaks > 0) map[u.day] = u.breaks;
    }
    const today = todayKey();
    if (breaksToday > (map[today] ?? 0)) map[today] = breaksToday;
    const nudgeCounts: Record<string, number> = {};
    for (const n of nudges) {
      if (n.response === 'quiet') continue;
      const d = new Date(n.at);
      if (Number.isNaN(d.getTime())) continue;
      const day = todayKey(d);
      nudgeCounts[day] = (nudgeCounts[day] ?? 0) + 1;
    }
    for (const [day, count] of Object.entries(nudgeCounts)) {
      map[day] = Math.max(map[day] ?? 0, count);
    }
    return map;
  }, [usage, breaksToday, nudges]);

  const heat = useMemo(
    () => (IS_PITCH ? seedHeatmap(WEEKS) : learnHeatmap(learnDays, WEEKS, new Date(), scrollShiftDays)),
    [learnDays, scrollShiftDays],
  );
  const months = useMemo(() => heatmapMonths(WEEKS, t.months), [t.months]);

  // Learning days this month = non-zero cells in the current month.
  const learningDays = useMemo(() => {
    const today = new Date();
    const lastIndex = WEEKS * 7 - 1 - (6 - today.getDay());
    return heat.slice(lastIndex - today.getDate() + 1, lastIndex + 1).filter((v) => v > 0).length;
  }, [heat]);

  // What a tapped heatmap day shows: date, minutes studied, questions answered, and ScrollShifts.
  const describeDay = (index: number) => {
    const date = heatmapDate(index, WEEKS);
    if (!date) return null;
    const key = todayKey(date);
    const level = heat[index] ?? 0;
    // The demo has no per-day history, so it shows figures that match each cell's shade.
    const minutes = IS_PITCH
      ? level === 0
        ? 0
        : [0, 4, 10, 18, 28][level] + (index % 4)
      : Math.max(usage.find((u) => u.day === key)?.learning ?? 0, learnMinutes[key] ?? 0);
    const questions = IS_PITCH ? [0, 2, 5, 8, 12][level] : (learnDays[key] ?? 0);
    const scrollShifts = IS_PITCH ? (level > 0 ? Math.max(1, Math.floor(level / 2)) : 0) : (scrollShiftDays[key] ?? 0);
    return {
      title: t.insights.dayDate(t.days.long[date.getDay()], t.months[date.getMonth()], date.getDate()),
      body:
        minutes === 0 && questions === 0 && scrollShifts === 0
          ? t.insights.dayNoStudy
          : minutes === 0 && questions === 0
            ? t.insights.dayScrollOnly(scrollShifts)
            : t.insights.dayStudied(formatDuration(minutes), questions, scrollShifts),
    };
  };

  // The demo tracks Fractions; real accounts track their current root gap.
  const focus = IS_PITCH ? 'fractions' : gapEngine.rootGap(mastery);
  const masteryUp = masteryGain(mastery[focus], history[focus] ?? []);
  const { score, grade } = weeklyGrade(week.breaks, week.breakTarget, week.lateMinutes, masteryUp);
  const todayIdx = 6;
  const labels = week.days.map((d) => t.days.long[d.weekday]);
  const feedMin = 42 + Math.round(feed.minutes);
  const calmNights = week.days.filter((d) => d.lateMinutes === 0).length;

  const heatmapCard = (
    <Card style={[styles.gap, twoCol && styles.cardFill]}>
      <View style={styles.rowBetween}>
        <View style={styles.flex}>
          <Text variant="headline">{t.insights.learningDays}</Text>
          <Text variant="subhead">{t.insights.learningDaysSub(week.breaks)}</Text>
        </View>
        <View style={styles.inline}>
          <Text variant="title">{learningDays}</Text>
          <Text variant="caption"> {t.insights.days}</Text>
        </View>
      </View>
      <Heatmap
        data={heat}
        weeks={WEEKS}
        months={months}
        accessibilityLabel={`${t.insights.learningDays}: ${learningDays} ${t.insights.days}`}
        accessibilityHint={t.insights.tapDayHint}
        describe={describeDay}
      />
    </Card>
  );

  const screenTimeCard = (
    <Card style={[styles.gap, twoCol && styles.cardFill]}>
      <View style={styles.rowBetween}>
        <View>
          <Text variant="headline">{t.insights.screenTime}</Text>
          <Text variant="subhead">{t.insights.avg(formatDuration(week.avgMinutes))}</Text>
        </View>
        <Text variant="subhead" color="success">
          {t.insights.vsLast(formatDuration(week.dropMinutes))}
        </Text>
      </View>
      <BarChart
        values={week.days.map((d) => d.minutes)}
        labels={labels}
        highlight={todayIdx}
        highlightLabel={formatDuration(week.days[todayIdx].minutes)}
        active={insightsReady}
        accessibilityLabel={`${t.insights.screenTime}: ${week.days.map((d, k) => `${labels[k]} ${formatDuration(d.minutes)}`).join(', ')}`}
      />
    </Card>
  );

  const statRow1 = (
    <View style={[styles.row, { gap: cardGap }]}>
      <StatTile
        label={t.insights.lateNight}
        value={week.lateMinutes}
        unit="m"
        caption={t.insights.thisWeek}
        active={insightsReady}
        icon={<Moon size={16} weight="fill" color={c.indigo} />}
        style={styles.flex}
      />
      <StatTile
        label={t.insights.breaks}
        value={week.breaks}
        caption={
          breaksToday > 0
            ? `${breaksToday} ${t.common.today.toLowerCase()} · ${t.insights.thisWeek}`
            : t.insights.taken
        }
        active={insightsReady}
        icon={<Lightning size={16} weight="fill" color={c.accent} />}
        style={styles.flex}
      />
    </View>
  );

  const statRow2 = (
    <View style={[styles.row, { gap: cardGap }]}>
      <StatTile
        label={t.insights.mastery}
        value={`+${Math.round(masteryUp * 100)}`}
        unit="%"
        caption={t.insights.fractionsUp(L(SHORT[focus]))}
        active={insightsReady}
        icon={<Sparkle size={16} weight="fill" color={c.success} />}
        style={styles.flex}
        onPress={() => router.push({ pathname: '/skill/[id]', params: { id: focus } })}
      />
      <StatTile
        label={t.insights.feed}
        value={feedMin}
        unit="m"
        caption={t.insights.underCap}
        active={insightsReady}
        icon={<Timer size={16} weight="fill" color={c.tabInsights} />}
        style={styles.flex}
      />
    </View>
  );

  const reportCard = (
    <Card style={[styles.report, twoCol && styles.cardFill]}>
      <Ring
        progress={score}
        size={isTablet ? 112 : 104}
        stroke={9}
        active={insightsReady}
        accessibilityLabel={`${t.insights.report}: ${grade}`}
      >
        <Text variant="statNumber">{grade}</Text>
      </Ring>
      <View style={styles.flexGap}>
        <Chip label={t.insights.report} kind="accent" style={styles.smallChip} />
        <Text variant="headline">{t.insights.reportTitle}</Text>
        <Text variant="subhead">{t.insights.reportSub(calmNights)}</Text>
      </View>
    </Card>
  );

  const wideStatsPair = isLargeTablet || (isTablet && isLandscape);

  let i = 0;
  return (
    <Screen
      tabs
      wide
      onRefresh={refreshInsights}
      header={
        <LargeTitleHeader
          wide
          title={t.insights.title}
          action={{ label: t.common.share, onPress: () => router.push('/share') }}
        />
      }
    >
      {twoCol ? (
        <>
          <View style={[styles.twoCol, { gap: cardGap }]}>
            <Stagger index={i++} style={styles.flex}>
              {heatmapCard}
            </Stagger>
            <Stagger index={i++} style={styles.flex}>
              {screenTimeCard}
            </Stagger>
          </View>
          {wideStatsPair ? (
            <View style={[styles.twoCol, { gap: cardGap }]}>
              <View style={[styles.colStack, { gap: cardGap }]}>
                <Stagger index={i++}>{statRow1}</Stagger>
                <Stagger index={i++}>{statRow2}</Stagger>
              </View>
              <Stagger index={i++} style={styles.flex}>
                {reportCard}
              </Stagger>
            </View>
          ) : (
            <>
              <Stagger index={i++}>{statRow1}</Stagger>
              <Stagger index={i++}>{statRow2}</Stagger>
              <Stagger index={i++}>{reportCard}</Stagger>
            </>
          )}
        </>
      ) : (
        <>
          <Stagger index={i++}>{heatmapCard}</Stagger>
          <Stagger index={i++}>{screenTimeCard}</Stagger>
          <Stagger index={i++}>{statRow1}</Stagger>
          <Stagger index={i++}>{statRow2}</Stagger>
          <Stagger index={i++}>{reportCard}</Stagger>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  colStack: { flex: 1.15 },
  twoCol: { flexDirection: 'row', alignItems: 'stretch' },
  cardFill: { flex: 1 },
  flexGap: { flex: 1, gap: 4, alignItems: 'flex-start' },
  gap: { gap: 14 },
  row: { flexDirection: 'row', gap: space.gap },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  inline: { flexDirection: 'row', alignItems: 'flex-end' },
  report: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  smallChip: { height: 24, paddingHorizontal: 10, marginBottom: 4 },
});
