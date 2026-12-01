import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { SUBJECTS, type SubjectId } from '@/data/localQuestions';
import type { DeckLang } from '@/data/decks';
import { SEED_REVIEW, type ReviewItem } from '@/data/class';
import { SEED_BUILT, seedNudges, type BuildingId, type NudgeEntry, type NudgeResponse } from '@/data/seed';
import { MIKA_HISTORY, MIKA_MASTERY, SKILLS, type SkillId } from '@/data/skills';
import { clampBedtimeStart } from '@/lib/bedtime';
import { IS_PITCH, PITCH_NAMES } from '@/lib/config';
import {
  displayedCoins,
  manilaDayKey,
  rewardAmount,
  type PendingReward,
  type RewardKind,
  type RewardMeta,
} from '@/lib/rewards';
import { gapEngine } from '@/services/ai/gapEngine';
import { defaultSubjectMastery, matchSubjectSkill, updateSubjectMastery } from '@/data/subjectSkills';
import { SAMPLE_PITCH_MODULES, type ClassModule } from '@/services/ai/moduleGenerator';
import { snapBreakIntervalSec } from '@/services/learningBreak';
import type { AnswerEvidence, ArmStats, Mastery, NudgeAction } from '@/services/types';

export type Role = 'student' | 'guardian' | 'teacher';
export type Lang = 'en' | 'fil';
export type ThemePref = 'auto' | 'day' | 'night';
export type BedtimeDays = 'school' | 'weekends' | 'every';

export type Bedtime = {
  /** Minutes after midnight. 22:00 → 1320. */
  start: number;
  end: number;
};

export type DemoOverrides = {
  /** Minutes after midnight, or null to use the real clock. */
  clock: number | null;
  schoolDay: boolean | null;
  risk: number | null;
};

export type GuardianSettings = {
  /** First linked guardian's name ('' when none). */
  name: string;
  linked: boolean;
  lockEnabled: boolean;
  lockNow: boolean;
  lateNightAlerts: boolean;
  limitStyle: 'adaptive' | 'fixed';
  socialEnabled: boolean;
  chatEnabled: boolean;
};

export type LockWindow = { start: number; end: number; unlockUntil: string | null };

/** Guardian-set minutes of non-stop use before a break nudge (null = off) plus parent break timer (sec). */
export type Limits = { scroll: number | null; games: number | null; breakIntervalSec: number | null };

export type TimeRequest = {
  id: string;
  at: string;
  minutes: number;
  status: 'pending' | 'approved' | 'declined';
};

export type AccountRequest = {
  id: string;
  at: string;
  kind: 'sign_out' | 'delete_account' | 'unlink';
  status: 'pending' | 'approved' | 'declined' | 'completed' | 'cancelled';
  /** For 'unlink': the guardian the student wants to unlink from. */
  targetId?: string | null;
};

/** One day of habits, from the usage monitor and the app itself. */
export type UsageDay = {
  day: string;
  total: number;
  video: number;
  social: number;
  games: number;
  late: number;
  offAt: number | null;
  breaks: number;
  learning: number;
  sessions: number;
  unlocks: number;
};

export type AttemptMeta = {
  questionId: string;
  chosen: number;
  context: 'quiz' | 'break' | 'pretest' | 'feed' | 'module' | 'overlay';
  clientId?: string;
};

/** Writes waiting to reach the server (kept across restarts, so offline works). */
export type OutboxOp =
  | {
      kind: 'attempt';
      row: {
        client_id: string;
        question_id: string;
        skill_id: string;
        chosen: number;
        correct: boolean;
        seconds: number;
        hints: number;
        context: string;
        created_at: string;
      };
    }
  | {
      kind: 'flag';
      row: {
        question_id: string;
        wrong_index: number;
        lang: Lang;
        misconception: string;
        content: unknown;
        confidence: number;
      };
    }
  | {
      kind: 'reward';
      row: {
        key: string;
        kind: RewardKind;
        ref: string | null;
        meta: RewardMeta;
      };
      tries?: number;
    };

export type SentinelSlice = {
  day: string;
  swipesToday: number;
  watchedApps: number;
  decksToday: number;
  dismissStreak: number;
  quietUntil: number | null;
  notNowUntil: number | null;
  timingVotes: { good: number; bad: number };
  regretVotes: { yes: number; no: number };
  deckLang: DeckLang;
  /** How often (seconds) cross-app overlays appear while using another app. */
  overlayIntervalSec: number;
  /** Whether overlays watch all non-study apps or only video/social/games. */
  monitorAllApps: boolean;
};

export type Dirty = {
  progress: boolean;
  settings: boolean;
  personalization: boolean;
  mastery: SkillId[];
  nudges: string[];
  usageToday: boolean;
};

type State = {
  role: Role;
  lang: Lang;
  themePref: ThemePref;
  learningGrade: number;
  learningSubject: SubjectId | 'mixed';
  bedtime: Bedtime;
  bedtimeDays: BedtimeDays;
  onboarded: boolean;
  demo: DemoOverrides;

  /** Displayed balance: coinsConfirmed + sum(pendingRewards). */
  coins: number;
  /** Last server-confirmed coin balance. */
  coinsConfirmed: number;
  /** Optimistic rewards not yet settled by the server ledger. */
  pendingRewards: PendingReward[];
  /** Recently claimed reward keys (local idempotency across restarts). */
  claimedRewardKeys: string[];
  /** Asia/Manila YYYY-MM-DD when the daily coin-cap toast was last shown. */
  cappedToastDay: string | null;
  breaksToday: number;
  breaksDay: string;
  mastery: Mastery;
  subjectMastery: Record<string, number>;
  answers: number;
  nudges: NudgeEntry[];
  feed: { day: string; minutes: number; saved: string[] };
  guardian: GuardianSettings;
  lock: LockWindow;
  limits: Limits;
  requests: TimeRequest[];
  accountRequests: AccountRequest[];
  offline: SkillId[];
  built: BuildingId[];
  stats: ArmStats;
  review: ReviewItem[];
  reviewed: Record<string, 'approved' | 'edited'>;
  /** Practice question ids already shown, per "grade:subject" pool, so sessions cycle before repeating. */
  seenQuestions: Record<string, string[]>;
  paused: boolean;
  lastMiss: { q: string; a: number } | null;
  sentinel: SentinelSlice;

  // ── Account data (real builds) ──
  userId: string | null;
  studentName: string;
  guardians: { id: string; name: string }[];
  classes: { id: string; name: string; grade: number }[];
  classModules: ClassModule[];
  usage: UsageDay[];
  /** YYYY-MM-DD → answers that day, for the learning heatmap. */
  learnDays: Record<string, number>;
  /** YYYY-MM-DD → study minutes that day (server history for the heatmap; today lives in `usage`). */
  learnMinutes: Record<string, number>;
  /** YYYY-MM-DD → cumulative LearnShift active study / ScrollShift seconds. */
  studySeconds: Record<string, number>;
  /** Weekly mastery per skill, oldest first (excluding now). */
  history: Record<SkillId, number[]>;
  dirty: Dirty;
  outbox: OutboxOp[];
  lastSync: string | null;
};

type Actions = {
  setRole: (role: Role) => void;
  setLang: (lang: Lang) => void;
  setThemePref: (pref: ThemePref) => void;
  setLearningGrade: (grade: number) => void;
  setLearningSubject: (subject: SubjectId | 'mixed') => void;
  setSeenQuestions: (pool: string, ids: string[]) => void;
  setBedtime: (bedtime: Bedtime, days?: BedtimeDays) => void;
  setDemo: (patch: Partial<DemoOverrides>) => void;
  setOnboarded: (v: boolean) => void;
  claimReward: (input: {
    key: string;
    kind: RewardKind;
    ref?: string | null;
    meta?: RewardMeta;
  }) => { applied: boolean; amount: number };
  settleReward: (
    key: string,
    result: { status: 'applied' | 'duplicate' | 'capped' | 'dropped'; coins?: number },
  ) => { showCapToast: boolean };
  hasClaimedReward: (key: string) => boolean;
  answer: (e: AnswerEvidence, meta?: AttemptMeta) => Mastery;
  recordFeedAttempt: (row: {
    questionId: string;
    subject: string;
    topic?: string;
    chosen: number;
    correct: boolean;
    seconds?: number;
    clientId?: string;
    context?: 'feed' | 'overlay';
  }) => void;
  recordModuleAttempt: (row: {
    moduleId: string;
    questionId: string;
    chosen: number;
    correct: boolean;
    seconds?: number;
  }) => void;
  recordStudyMinutes: (minutes: number) => void;
  setMastery: (m: Mastery) => void;
  logNudge: (level: NudgeEntry['level'], reasons: NudgeEntry['reasons'], response: NudgeResponse) => string;
  respondNudge: (id: string, response: NudgeResponse) => void;
  recordBreak: (learningMinutes?: number) => void;
  addFeedMinutes: (n: number) => void;
  toggleSaved: (id: string) => void;
  setGuardian: (patch: Partial<GuardianSettings>) => void;
  requestTime: () => string;
  resolveRequest: (id: string, status: 'approved' | 'declined') => void;
  requestAccountAction: (kind: AccountRequest['kind']) => string;
  resolveAccountRequest: (id: string, status: AccountRequest['status']) => void;
  toggleOffline: (skill: SkillId) => void;
  build: (id: BuildingId) => void;
  reward: (arm: keyof ArmStats, accepted: boolean) => void;
  flag: (item: Omit<ReviewItem, 'id'>, server?: Extract<OutboxOp, { kind: 'flag' }>['row']) => void;
  setReviewed: (id: string, status: 'approved' | 'edited') => void;
  setPaused: (v: boolean) => void;
  setLastMiss: (m: { q: string; a: number } | null) => void;
  recordSwipe: (count?: number) => void;
  clearTodaySwipes: () => void;
  recordDeckComplete: (quietMinutes?: number) => void;
  recordCardDismiss: () => void;
  snoozeOneHour: () => void;
  voteTiming: (good: boolean) => void;
  voteRegret: (meantTo: boolean) => void;
  setDeckLang: (lang: DeckLang) => void;
  setOverlayInterval: (sec: number) => void;
  setMonitorAllApps: (v: boolean) => void;
  addPitchModule: (mod: ClassModule) => void;
  deletePitchModule: (id: string) => void;
  /** Server → store, without marking anything dirty. */
  hydrate: (patch: Partial<State>) => void;
  /** Called by the sync engine once writes have landed. */
  clean: (patch: Partial<Dirty> & { outbox?: OutboxOp[] }) => void;
  reset: () => void;
};

export const todayKey = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/** Last night's "15 more minutes" ask, so the pitch guardian inbox has something real. */
function seedRequest(): TimeRequest {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  d.setHours(21, 52, 0, 0);
  return { id: 'r-seed', at: d.toISOString(), minutes: 15, status: 'pending' };
}

export const PRIOR_MASTERY = Object.fromEntries(SKILLS.map((s) => [s.id, s.bkt.pL0])) as Mastery;
const EMPTY_HISTORY = Object.fromEntries(SKILLS.map((s) => [s.id, [] as number[]])) as unknown as Record<
  SkillId,
  number[]
>;
const CLEAN: Dirty = {
  progress: false,
  settings: false,
  personalization: false,
  mastery: [],
  nudges: [],
  usageToday: false,
};

export const DEFAULT_SENTINEL: SentinelSlice = {
  day: todayKey(),
  swipesToday: 0,
  watchedApps: 2,
  decksToday: 0,
  dismissStreak: 0,
  quietUntil: null,
  notNowUntil: null,
  timingVotes: { good: 0, bad: 0 },
  regretVotes: { yes: 0, no: 0 },
  deckLang: 'taglish',
  overlayIntervalSec: 180,
  monitorAllApps: false,
};

const shared = () => ({
  themePref: 'auto' as ThemePref,
  learningGrade: 1,
  learningSubject: 'mixed' as SubjectId | 'mixed',
  bedtime: { start: 22 * 60, end: 6 * 60 },
  bedtimeDays: 'school' as BedtimeDays,
  demo: { clock: null, schoolDay: null, risk: null },
  breaksToday: 0,
  breaksDay: todayKey(),
  feed: { day: todayKey(), minutes: 0, saved: [] as string[] },
  lock: { start: 22 * 60, end: 6 * 60, unlockUntil: null },
  limits: { scroll: null, games: null, breakIntervalSec: null } as Limits,
  reviewed: {},
  seenQuestions: {} as Record<string, string[]>,
  paused: false,
  lastMiss: null,
  sentinel: { ...DEFAULT_SENTINEL, day: todayKey() },
  dirty: CLEAN,
  outbox: [],
  lastSync: null,
});

const pitchState = (): State => ({
  ...shared(),
  sentinel: {
    ...DEFAULT_SENTINEL,
    day: todayKey(),
    swipesToday: 212,
    watchedApps: 2,
    decksToday: 1,
    deckLang: 'taglish',
  },
  role: 'student',
  lang: 'en',
  onboarded: true,
  coins: 1240,
  coinsConfirmed: 1240,
  pendingRewards: [],
  claimedRewardKeys: [],
  cappedToastDay: null,
  mastery: { ...MIKA_MASTERY },
  subjectMastery: defaultSubjectMastery(true),
  answers: 142,
  nudges: seedNudges(),
  feed: { day: todayKey(), minutes: 6, saved: [] },
  guardian: {
    name: PITCH_NAMES.guardian,
    linked: true,
    lockEnabled: false,
    lockNow: false,
    lateNightAlerts: true,
    limitStyle: 'adaptive',
    socialEnabled: true,
    chatEnabled: true,
  },
  requests: [seedRequest()],
  accountRequests: [],
  offline: ['fractions', 'algebraic'],
  built: [...SEED_BUILT],
  // Mika has accepted check-ins about half the time and breaks more often.
  stats: { checkin: { a: 3, b: 3 }, break: { a: 4, b: 2 }, winddown: { a: 3, b: 1 } },
  review: [...SEED_REVIEW],
  userId: null,
  studentName: PITCH_NAMES.student,
  guardians: [{ id: 'mom', name: PITCH_NAMES.guardian }],
  classes: [{ id: 'sampaguita', name: PITCH_NAMES.section, grade: 8 }],
  classModules: [...SAMPLE_PITCH_MODULES],
  usage: [],
  learnDays: {},
  learnMinutes: {},
  studySeconds: {},
  history: MIKA_HISTORY,
});

const realState = (): State => ({
  ...shared(),
  role: 'student',
  lang: 'en',
  onboarded: false,
  coins: 0,
  coinsConfirmed: 0,
  pendingRewards: [],
  claimedRewardKeys: [],
  cappedToastDay: null,
  mastery: { ...PRIOR_MASTERY },
  subjectMastery: defaultSubjectMastery(false),
  answers: 0,
  nudges: [],
  guardian: {
    name: '',
    linked: false,
    lockEnabled: false,
    lockNow: false,
    lateNightAlerts: true,
    limitStyle: 'adaptive',
    socialEnabled: true,
    chatEnabled: true,
  },
  requests: [],
  accountRequests: [],
  offline: [],
  built: ['bahay'],
  stats: { checkin: { a: 1, b: 1 }, break: { a: 1, b: 1 }, winddown: { a: 1, b: 1 } },
  review: [],
  userId: null,
  studentName: '',
  guardians: [],
  classes: [],
  classModules: [],
  usage: [],
  learnDays: {},
  learnMinutes: {},
  studySeconds: {},
  history: EMPTY_HISTORY,
});

export const initialState = (): State => (IS_PITCH ? pitchState() : realState());

let nid = 0;
export const uid = (p: string) =>
  `${p}-${Date.now().toString(36)}-${(nid++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const addUnique = <T>(list: T[], v: T) => (list.includes(v) ? list : [...list, v]);

function accumulateStudy(
  s: Pick<State, 'studySeconds' | 'learnMinutes' | 'usage'>,
  day: string,
  addedSeconds: number,
  extraLearningMin = 0,
) {
  const safeSec = Math.max(0, Math.min(7200, Math.round(addedSeconds)));
  const prevSec = s.studySeconds?.[day] ?? 0;
  const nextSec = prevSec + safeSec;
  const prevMin = s.learnMinutes?.[day] ?? 0;
  const minFromSec = nextSec > 0 ? Math.max(1, Math.round(nextSec / 60)) : 0;
  const nextLearnMin = Math.max(prevMin, minFromSec) + Math.max(0, Math.round(extraLearningMin));
  const usage = [...s.usage];
  const i = usage.findIndex((u) => u.day === day);
  if (i >= 0) {
    usage[i] = { ...usage[i], learning: Math.max(usage[i].learning, nextLearnMin) };
  } else {
    usage.push({
      day,
      total: 0,
      video: 0,
      social: 0,
      games: 0,
      late: 0,
      offAt: null,
      breaks: 0,
      learning: nextLearnMin,
      sessions: 0,
      unlocks: 0,
    });
  }
  return {
    studySeconds: { ...(s.studySeconds ?? {}), [day]: nextSec },
    learnMinutes: { ...(s.learnMinutes ?? {}), [day]: nextLearnMin },
    usage,
  };
}

export const useAppStore = create<State & Actions>()(
  persist(
    (set, get) => ({
      ...initialState(),
      setRole: (role) => set({ role }),
      setLang: (lang) => set({ lang }),
      setThemePref: (themePref) => set({ themePref }),
      setLearningGrade: (grade) => {
        if (Number.isInteger(grade) && grade >= 1 && grade <= 12) {
          set((s) => ({ learningGrade: grade, dirty: { ...s.dirty, personalization: true } }));
        }
      },
      setLearningSubject: (subject) => {
        if (subject === 'mixed' || SUBJECTS.some((s) => s.id === subject)) {
          set((s) => ({ learningSubject: subject, dirty: { ...s.dirty, personalization: true } }));
        }
      },
      setSeenQuestions: (pool, ids) => set((s) => ({ seenQuestions: { ...s.seenQuestions, [pool]: ids } })),
      setBedtime: (bedtime, days) =>
        set((s) => ({
          bedtime: { ...bedtime, start: clampBedtimeStart(bedtime.start) },
          bedtimeDays: days ?? s.bedtimeDays,
          dirty: { ...s.dirty, settings: true },
        })),
      setDemo: (patch) => set((s) => ({ demo: { ...s.demo, ...patch } })),
      setOnboarded: (onboarded) => set((s) => ({ onboarded, dirty: { ...s.dirty, progress: true } })),
      claimReward: ({ key, kind, ref = null, meta = {} }) => {
        const s = get();
        if (!key || s.claimedRewardKeys.includes(key) || s.pendingRewards.some((r) => r.key === key)) {
          return { applied: false, amount: 0 };
        }
        const amount = rewardAmount(kind, meta);
        const pendingItem: PendingReward = {
          key,
          kind,
          amount,
          ref,
          meta,
          createdAt: new Date().toISOString(),
        };
        const pendingRewards = [...s.pendingRewards, pendingItem];
        const claimedRewardKeys = [...s.claimedRewardKeys, key].slice(-200);
        const outbox: OutboxOp[] = IS_PITCH
          ? s.outbox
          : [...s.outbox, { kind: 'reward', row: { key, kind, ref, meta }, tries: 0 }];
        set({
          pendingRewards,
          claimedRewardKeys,
          coins: displayedCoins(s.coinsConfirmed, pendingRewards),
          outbox,
        });
        return { applied: true, amount };
      },
      settleReward: (key, result) => {
        const s = get();
        const pendingRewards = s.pendingRewards.filter((r) => r.key !== key);
        const coinsConfirmed = typeof result.coins === 'number' ? result.coins : s.coinsConfirmed;
        const today = manilaDayKey();
        const showCapToast = result.status === 'capped' && s.cappedToastDay !== today;
        set({
          pendingRewards,
          coinsConfirmed,
          coins: displayedCoins(coinsConfirmed, pendingRewards),
          ...(showCapToast ? { cappedToastDay: today } : {}),
        });
        return { showCapToast };
      },
      hasClaimedReward: (key) => {
        const s = get();
        return s.claimedRewardKeys.includes(key) || s.pendingRewards.some((r) => r.key === key);
      },
      answer: (e, meta) => {
        const s = get();
        const next = gapEngine.update(s.mastery, e, meta?.context === 'pretest' ? 0.5 : undefined);
        const day = todayKey();
        const study = accumulateStudy(s, day, e.seconds);
        const outbox: OutboxOp[] = meta
          ? [
              ...s.outbox,
              {
                kind: 'attempt',
                row: {
                  client_id: meta.clientId ?? uid('a'),
                  question_id: meta.questionId,
                  skill_id: e.skill,
                  chosen: meta.chosen,
                  correct: e.correct,
                  seconds: Math.min(32000, Math.round(e.seconds)),
                  hints: e.hints,
                  context: meta.context,
                  created_at: new Date().toISOString(),
                },
              },
            ]
          : s.outbox;
        set({
          mastery: next,
          answers: s.answers + 1,
          learnDays: { ...s.learnDays, [day]: (s.learnDays[day] ?? 0) + 1 },
          ...study,
          outbox,
          dirty: { ...s.dirty, progress: true, mastery: addUnique(s.dirty.mastery, e.skill) },
        });
        return next;
      },
      recordFeedAttempt: ({ questionId, subject, topic, chosen, correct, seconds = 10, clientId, context = 'feed' }) =>
        set((s) => {
          const day = todayKey();
          const matchedNode = matchSubjectSkill(subject as SubjectId, topic);
          const nextSubjectMastery = matchedNode
            ? updateSubjectMastery(s.subjectMastery ?? {}, matchedNode, correct, seconds)
            : (s.subjectMastery ?? {});
          const study = accumulateStudy(s, day, seconds);
          return {
            answers: s.answers + 1,
            subjectMastery: nextSubjectMastery,
            learnDays: { ...s.learnDays, [day]: (s.learnDays[day] ?? 0) + 1 },
            ...study,
            outbox: [
              ...s.outbox,
              {
                kind: 'attempt',
                row: {
                  client_id: clientId ?? uid('f'),
                  question_id: questionId,
                  skill_id: subject,
                  chosen,
                  correct,
                  seconds: Math.min(32000, Math.round(seconds)),
                  hints: 0,
                  context,
                  created_at: new Date().toISOString(),
                },
              },
            ],
            dirty: { ...s.dirty, progress: true, usageToday: true },
          };
        }),
      recordModuleAttempt: ({ moduleId, questionId, chosen, correct, seconds = 12 }) =>
        set((s) => {
          const day = todayKey();
          const study = accumulateStudy(s, day, seconds);
          return {
            answers: s.answers + 1,
            learnDays: { ...s.learnDays, [day]: (s.learnDays[day] ?? 0) + 1 },
            ...study,
            outbox: [
              ...s.outbox,
              {
                kind: 'attempt',
                row: {
                  client_id: uid('m'),
                  question_id: `${moduleId}:${questionId}`,
                  skill_id: 'module',
                  chosen,
                  correct,
                  seconds: Math.min(32000, Math.round(seconds)),
                  hints: 0,
                  context: 'module',
                  created_at: new Date().toISOString(),
                },
              },
            ],
            dirty: { ...s.dirty, progress: true, usageToday: true },
          };
        }),
      recordStudyMinutes: (minutes) =>
        set((s) => {
          const day = todayKey();
          const study = accumulateStudy(s, day, Math.max(0, minutes) * 60);
          return {
            ...study,
            dirty: { ...s.dirty, usageToday: true, progress: true },
          };
        }),
      setMastery: (mastery) => set({ mastery }),
      logNudge: (level, reasons, response) => {
        const id = uid('n');
        set((s) => ({
          nudges: [{ id, at: new Date().toISOString(), level, reasons, response }, ...s.nudges].slice(0, 60),
          dirty: { ...s.dirty, nudges: addUnique(s.dirty.nudges, id) },
        }));
        return id;
      },
      respondNudge: (id, response) =>
        set((s) => ({
          nudges: s.nudges.map((n) => (n.id === id ? { ...n, response } : n)),
          dirty: { ...s.dirty, nudges: addUnique(s.dirty.nudges, id) },
        })),
      recordBreak: (learningMinutes = 1) =>
        set((s) => {
          const day = todayKey();
          const study = accumulateStudy(s, day, 0, learningMinutes);
          const usage = [...study.usage];
          const i = usage.findIndex((u) => u.day === day);
          const prevBreaks = Math.max(s.breaksDay === day ? s.breaksToday : 0, usage[i]?.breaks ?? 0);
          const breaksToday = prevBreaks + 1;
          usage[i] = { ...usage[i], breaks: breaksToday };
          return {
            breaksToday,
            breaksDay: day,
            studySeconds: study.studySeconds,
            learnMinutes: study.learnMinutes,
            usage,
            dirty: { ...s.dirty, usageToday: true, progress: true },
          };
        }),
      addFeedMinutes: (n) =>
        set((s) => {
          const day = todayKey();
          const base = s.feed.day === day ? s.feed.minutes : 0;
          return { feed: { ...s.feed, day, minutes: base + n } };
        }),
      toggleSaved: (id) =>
        set((s) => ({
          feed: {
            ...s.feed,
            saved: s.feed.saved.includes(id) ? s.feed.saved.filter((x) => x !== id) : [...s.feed.saved, id],
          },
          dirty: { ...s.dirty, progress: true },
        })),
      setGuardian: (patch) =>
        set((s) => ({
          guardian: { ...s.guardian, ...patch },
          dirty: patch.limitStyle ? { ...s.dirty, settings: true } : s.dirty,
        })),
      requestTime: () => {
        const id = uid('r');
        set((s) => ({
          requests: [{ id, at: new Date().toISOString(), minutes: 15, status: 'pending' as const }, ...s.requests],
        }));
        return id;
      },
      resolveRequest: (id, status) =>
        set((s) => ({ requests: s.requests.map((r) => (r.id === id ? { ...r, status } : r)) })),
      requestAccountAction: (kind) => {
        const id = uid('ar');
        set((s) => ({
          accountRequests: [
            { id, at: new Date().toISOString(), kind, status: 'pending' as const },
            ...s.accountRequests,
          ],
        }));
        return id;
      },
      resolveAccountRequest: (id, status) =>
        set((s) => ({ accountRequests: s.accountRequests.map((r) => (r.id === id ? { ...r, status } : r)) })),
      toggleOffline: (skill) =>
        set((s) => ({
          offline: s.offline.includes(skill) ? s.offline.filter((x) => x !== skill) : [...s.offline, skill],
          dirty: { ...s.dirty, progress: true },
        })),
      build: (id) =>
        set((s) => (s.built.includes(id) ? s : { built: [...s.built, id], dirty: { ...s.dirty, progress: true } })),
      reward: (arm, accepted) =>
        set((s) => ({
          stats: {
            ...s.stats,
            [arm]: { a: s.stats[arm].a + (accepted ? 1 : 0), b: s.stats[arm].b + (accepted ? 0 : 1) },
          },
          dirty: { ...s.dirty, progress: true },
        })),
      flag: (item, server) =>
        set((s) => ({
          review: [{ ...item, id: uid('rv') }, ...s.review],
          outbox: server ? [...s.outbox, { kind: 'flag', row: server }] : s.outbox,
        })),
      setReviewed: (id, status) => set((s) => ({ reviewed: { ...s.reviewed, [id]: status } })),
      setPaused: (paused) => set((s) => ({ paused, dirty: { ...s.dirty, settings: true } })),
      setLastMiss: (lastMiss) => set({ lastMiss }),
      recordSwipe: (count = 1) =>
        set((s) => {
          const day = todayKey();
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          const swipesToday = (cur.day === day ? cur.swipesToday : 0) + count;
          const decksToday = cur.day === day ? cur.decksToday : 0;
          return { sentinel: { ...cur, day, swipesToday, decksToday } };
        }),
      clearTodaySwipes: () =>
        set((s) => {
          const day = todayKey();
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return { sentinel: { ...cur, day, swipesToday: 0 } };
        }),
      recordDeckComplete: (quietMinutes = 20) =>
        set((s) => {
          const day = todayKey();
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          const decksToday = (cur.day === day ? cur.decksToday : 0) + 1;
          const swipesToday = cur.day === day ? cur.swipesToday : 0;
          return {
            sentinel: {
              ...cur,
              day,
              swipesToday,
              decksToday,
              dismissStreak: 0,
              quietUntil: Date.now() + quietMinutes * 60_000,
            },
          };
        }),
      recordCardDismiss: () =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return { sentinel: { ...cur, dismissStreak: cur.dismissStreak + 1 } };
        }),
      snoozeOneHour: () =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return { sentinel: { ...cur, notNowUntil: Date.now() + 60 * 60_000 } };
        }),
      voteTiming: (good) =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return {
            sentinel: {
              ...cur,
              timingVotes: {
                good: cur.timingVotes.good + (good ? 1 : 0),
                bad: cur.timingVotes.bad + (good ? 0 : 1),
              },
            },
          };
        }),
      voteRegret: (meantTo) =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return {
            sentinel: {
              ...cur,
              regretVotes: {
                yes: cur.regretVotes.yes + (meantTo ? 1 : 0),
                no: cur.regretVotes.no + (meantTo ? 0 : 1),
              },
            },
          };
        }),
      setDeckLang: (deckLang) =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return { sentinel: { ...cur, deckLang } };
        }),
      setOverlayInterval: (overlayIntervalSec) =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return {
            sentinel: {
              ...cur,
              overlayIntervalSec: Number.isFinite(overlayIntervalSec)
                ? snapBreakIntervalSec(overlayIntervalSec)
                : DEFAULT_SENTINEL.overlayIntervalSec,
            },
            dirty: { ...s.dirty, settings: true },
          };
        }),
      setMonitorAllApps: (monitorAllApps) =>
        set((s) => {
          const cur = s.sentinel ?? DEFAULT_SENTINEL;
          return {
            sentinel: { ...cur, monitorAllApps },
            dirty: { ...s.dirty, settings: true },
          };
        }),
      addPitchModule: (mod) =>
        set((s) => ({ classModules: [mod, ...(s.classModules ?? []).filter((x) => x.id !== mod.id)] })),
      deletePitchModule: (id) => set((s) => ({ classModules: (s.classModules ?? []).filter((x) => x.id !== id) })),
      hydrate: (patch) => set(patch),
      clean: ({ outbox, ...flags }) =>
        set((s) => ({
          dirty: {
            progress: flags.progress === false ? false : s.dirty.progress,
            settings: flags.settings === false ? false : s.dirty.settings,
            personalization: flags.personalization === false ? false : !!s.dirty.personalization,
            usageToday: flags.usageToday === false ? false : s.dirty.usageToday,
            mastery: flags.mastery ? s.dirty.mastery.filter((m) => !flags.mastery!.includes(m)) : s.dirty.mastery,
            nudges: flags.nudges ? s.dirty.nudges.filter((n) => !flags.nudges!.includes(n)) : s.dirty.nudges,
          },
          outbox: outbox ? s.outbox.filter((o) => !outbox.includes(o)) : s.outbox,
        })),
      reset: () => set(initialState()),
    }),
    {
      name: IS_PITCH ? 'learnshift-pitch' : 'learnshift-app',
      version: 4,
      storage: createJSONStorage(() => AsyncStorage),
      // v3 → v4 preserves student state and moves legacy `coins` into `coinsConfirmed`.
      migrate: (persisted: unknown, version: number) => {
        if (!persisted || typeof persisted !== 'object' || version < 3) return initialState();
        const prev = persisted as Partial<State>;
        const base = initialState();
        const coinsConfirmed =
          typeof prev.coinsConfirmed === 'number'
            ? prev.coinsConfirmed
            : typeof prev.coins === 'number'
              ? prev.coins
              : base.coinsConfirmed;
        const pendingRewards = Array.isArray(prev.pendingRewards) ? prev.pendingRewards : [];
        return {
          ...base,
          ...prev,
          subjectMastery: { ...defaultSubjectMastery(IS_PITCH), ...(prev.subjectMastery ?? {}) },
          studySeconds: prev.studySeconds && typeof prev.studySeconds === 'object' ? prev.studySeconds : {},
          coinsConfirmed,
          pendingRewards,
          claimedRewardKeys: Array.isArray(prev.claimedRewardKeys) ? prev.claimedRewardKeys : [],
          cappedToastDay: prev.cappedToastDay ?? null,
          coins: displayedCoins(coinsConfirmed, pendingRewards),
          dirty: {
            ...CLEAN,
            ...(prev.dirty ?? {}),
            personalization: !!(prev.dirty as Partial<Dirty> | undefined)?.personalization,
          },
        };
      },
      // Today's break count and daily sentinel counters reset at midnight.
      onRehydrateStorage: () => (s) => {
        if (!s) return;
        const today = todayKey();
        if (s.breaksDay !== today) s.hydrate({ breaksToday: 0, breaksDay: today });
        // Bedtime may only start 6:00 PM to 12:00 AM; fix older saved values.
        const start = clampBedtimeStart(s.bedtime.start);
        if (start !== s.bedtime.start) s.setBedtime({ ...s.bedtime, start });
        if (!s.sentinel) {
          s.hydrate({ sentinel: { ...DEFAULT_SENTINEL, day: today } });
        } else {
          const resetDaily = s.sentinel.day !== today;
          s.hydrate({
            sentinel: {
              ...DEFAULT_SENTINEL,
              ...s.sentinel,
              overlayIntervalSec: snapBreakIntervalSec(
                s.sentinel.overlayIntervalSec ?? DEFAULT_SENTINEL.overlayIntervalSec,
              ),
              day: today,
              ...(resetDaily ? { swipesToday: 0, decksToday: 0, dismissStreak: 0 } : {}),
            },
          });
        }
        if (!s.subjectMastery || typeof s.subjectMastery !== 'object') {
          s.hydrate({ subjectMastery: defaultSubjectMastery(IS_PITCH) });
        } else {
          const defaults = defaultSubjectMastery(IS_PITCH);
          const missing = Object.keys(defaults).some((k) => s.subjectMastery[k] === undefined);
          if (missing) s.hydrate({ subjectMastery: { ...defaults, ...s.subjectMastery } });
        }
        if (!s.studySeconds || typeof s.studySeconds !== 'object') {
          s.hydrate({ studySeconds: {} });
        }
        if (!Array.isArray(s.classModules)) {
          s.hydrate({ classModules: IS_PITCH ? [...SAMPLE_PITCH_MODULES] : [] });
        }
        if (!Array.isArray(s.accountRequests)) {
          s.hydrate({ accountRequests: [] });
        }
        if (
          s.limits.breakIntervalSec === undefined ||
          s.guardian.lockNow === undefined ||
          s.guardian.socialEnabled === undefined ||
          s.guardian.chatEnabled === undefined
        ) {
          s.hydrate({
            limits: { ...s.limits, breakIntervalSec: s.limits.breakIntervalSec ?? null },
            guardian: {
              ...s.guardian,
              lockNow: !!s.guardian.lockNow,
              socialEnabled: s.guardian.socialEnabled ?? true,
              chatEnabled: s.guardian.chatEnabled ?? true,
            },
          });
        }
      },
    },
  ),
);

export function nowMinutes(override: number | null): number {
  if (override != null) return override;
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function inWindow(minutes: number, { start, end }: Bedtime): boolean {
  if (start === end) return false;
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** True when the bedtime window applies tonight given which nights are selected. */
export function bedtimeApplies(days: BedtimeDays, schoolNight: boolean): boolean {
  if (days === 'every') return true;
  return days === 'school' ? schoolNight : !schoolNight;
}

/** Whether the guardian lock is in force right now. */
export function lockActive(s: Pick<State, 'guardian' | 'lock'>, clock: number, now = Date.now()): boolean {
  if (s.guardian.lockNow) return !(s.lock.unlockUntil && Date.parse(s.lock.unlockUntil) > now);
  if (!s.guardian.lockEnabled) return false;
  if (!inWindow(clock, { start: s.lock.start, end: s.lock.end })) return false;
  return !(s.lock.unlockUntil && Date.parse(s.lock.unlockUntil) > now);
}

export type { NudgeAction };
