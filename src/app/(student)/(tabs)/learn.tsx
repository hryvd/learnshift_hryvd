import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ChalkboardTeacher, Play } from '@/components/ui/icons';

import { SkillGraph, SubjectSkillGraph } from '@/components/learn/SkillGraph';
import { Screen } from '@/components/student/Screen';
import {
  Card,
  Chip,
  LargeTitleHeader,
  ListGroup,
  ListRow,
  PressableScale,
  SegmentedControl,
  Stagger,
  Text,
} from '@/components/ui';
import { practiceGrade, SUBJECTS, type SubjectId } from '@/data/localQuestions';
import { countFor } from '@/data/pickQuestions';
import { SKILL_BY_ID, SKILLS } from '@/data/skills';
import { getSubjectNodes, subjectRootGap } from '@/data/subjectSkills';
import { haptic } from '@/design/haptics';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';
import { fontFor } from '@/design/typography';
import { useLayout } from '@/hooks/useLayout';
import { useLive } from '@/hooks/useLive';
import { useL, useT } from '@/i18n/useT';
import { useAppStore } from '@/store/useAppStore';

type Seg = 'you' | 'skills';

export default function Learn() {
  const t = useT();
  const grade = useAppStore((s) => s.learningGrade);
  const { seg } = useLocalSearchParams<{ seg?: string }>();
  const [tab, setTab] = useState<Seg>(seg === 'skills' ? 'skills' : 'you');
  const [lastSeg, setLastSeg] = useState(seg);
  if (seg !== lastSeg) {
    setLastSeg(seg);
    if (seg === 'skills' || seg === 'you') setTab(seg);
  }

  return (
    <Screen tabs wide header={<LargeTitleHeader wide title={t.learn.title} />}>
      <SegmentedControl<Seg>
        options={[
          { value: 'you', label: t.learn.forYou },
          { value: 'skills', label: t.learn.mathTab(grade) },
        ]}
        value={tab}
        onChange={setTab}
        style={styles.seg}
      />
      {tab === 'you' ? <ForYou /> : <Skills />}
    </Screen>
  );
}

function ForYou() {
  const { c, isNight } = useTheme();
  const { isTablet, cardGap } = useLayout();
  const grade = useAppStore((s) => s.learningGrade);
  const fil = useAppStore((s) => s.lang === 'fil');
  const classModules = useAppStore((s) => s.classModules);
  const teacherBg = isNight ? c.accentTint : '#FFF3EC';
  const teacherBorder = isNight ? 'rgba(242,166,90,0.38)' : 'rgba(194,65,12,0.20)';

  const subjectItems = [
    { id: 'mixed' as const, label: fil ? 'Surprise me · All subjects' : 'Surprise me · All subjects' },
    ...SUBJECTS,
  ];

  return (
    <View style={{ gap: cardGap }}>
      {classModules.length > 0 ? (
        <Card style={[styles.teacherCard, { backgroundColor: teacherBg, borderColor: teacherBorder }]}>
          <View style={styles.teacherHeader}>
            <View style={[styles.teacherIcon, { backgroundColor: c.accent }]}>
              <ChalkboardTeacher size={18} weight="fill" color={c.onAccent} />
            </View>
            <View style={styles.flex}>
              <Text variant="overline" color="accent">
                {fil ? 'MULA SA GURO MO' : 'FROM YOUR TEACHER'}
              </Text>
              <Text variant="caption" color="textSecondary">
                {fil ? 'Mga module na handa para sa klase mo' : 'Class modules published for your section'}
              </Text>
            </View>
            <Chip
              label={`${classModules.length} ${classModules.length === 1 ? 'module' : 'modules'}`}
              tint={{ bg: c.card, fg: c.accent }}
            />
          </View>
          {classModules.map((m) => (
            <PressableScale
              key={m.id}
              onPress={() => router.push({ pathname: '/module/[id]', params: { id: m.id } })}
              style={[styles.teacherItem, { backgroundColor: c.card, shadowColor: c.shadow }]}
              accessibilityLabel={`${m.title}, ${m.subject}`}
            >
              <View style={[styles.teacherBar, { backgroundColor: c.accent }]} />
              <View style={styles.teacherItemBody}>
                <Text variant="headline" numberOfLines={1}>
                  {m.title}
                </Text>
                <View style={styles.teacherMetaRow}>
                  <Chip label={m.subject} tint={{ bg: c.accentTint, fg: c.accent }} style={styles.subjectMini} />
                  <Text variant="caption" numberOfLines={1}>
                    {m.flashcards.length} flashcards · {m.questions.length} quiz Qs
                  </Text>
                </View>
              </View>
              <View style={[styles.teacherPlay, { backgroundColor: c.accent }]}>
                <Play size={16} color={c.onAccent} weight="fill" />
              </View>
            </PressableScale>
          ))}
        </Card>
      ) : null}
      <Card style={{ gap: 12 }}>
        <Text variant="overline">{fil ? 'ANG IYONG PRACTICE' : 'YOUR PRACTICE'}</Text>
        <Text variant="title">Grade {grade} · {fil ? 'Piliin ang paksa' : 'Pick a subject'}</Text>
        <Text variant="body" color="textSecondary">
          {grade >= 11
            ? fil
              ? 'Grade 10 muna ang mga tanong sa practice sa ngayon.'
              : 'Practice uses Grade 10 questions for now.'
            : fil
              ? 'Maiikling tanong, malinaw na sagot. Kahit walang internet.'
              : 'Small questions. Clear explanations. Ready without internet.'}
        </Text>
        <Chip
          label={fil ? 'Palitan ang baitang' : 'Change grade'}
          onPress={() => router.push('/personalization' as Href)}
        />
      </Card>
      <View style={isTablet ? [styles.subjectGrid, { gap: cardGap }] : { gap: cardGap }}>
        {subjectItems.map((subject, index) => (
          <Card
            key={subject.id}
            onPress={() => router.push({ pathname: '/feed', params: { subject: subject.id } })}
            style={[styles.subjectCard, isTablet && styles.subjectCardTablet]}
            accessibilityLabel={`Practice ${subject.label}, grade ${grade}`}
          >
            <View style={[styles.subjectBadge, { backgroundColor: c.accentTint }]}>
              <Text variant="title" color="accent">{['✦', '＋', 'Aa', 'Ab', '⚗', '◎'][index]}</Text>
            </View>
            <View style={styles.subjectCopy}>
              <Text variant="headline" numberOfLines={1}>{subject.label}</Text>
              <Text variant="subhead" numberOfLines={1}>
                {countFor(practiceGrade(grade), subject.id)} {fil ? 'tanong sa baitang mo' : 'questions for your grade'}
              </Text>
            </View>
            <Play size={20} color={c.accent} weight="fill" />
          </Card>
        ))}
      </View>
    </View>
  );
}

function Skills() {
  const { c } = useTheme();
  const t = useT();
  const L = useL();
  const live = useLive();
  const mastery = useAppStore((s) => s.mastery);
  const subjectMastery = useAppStore((s) => s.subjectMastery);
  const learningSubject = useAppStore((s) => s.learningSubject);
  const grade = useAppStore((s) => s.learningGrade);
  const [pickedSubject, setPickedSubject] = useState<SubjectId>(
    learningSubject !== 'mixed' ? learningSubject : 'math',
  );
  const { width, columns, contentMaxWidth, gutter, cardGap } = useLayout();
  const twoCol = columns === 2;
  const containerW = Math.min(width, contentMaxWidth) - gutter * 2;
  const mapColW = twoCol ? Math.floor((containerW - cardGap) * 0.54) : containerW;
  const graphW = Math.max(240, mapColW - space.card * 2);
  const subjectLabel = SUBJECTS.find((s) => s.id === pickedSubject)?.label ?? 'Math';

  const isMath = pickedSubject === 'math';
  const sortedMath = [...SKILLS].sort((a, b) => mastery[a.id] - mastery[b.id]);

  const subjectNodes = isMath ? [] : getSubjectNodes(pickedSubject);
  const subGap = isMath ? { root: '', blocked: [] as string[] } : subjectRootGap(subjectNodes, subjectMastery ?? {});
  const rootNode = subjectNodes.find((n) => n.id === subGap.root) ?? subjectNodes[0];
  const sortedSubjectNodes = [...subjectNodes].sort(
    (a, b) => (subjectMastery?.[a.id] ?? 0.3) - (subjectMastery?.[b.id] ?? 0.3),
  );

  const openMathSkill = (id: string) => router.push({ pathname: '/skill/[id]', params: { id } });
  const openSubjectPractice = () => router.push({ pathname: '/feed', params: { subject: pickedSubject } });

  const mapCard = (
    <Card style={styles.gap}>
      <View style={styles.rowBetween}>
        <View style={styles.flex}>
          <Text variant="title">{t.learn.mapTitle}</Text>
          <Text variant="subhead">{t.learn.mapSub(grade, subjectLabel)}</Text>
        </View>
        <Chip
          label={`${t.learn.rootGap}: ${isMath ? L(SKILL_BY_ID[live.root].name) : L(rootNode?.short ?? { en: subjectLabel, fil: subjectLabel })}`}
          kind="accent"
        />
      </View>
      {isMath ? (
        <SkillGraph mastery={mastery} root={live.root} blocked={live.blocked} width={graphW} onPress={openMathSkill} />
      ) : (
        <SubjectSkillGraph
          nodes={subjectNodes}
          mastery={subjectMastery ?? {}}
          root={subGap.root}
          blocked={subGap.blocked}
          width={graphW}
          onPress={openSubjectPractice}
        />
      )}
      <View style={styles.legend}>
        {[
          [c.accentFaded, t.learn.legendLow],
          [c.warning, '50%+'],
          [c.success, t.learn.legendHigh],
        ].map(([col, label]) => (
          <View key={label} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: col }]} />
            <Text variant="caption">{label}</Text>
          </View>
        ))}
      </View>
    </Card>
  );

  const skillList = (
    <ListGroup>
      {isMath
        ? sortedMath.map((s) => (
            <ListRow
              key={s.id}
              title={L(s.name)}
              value={`${Math.round(mastery[s.id] * 100)}%`}
              onPress={() => openMathSkill(s.id)}
            />
          ))
        : sortedSubjectNodes.map((n) => (
            <ListRow
              key={n.id}
              title={L(n.name)}
              value={`${Math.round((subjectMastery?.[n.id] ?? 0.3) * 100)}%`}
              onPress={openSubjectPractice}
            />
          ))}
    </ListGroup>
  );

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.subjectPills}
      >
        {SUBJECTS.map((subj) => {
          const active = pickedSubject === subj.id;
          return (
            <PressableScale
              key={subj.id}
              onPress={() => {
                haptic.select();
                setPickedSubject(subj.id);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.subjectPill,
                { backgroundColor: active ? c.accent : c.card, borderColor: active ? c.accent : c.hairline },
              ]}
            >
              <Text variant="subhead" color={active ? c.onAccent : c.text} style={fontFor(700)}>
                {subj.label}
              </Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      {twoCol ? (
        <View style={[styles.skillsTwoCol, { gap: cardGap }]}>
          <Stagger index={0} style={styles.skillsMapCol}>
            {mapCard}
          </Stagger>
          <Stagger index={1} style={styles.skillsListCol}>
            {skillList}
          </Stagger>
        </View>
      ) : (
        <>
          <Stagger index={0}>{mapCard}</Stagger>
          <Stagger index={1}>{skillList}</Stagger>
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  seg: { marginTop: 8, marginBottom: 4 },
  flex: { flex: 1 },
  gap: { gap: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  teacherCard: { gap: 12, borderWidth: 1 },
  teacherHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  teacherIcon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  teacherItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.inset,
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  teacherBar: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
  teacherItemBody: { flex: 1, gap: 4 },
  teacherMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  subjectMini: { height: 22, paddingHorizontal: 8 },
  teacherPlay: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  subjectPills: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  subjectPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  subjectGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  subjectCard: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  subjectCardTablet: { flexBasis: '48%', flexGrow: 1 },
  subjectBadge: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  subjectCopy: { flex: 1, gap: 4 },
  skillsTwoCol: { flexDirection: 'row', alignItems: 'flex-start' },
  skillsMapCol: { flex: 1.15 },
  skillsListCol: { flex: 1 },
});
