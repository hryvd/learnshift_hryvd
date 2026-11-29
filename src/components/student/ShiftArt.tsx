/**
 * Corner illustrations for the Shift card tiles. One set, one language:
 * soft two-tone objects with a light top edge and a contact shadow, drawn on a
 * 96 × 96 grid and sitting inside the tile corner instead of being cropped.
 * Night versions are dimmer and cooler so they never glow on the dark tiles.
 */
import Svg, { Circle, Ellipse, G, Path, Polygon, Rect } from 'react-native-svg';

import { useTheme } from '@/design/theme';

const SIZE = 96;

/** Mixes a hex color toward black (amt < 0) or white (amt > 0). */
function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt),
  );
  return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function useArt() {
  const { c, isNight } = useTheme();
  return {
    c,
    isNight,
    /** Body tint, dimmed a touch at night. */
    tone: (hex: string) => (isNight ? shade(hex, -0.12) : hex),
    paper: isNight ? '#E4E1DA' : '#FFFFFF',
    ink: isNight ? '#2A2F48' : '#2B2D31',
    shadowOpacity: isNight ? 0.35 : 0.12,
  };
}

function Frame({
  children,
  viewBox = '0 0 96 96',
  width = SIZE,
  height = SIZE,
}: {
  children: React.ReactNode;
  viewBox?: string;
  width?: number;
  height?: number;
}) {
  // Decorative: the tile title already names the action. The margin keeps the
  // object (and its contact shadow) inside the corner instead of cropped by it.
  return (
    <Svg width={width} height={height} viewBox={viewBox} style={frameStyle} pointerEvents="none">
      {children}
    </Svg>
  );
}

const frameStyle = { marginRight: 14, marginBottom: 12 };

function Ground({ cx = 50, cy = 86, rx = 30, o }: { cx?: number; cy?: number; rx?: number; o: number }) {
  return <Ellipse cx={cx} cy={cy} rx={rx} ry={4.5} fill="#000" opacity={o} />;
}

/** White Swipe Feed: a phone whose feed has turned into a white quiz card. */
export function QuizFeedArt() {
  const { c, tone, paper, ink, shadowOpacity } = useArt();
  const green = tone(c.tabLearn);
  return (
    <Frame>
      <Ground o={shadowOpacity} />
      <G transform="rotate(-8 48 52)">
        <Rect x={26} y={14} width={42} height={70} rx={10} fill={ink} />
        <Rect x={29.5} y={19} width={35} height={60} rx={6.5} fill={paper} />
        <Rect x={35} y={26} width={24} height={4} rx={2} fill={shade(green, 0.55)} />
        <Rect x={35} y={34} width={18} height={3} rx={1.5} fill={shade(ink, 0.75)} />
        <Rect x={34} y={44} width={26} height={7} rx={3.5} fill={shade(green, 0.7)} />
        <Rect x={34} y={54} width={26} height={7} rx={3.5} fill={shade(ink, 0.85)} />
        <Rect x={34} y={64} width={26} height={7} rx={3.5} fill={shade(ink, 0.85)} />
      </G>
      <Circle cx={70} cy={30} r={15} fill={green} />
      <Circle cx={70} cy={30} r={15} fill="#fff" opacity={0.12} />
      <Path
        d="M65.6 26.6c0-2.6 2-4.4 4.6-4.4s4.4 1.7 4.4 4c0 3.6-4.3 3.8-4.3 7"
        stroke="#fff"
        strokeWidth={3.2}
        strokeLinecap="round"
        fill="none"
      />
      <Circle cx={70.3} cy={38.2} r={1.9} fill="#fff" />
    </Frame>
  );
}

/** Start a break: a lightning bolt inside a 45-second ring that is mostly full. */
export function BreakArt() {
  const { c, tone, shadowOpacity, isNight } = useArt();
  const spark = tone(isNight ? c.spark : c.sparkDeep);
  return (
    <Frame>
      <Ground o={shadowOpacity} rx={24} />
      <Circle cx={50} cy={48} r={30} fill={shade(spark, isNight ? -0.7 : 0.82)} />
      <Circle cx={50} cy={48} r={26} stroke={shade(spark, isNight ? -0.45 : 0.55)} strokeWidth={6} fill="none" />
      {/* 3/4 of the ring done: 45 s of a minute. */}
      <Path d="M50 22a26 26 0 1 1 -26 26" stroke={spark} strokeWidth={6} strokeLinecap="round" fill="none" />
      <Path d="M54 30 38 52h11l-4 16 17-23H51z" fill={spark} />
      <Path d="M54 30 38 52h5l13-19z" fill="#fff" opacity={0.28} />
    </Frame>
  );
}

/** App Guard Overlay: an app screen with a white sheet sliding up over it. */
export function OverlayArt() {
  const { c, tone, paper, ink, shadowOpacity } = useArt();
  const accent = tone(c.accent);
  const tiles = [c.tabHome, c.tabInsights, c.tabLearn, c.tabProfile, c.spark, c.indigo].map(tone);
  return (
    <Frame>
      <Ground o={shadowOpacity} />
      <Rect x={22} y={12} width={46} height={72} rx={10} fill={ink} />
      <Rect x={25.5} y={17} width={39} height={62} rx={6.5} fill={shade(ink, 0.18)} />
      {tiles.map((col, i) => (
        <Rect
          key={i}
          x={30 + (i % 3) * 11.5}
          y={23 + Math.floor(i / 3) * 11.5}
          width={8}
          height={8}
          rx={2.5}
          fill={col}
        />
      ))}
      <Path d="M25.5 50h39v22.5a6.5 6.5 0 0 1-6.5 6.5h-26a6.5 6.5 0 0 1-6.5-6.5z" fill={paper} />
      <Rect x={40} y={53} width={10} height={2.4} rx={1.2} fill={shade(ink, 0.7)} />
      <Rect x={31} y={60} width={28} height={6} rx={3} fill={accent} />
      <Rect x={31} y={69} width={20} height={3} rx={1.5} fill={shade(ink, 0.8)} />
      {/* Upward cue */}
      <Path
        d="M76 60V40m-6 6 6-6 6 6"
        stroke={accent}
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Frame>
  );
}

/** Swipe Micro-Decks: three white cards fanned, the top one sparkling. */
export function DeckArt() {
  const { c, tone, paper, ink, shadowOpacity, isNight } = useArt();
  const spark = tone(isNight ? c.spark : c.sparkDeep);
  const edge = shade(ink, 0.82);
  return (
    <Frame>
      <Ground o={shadowOpacity} />
      <G transform="rotate(-16 46 70)">
        <Rect x={26} y={24} width={36} height={52} rx={7} fill={shade(paper, -0.1)} />
      </G>
      <G transform="rotate(-5 46 70)">
        <Rect x={28} y={22} width={36} height={52} rx={7} fill={shade(paper, -0.04)} stroke={edge} strokeWidth={1} />
      </G>
      <G transform="rotate(7 46 70)">
        <Rect x={30} y={20} width={36} height={52} rx={7} fill={paper} stroke={edge} strokeWidth={1} />
        <Rect x={36} y={28} width={18} height={3.5} rx={1.75} fill={shade(ink, 0.6)} />
        <Rect x={36} y={35} width={24} height={2.6} rx={1.3} fill={edge} />
        <Rect x={36} y={40} width={20} height={2.6} rx={1.3} fill={edge} />
      </G>
      <Path
        d="M70 18c1.4 6.2 3.4 8.2 9.6 9.6-6.2 1.4-8.2 3.4-9.6 9.6-1.4-6.2-3.4-8.2-9.6-9.6 6.2-1.4 8.2-3.4 9.6-9.6z"
        fill={spark}
      />
      <Path
        d="M58 46c.8 3.3 1.8 4.3 5.1 5.1-3.3.8-4.3 1.8-5.1 5.1-.8-3.3-1.8-4.3-5.1-5.1 3.3-.8 4.3-1.8 5.1-5.1z"
        fill={spark}
        opacity={0.85}
      />
    </Frame>
  );
}

/** Ask Tutor: an English and a Filipino speech bubble talking to each other. */
export function TutorArt() {
  const { c, tone, paper, shadowOpacity } = useArt();
  const blue = tone(c.tabInsights);
  return (
    <Frame>
      <Ground o={shadowOpacity} rx={26} />
      <Path
        d="M40 16h30a12 12 0 0 1 12 12v12a12 12 0 0 1-12 12h-3l-6 7v-7H40a12 12 0 0 1-12-12V28a12 12 0 0 1 12-12z"
        fill={shade(blue, -0.25)}
      />
      <Path
        d="M24 38h30a12 12 0 0 1 12 12v12a12 12 0 0 1-12 12H36l-7 8v-8h-5a12 12 0 0 1-12-12V50a12 12 0 0 1 12-12z"
        fill={blue}
      />
      <Path d="M24 38h30a12 12 0 0 1 11 7H13a12 12 0 0 1 11-7z" fill="#fff" opacity={0.14} />
      <Circle cx={28} cy={56} r={3.4} fill={paper} />
      <Circle cx={39} cy={56} r={3.4} fill={paper} />
      <Circle cx={50} cy={56} r={3.4} fill={paper} />
    </Frame>
  );
}

/** Focus session: a stopwatch whose hand has just started. */
export function FocusArt() {
  const { c, tone, paper, shadowOpacity } = useArt();
  const purple = tone(c.tabProfile);
  return (
    <Frame>
      <Ground o={shadowOpacity} rx={26} />
      <Rect x={43} y={10} width={14} height={8} rx={3} fill={shade(purple, -0.25)} />
      <Rect x={47} y={16} width={6} height={7} fill={shade(purple, -0.25)} />
      <Rect x={70} y={21} width={7} height={10} rx={3} fill={shade(purple, -0.25)} transform="rotate(42 73 26)" />
      <Circle cx={50} cy={52} r={30} fill={purple} />
      <Path d="M23 44a30 30 0 0 1 54 0" stroke="#fff" strokeOpacity={0.16} strokeWidth={5} fill="none" />
      <Circle cx={50} cy={52} r={22} fill={paper} />
      {[0, 90, 180, 270].map((a) => (
        <Rect
          key={a}
          x={49}
          y={32}
          width={2}
          height={5}
          rx={1}
          fill={shade(purple, 0.3)}
          transform={`rotate(${a} 50 52)`}
        />
      ))}
      <Path d="M50 52V36.5" stroke={shade(purple, -0.2)} strokeWidth={3.4} strokeLinecap="round" />
      <Path d="M50 52 61 59" stroke={shade(purple, -0.2)} strokeWidth={3.4} strokeLinecap="round" opacity={0.45} />
      <Circle cx={50} cy={52} r={3.2} fill={shade(purple, -0.2)} />
    </Frame>
  );
}

/** Attention Mirror: a hand mirror whose reflection is a calm play button. */
export function MirrorArt() {
  const { c, tone, shadowOpacity, isNight } = useArt();
  const accent = tone(c.accent);
  const glass = isNight ? '#3C4566' : '#DCEFF5';
  return (
    <Frame>
      <Ground o={shadowOpacity} cx={52} rx={26} />
      <G transform="rotate(-24 50 50)">
        <Rect x={45} y={60} width={10} height={28} rx={5} fill={shade(accent, -0.18)} />
        <Ellipse cx={50} cy={38} rx={25} ry={28} fill={accent} />
        <Ellipse cx={50} cy={38} rx={19.5} ry={22.5} fill={glass} />
        <Path
          d="M36 28c3-8 10-12 18-12"
          stroke="#fff"
          strokeOpacity={isNight ? 0.25 : 0.9}
          strokeWidth={4}
          strokeLinecap="round"
          fill="none"
        />
        <Path d="M46 30v16l13-8z" fill={accent} strokeLinejoin="round" stroke={accent} strokeWidth={2} />
      </G>
    </Frame>
  );
}

/** Wind down: a crescent moon resting with two stars. */
export function MoonArt() {
  const { c, tone, shadowOpacity } = useArt();
  const indigo = tone(c.indigo);
  return (
    <Frame>
      <Ground o={shadowOpacity} rx={24} />
      <Path d="M62 16a30 30 0 1 0 22 46A26 26 0 0 1 62 16z" fill={indigo} />
      <Path
        d="M30 28a30 30 0 0 1 20-11"
        stroke="#fff"
        strokeOpacity={0.2}
        strokeWidth={4}
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M76 18c.9 3.8 2.1 5 5.9 5.9-3.8.9-5 2.1-5.9 5.9-.9-3.8-2.1-5-5.9-5.9 3.8-.9 5-2.1 5.9-5.9z"
        fill={tone(c.spark)}
      />
      <Circle cx={84} cy={40} r={2} fill={tone(c.spark)} />
    </Frame>
  );
}

// ── Isla: a small copy of the real island (grass tiles, nipa hut, palms, dock, sail) ──

const TW = 7; // half tile width
const TH = 3.5; // half tile height
const CX = 50;
const CY = 44;
const tile = (i: number, j: number) => ({ x: CX + (i - j) * TW, y: CY + (i + j) * TH });
const pts = (p: [number, number][]) => p.map(([x, y]) => `${x},${y}`).join(' ');

/** An iso box with its base centered on (x, y). */
function IsoBox({
  x,
  y,
  s,
  h,
  top,
  left,
  right,
}: {
  x: number;
  y: number;
  s: number;
  h: number;
  top: string;
  left: string;
  right: string;
}) {
  const hs = s / 2;
  return (
    <G>
      <Polygon
        points={pts([
          [x - s, y],
          [x, y + hs],
          [x, y + hs - h],
          [x - s, y - h],
        ])}
        fill={left}
      />
      <Polygon
        points={pts([
          [x, y + hs],
          [x + s, y],
          [x + s, y - h],
          [x, y + hs - h],
        ])}
        fill={right}
      />
      <Polygon
        points={pts([
          [x, y - hs - h],
          [x + s, y - h],
          [x, y + hs - h],
          [x - s, y - h],
        ])}
        fill={top}
      />
    </G>
  );
}

function Palm({
  x,
  y,
  lean = 1,
  trunk,
  frond,
  frondDark,
}: {
  x: number;
  y: number;
  lean?: number;
  trunk: string;
  frond: string;
  frondDark: string;
}) {
  const tx = x + 3 * lean;
  const ty = y - 15;
  // Five leaf blades fanned around the crown: back ones darker, front ones lighter.
  const leaves: [number, string][] = [
    [-200, frondDark],
    [20, frondDark],
    [-160, frond],
    [-20, frond],
    [-125, frond],
    [-55, frond],
    [-90, shade(frond, 0.15)],
  ];
  return (
    <G>
      <Ellipse cx={x} cy={y} rx={3.6} ry={1.4} fill="#000" opacity={0.2} />
      <Path
        d={`M${x} ${y}Q${x + 1.2 * lean} ${y - 8} ${tx} ${ty}`}
        stroke={trunk}
        strokeWidth={2.2}
        strokeLinecap="round"
        fill="none"
      />
      {leaves.map(([deg, col], i) => (
        <Path
          key={i}
          d={`M${tx} ${ty}c3 -3.6 8 -3.8 11 -0.6c-3.6 -0.6 -7.4 0 -11 0.6z`}
          fill={col}
          transform={`rotate(${deg} ${tx} ${ty})`}
        />
      ))}
      <Circle cx={tx} cy={ty + 0.6} r={1.2} fill={shade(trunk, -0.25)} />
    </G>
  );
}

export function IslaArt() {
  const { isNight, shadowOpacity } = useArt();
  const k = (hex: string) => (isNight ? shade(hex, -0.3) : hex);
  const water = isNight ? '#2C5A73' : '#8ED8EA';
  const foam = isNight ? '#4E86A0' : '#C9F0F8';
  const sand = k('#F1D39A');
  const sandSide = k('#D9B270');
  const earthL = k('#C98F55');
  const earthR = k('#A87140');
  const grassA = k('#A9D873');
  const grassB = k('#93C860');

  const N = tile(0, 0);
  const E = tile(3, 0);
  const S = tile(3, 2);
  const W = tile(0, 2);
  const n: [number, number] = [N.x, N.y - TH];
  const e: [number, number] = [E.x + TW, E.y];
  const s: [number, number] = [S.x, S.y + TH];
  const w: [number, number] = [W.x - TW, W.y];
  const D = 6; // slab depth
  const r = 3; // sand rim
  const hut = tile(1, 1);

  return (
    <Frame viewBox="4 20 92 64" width={150} height={104}>
      <Ellipse cx={54} cy={62} rx={41} ry={18} fill={water} opacity={isNight ? 0.85 : 0.9} />
      <Ellipse cx={54} cy={62} rx={33} ry={13.5} fill="none" stroke={foam} strokeWidth={1.4} opacity={0.9} />
      <Ellipse cx={54} cy={64} rx={30} ry={8} fill="#000" opacity={shadowOpacity * 0.6} />
      {/* Sand rim, then the earth slab under the grass. */}
      <Polygon
        points={pts([
          [n[0], n[1] - r],
          [e[0] + r * 2, e[1]],
          [s[0], s[1] + r],
          [w[0] - r * 2, w[1]],
        ])}
        fill={sand}
      />
      <Polygon
        points={pts([
          [w[0] - r * 2, w[1]],
          [s[0], s[1] + r],
          [s[0], s[1] + r + 2.5],
          [w[0] - r * 2, w[1] + 2.5],
        ])}
        fill={sandSide}
      />
      <Polygon
        points={pts([
          [s[0], s[1] + r],
          [e[0] + r * 2, e[1]],
          [e[0] + r * 2, e[1] + 2.5],
          [s[0], s[1] + r + 2.5],
        ])}
        fill={shade(sandSide, -0.08)}
      />
      <Polygon points={pts([w, s, [s[0], s[1] + D], [w[0], w[1] + D]])} fill={earthL} />
      <Polygon points={pts([s, e, [e[0], e[1] + D], [s[0], s[1] + D]])} fill={earthR} />
      {[0, 1, 2].flatMap((j) =>
        [0, 1, 2, 3].map((i) => {
          const t = tile(i, j);
          return (
            <Polygon
              key={`${i}${j}`}
              points={pts([
                [t.x, t.y - TH],
                [t.x + TW, t.y],
                [t.x, t.y + TH],
                [t.x - TW, t.y],
              ])}
              fill={(i + j) % 2 ? grassB : grassA}
            />
          );
        }),
      )}
      {/* Dock and sailboat on the west shore. */}
      <Polygon
        points={pts([
          [30, 57],
          [34, 59],
          [24, 64],
          [20, 62],
        ])}
        fill={k('#B07A45')}
      />
      <Polygon
        points={pts([
          [20, 62],
          [24, 64],
          [24, 65.5],
          [20, 63.5],
        ])}
        fill={k('#8A5A2E')}
      />
      <Path d="M8 66h14l-2.5 3.2h-9z" fill={k('#F4F1EA')} />
      <Path d="M15 65V51l7 13z" fill={k('#E2463B')} />
      <Path d="M14.2 65V54l-5 10z" fill={k('#F5B83D')} />
      <Palm
        x={tile(0, 0).x}
        y={tile(0, 0).y}
        lean={-1}
        trunk={k('#9B6B3F')}
        frond={k('#3FA34D')}
        frondDark={k('#2E8A3E')}
      />
      {/* Nipa hut */}
      <IsoBox x={hut.x} y={hut.y} s={6} h={6} top={k('#E7BE86')} left={k('#D7A46A')} right={k('#BE8A50')} />
      <Polygon
        points={pts([
          [hut.x - 8, hut.y - 6],
          [hut.x, hut.y - 2],
          [hut.x, hut.y - 15],
        ])}
        fill={k('#C9935A')}
      />
      <Polygon
        points={pts([
          [hut.x, hut.y - 2],
          [hut.x + 8, hut.y - 6],
          [hut.x, hut.y - 15],
        ])}
        fill={k('#A8733F')}
      />
      <Polygon
        points={pts([
          [hut.x - 8, hut.y - 6],
          [hut.x, hut.y - 10],
          [hut.x, hut.y - 15],
        ])}
        fill={k('#D9A86C')}
      />
      <Polygon
        points={pts([
          [hut.x + 1.8, hut.y + 2.1],
          [hut.x + 4.2, hut.y + 0.9],
          [hut.x + 4.2, hut.y - 3.1],
          [hut.x + 1.8, hut.y - 1.9],
        ])}
        fill={k('#7A4E26')}
      />
      <Palm x={tile(3, 1).x + 1} y={tile(3, 1).y} trunk={k('#9B6B3F')} frond={k('#3FA34D')} frondDark={k('#2E8A3E')} />
      <Palm
        x={tile(0, 2).x - 1}
        y={tile(0, 2).y + 1}
        lean={-0.6}
        trunk={k('#9B6B3F')}
        frond={k('#46AE55')}
        frondDark={k('#2E8A3E')}
      />
      {/* A few flowers */}
      <Circle cx={tile(2, 0).x + 2} cy={tile(2, 0).y} r={0.9} fill={k('#F49AB5')} />
      <Circle cx={tile(2, 2).x - 2} cy={tile(2, 2).y} r={0.9} fill={k('#F49AB5')} />
      <Circle cx={tile(3, 0).x} cy={tile(3, 0).y + 1} r={0.9} fill="#FFFFFF" opacity={0.85} />
    </Frame>
  );
}
