import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import { SHORT, SKILLS, SKILL_BY_ID, type SkillId } from '@/data/skills';
import type { SubjectSkillNode } from '@/data/subjectSkills';
import { haptic } from '@/design/haptics';
import { ease, useReducedMotion } from '@/design/motion';
import { useTheme } from '@/design/theme';
import { FONT_MAIN, FONT_SECONDARY } from '@/design/typography';
import { useL } from '@/i18n/useT';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);

type GraphNodeData = {
  id: string;
  label: string;
  shortLabel: string;
  prereqs: string[];
  pos: { x: number; y: number };
};

type BaseProps = {
  nodes: readonly GraphNodeData[];
  mastery: Readonly<Record<string, number>>;
  root: string;
  blocked: readonly string[];
  width: number;
  onPress?: (id: string) => void;
  reveal?: boolean;
};

type Props = {
  mastery: Record<SkillId, number>;
  root: SkillId;
  /** Skills the root is holding back: their edges glow. */
  blocked: SkillId[];
  width: number;
  onPress?: (id: SkillId) => void;
  /** Nodes fade in one by one (onboarding "first gap" reveal). */
  reveal?: boolean;
};

type SubjectProps = {
  nodes: readonly SubjectSkillNode[];
  mastery: Readonly<Record<string, number>>;
  root: string;
  blocked: readonly string[];
  width: number;
  onPress?: (id: string) => void;
  reveal?: boolean;
};

const R = 24;

function BaseSkillGraph({ nodes, mastery, root, blocked, width, onPress, reveal }: BaseProps) {
  const { c, isNight } = useTheme();
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n])) as Record<string, GraphNodeData>;
  // Rows need ~80 px each so a label never sits under the next row of rings.
  const height = Math.round(Math.max(width * (nodes.length <= 6 ? 0.88 : 1.02), nodes.length <= 6 ? 340 : 400));
  const padX = R + 20;
  const padTop = R + 12;
  const padBottom = R + 28;
  const pos = (id: string) => ({
    x: padX + (byId[id]?.pos.x ?? 0.5) * (width - padX * 2),
    y: padTop + (byId[id]?.pos.y ?? 0.5) * (height - padTop - padBottom),
  });
  const path = new Set<string>([root, ...blocked]);
  const circ = 2 * Math.PI * R;

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height}>
        {nodes.flatMap((s) =>
          s.prereqs.map((p) => {
            if (!byId[p]) return null;
            const a = pos(p);
            const b = pos(s.id);
            const hot = path.has(p) && path.has(s.id);
            // Bow each edge a little so long edges never run through a node.
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const k = 0.16;
            const cx = mx - dy * k;
            const cy = my + dx * k;
            return (
              <Path
                key={`${p}-${s.id}`}
                d={`M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`}
                stroke={hot ? c.accent : c.chartIdle}
                strokeWidth={hot ? 3 : 2}
                strokeDasharray={hot ? undefined : '2 6'}
                strokeLinecap="round"
                fill="none"
              />
            );
          }),
        )}
        {nodes.map((s, i) => {
          const { x, y } = pos(s.id);
          const m = mastery[s.id] ?? 0.3;
          const isRoot = s.id === root;
          const color = isRoot ? c.accent : m >= 0.7 ? c.success : m >= 0.5 ? c.warning : c.accentFaded;
          return (
            <Node key={s.id} index={i} reveal={!!reveal}>
              {isRoot ? <Pulse x={x} y={y} color={c.accent} /> : null}
              <Circle cx={x} cy={y + 2} r={R + 5} fill={c.shadow} opacity={isNight ? 0.28 : 0.08} />
              <Circle cx={x} cy={y} r={R + 5} fill={c.card} />
              <Circle cx={x} cy={y} r={R} stroke={c.chartIdle} strokeWidth={6} fill={c.card} />
              <Circle
                cx={x}
                cy={y}
                r={R}
                stroke={color}
                strokeWidth={6}
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${circ * m} ${circ}`}
                transform={`rotate(-90 ${x} ${y})`}
              />
              <SvgText
                x={x}
                y={y + 5}
                fontSize={13}
                fontFamily={FONT_MAIN}
                fill={c.text}
                textAnchor="middle"
              >
                {Math.round(m * 100)}
              </SvgText>
              <SvgText
                x={x}
                y={y + R + 18}
                fontSize={12}
                fontFamily={FONT_SECONDARY}
                fill={isRoot ? c.accent : c.textSecondary}
                textAnchor="middle"
              >
                {s.shortLabel}
              </SvgText>
            </Node>
          );
        })}
      </Svg>
      {nodes.map((s) => {
        const { x, y } = pos(s.id);
        return (
          <Pressable
            key={s.id}
            disabled={!onPress}
            onPress={() => {
              haptic.select();
              onPress?.(s.id);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${s.label}, ${Math.round((mastery[s.id] ?? 0.3) * 100)}%${s.id === root ? ', root gap' : ''}`}
            style={[styles.hit, { left: x - R - 10, top: y - R - 8 }]}
          />
        );
      })}
    </View>
  );
}

/**
 * Grade 7 Math prerequisite graph. Nodes are mastery rings, edges are soft
 * curves, the root gap pulses. Taps go through invisible Pressables laid over
 * each node, which also carry the screen-reader labels.
 */
export function SkillGraph({ mastery, root, blocked, width, onPress, reveal }: Props) {
  const L = useL();
  const nodes: GraphNodeData[] = SKILLS.map((s) => ({
    id: s.id,
    label: L(SKILL_BY_ID[s.id].name),
    shortLabel: L(SHORT[s.id]),
    prereqs: s.prereqs,
    pos: s.pos,
  }));
  return (
    <BaseSkillGraph
      nodes={nodes}
      mastery={mastery}
      root={root}
      blocked={blocked}
      width={width}
      onPress={onPress ? (id) => onPress(id as SkillId) : undefined}
      reveal={reveal}
    />
  );
}

/** Subject-wide prerequisite graph for English, Filipino, Science & Araling Panlipunan. */
export function SubjectSkillGraph({ nodes, mastery, root, blocked, width, onPress, reveal }: SubjectProps) {
  const L = useL();
  const mapped: GraphNodeData[] = nodes.map((s) => ({
    id: s.id,
    label: L(s.name),
    shortLabel: L(s.short),
    prereqs: s.prereqs,
    pos: s.pos,
  }));
  return (
    <BaseSkillGraph
      nodes={mapped}
      mastery={mastery}
      root={root}
      blocked={blocked}
      width={width}
      onPress={onPress}
      reveal={reveal}
    />
  );
}

function Node({ index, reveal, children }: { index: number; reveal: boolean; children: React.ReactNode }) {
  const o = useSharedValue(reveal ? 0 : 1);
  useEffect(() => {
    if (reveal)
      o.set(withSequence(withTiming(0, { duration: index * 120 }), withTiming(1, { duration: 380, easing: ease.out })));
  }, [reveal, index, o]);
  const props = useAnimatedProps(() => ({ opacity: o.get() }));
  return <AnimatedG animatedProps={props}>{children}</AnimatedG>;
}

/** Soft breathing halo on the root-gap node. */
function Pulse({ x, y, color }: { x: number; y: number; color: string }) {
  const reduced = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    t.set(withRepeat(withTiming(1, { duration: 1600, easing: ease.out }), -1));
  }, [reduced, t]);
  const props = useAnimatedProps(() => ({ r: R + 6 + t.get() * 14, opacity: 0.35 * (1 - t.get()) }));
  return <AnimatedCircle cx={x} cy={y} fill={color} animatedProps={props} />;
}

const styles = StyleSheet.create({
  hit: { position: 'absolute', width: (R + 10) * 2, height: (R + 8) * 2 + 18 },
});
