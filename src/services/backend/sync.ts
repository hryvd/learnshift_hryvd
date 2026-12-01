/**
 * Student sync engine.
 *
 * The app keeps working from its local store (so it works offline); this
 * module pushes local changes up (dirty flags + outbox, retried until they
 * land) and pulls server state down on start, on foreground, and whenever a
 * realtime event says a guardian changed something.
 */
import { AppState } from 'react-native';

import type { NudgeEntry } from '@/data/seed';
import type { SubjectId } from '@/data/localQuestions';
import { SKILLS, type SkillId } from '@/data/skills';
import en from '@/i18n/en';
import fil from '@/i18n/fil';
import { clampBedtimeStart } from '@/lib/bedtime';
import { displayedCoins } from '@/lib/rewards';
import { supabase } from '@/lib/supabase';
import type { ClassModule, ModuleFlashcard, ModuleQuestion } from '@/services/ai/moduleGenerator';
import type { ArmStats } from '@/services/types';
import {
  PRIOR_MASTERY,
  todayKey,
  useAppStore,
  type AccountRequest,
  type BedtimeDays,
  type OutboxOp,
  type TimeRequest,
  type UsageDay,
} from '@/store/useAppStore';
import { refreshProfile } from '@/store/useAuth';
import { useSession } from '@/store/useSession';

const DAY_MS = 24 * 3600 * 1000;
const isoDay = (offsetDays: number) => todayKey(new Date(Date.now() - offsetDays * DAY_MS));

type Listener = () => void;
const afterPull = new Set<Listener>();
/** Called after every successful pull (the native monitor re-reads its config). */
export function onPulled(fn: Listener) {
  afterPull.add(fn);
  return () => afterPull.delete(fn);
}

// ── Pull ─────────────────────────────────────────────────────────────────

export async function pullStudent(userId: string) {
  const [
    prog,
    mastery,
    daily,
    settings,
    controls,
    links,
    classes,
    nudges,
    requests,
    accountReqs,
    usage,
    attempts,
    profile,
    learnMin,
  ] = await Promise.all([
    supabase.from('progress').select('*').eq('student_id', userId).maybeSingle(),
    supabase.from('mastery').select('skill_id, p').eq('student_id', userId),
    supabase
      .from('mastery_daily')
      .select('day, skill_id, p')
      .eq('student_id', userId)
      .gte('day', isoDay(42))
      .order('day'),
    supabase.from('student_settings').select('*').eq('student_id', userId).maybeSingle(),
    supabase.from('guardian_controls').select('*').eq('student_id', userId).maybeSingle(),
    supabase
      .from('guardian_links')
      .select('guardian_id, profiles!guardian_links_guardian_id_fkey(display_name)')
      .eq('student_id', userId),
    supabase.from('class_members').select('classes(id, name, grade)').eq('student_id', userId),
    supabase.from('nudge_events').select('*').eq('student_id', userId).order('at', { ascending: false }).limit(60),
    supabase
      .from('time_requests')
      .select('*')
      .eq('student_id', userId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('account_requests')
      .select('*')
      .eq('student_id', userId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('usage_daily').select('*').eq('student_id', userId).gte('day', isoDay(13)).order('day'),
    supabase
      .from('attempts')
      .select('created_at')
      .eq('student_id', userId)
      .gte('created_at', new Date(Date.now() - 154 * DAY_MS).toISOString())
      .limit(5000),
    supabase.from('profiles').select('display_name, lang, grade').eq('id', userId).maybeSingle(),
    // Study minutes for the whole 22-week learning heatmap (the usage pull above keeps only 14 days).
    supabase
      .from('usage_daily')
      .select('day, learning_min')
      .eq('student_id', userId)
      .gte('day', isoDay(153))
      .gt('learning_min', 0),
  ]);
  const firstError = [prog, mastery, daily, settings, controls, links, classes, nudges, requests, usage, attempts].find(
    (r) => r.error,
  )?.error;
  if (firstError) throw firstError;

  const s = useAppStore.getState();
  const dirty = s.dirty;
  const patch: Partial<ReturnType<typeof useAppStore.getState>> = { lastSync: new Date().toISOString() };

  if (profile.data) patch.studentName = profile.data.display_name;

  // Coins are server-derived from reward_events; always adopt server confirmed balance.
  if (prog.data) {
    patch.coinsConfirmed = prog.data.coins;
    patch.coins = displayedCoins(prog.data.coins, s.pendingRewards);
  }

  if (prog.data && !dirty.progress) {
    const p = prog.data;
    patch.answers = p.answers;
    patch.built = p.built?.length ? p.built : ['bahay'];
    patch.offline = p.offline ?? [];
    patch.feed = { ...s.feed, saved: p.saved ?? [] };
    patch.onboarded = p.onboarded;
    if (p.stats && Object.keys(p.stats).length) patch.stats = p.stats as ArmStats;
  }

  if (mastery.data) {
    const m = { ...PRIOR_MASTERY, ...s.mastery };
    for (const r of mastery.data) if (!dirty.mastery.includes(r.skill_id)) m[r.skill_id as SkillId] = r.p;
    patch.mastery = m;
  }

  if (daily.data) {
    // Weekly points, oldest first, from the daily snapshots (excluding today).
    const history = Object.fromEntries(SKILLS.map((k) => [k.id, [] as number[]])) as Record<SkillId, number[]>;
    for (const k of SKILLS) {
      const rows = daily.data.filter((r) => r.skill_id === k.id && r.day !== todayKey());
      for (let w = 5; w >= 1; w--) {
        const cutoff = isoDay(w * 7);
        const last = [...rows].reverse().find((r) => r.day <= cutoff);
        if (last) history[k.id].push(last.p);
      }
    }
    patch.history = history;
  }

  if (settings.data && !dirty.settings) {
    const st = settings.data;
    patch.bedtime = { start: clampBedtimeStart(st.bedtime_start), end: st.bedtime_end };
    patch.bedtimeDays = st.bedtime_days as BedtimeDays;
    patch.paused = st.paused;
    patch.guardian = { ...(patch.guardian ?? s.guardian), limitStyle: st.limit_style };
  }

  // Item 2: Personalization sync + one-time upgrade carry-over.
  if (!dirty.personalization) {
    let needsCarryOverPush = false;
    if (profile.data?.grade != null && profile.data.grade >= 1 && profile.data.grade <= 12) {
      patch.learningGrade = profile.data.grade;
    } else if (profile.data && profile.data.grade == null && s.learningGrade >= 1 && s.learningGrade <= 12) {
      needsCarryOverPush = true;
    }
    if (settings.data) {
      if (settings.data.learning_subject != null) {
        patch.learningSubject = settings.data.learning_subject as SubjectId | 'mixed';
      } else {
        // Carry over existing local subject selection on first pull after upgrade.
        needsCarryOverPush = true;
      }
    }
    if (needsCarryOverPush) {
      patch.dirty = { ...(patch.dirty ?? dirty), personalization: true };
    }
  }

  const guardians = (links.data ?? []).map((l) => ({
    id: l.guardian_id as string,
    name: ((l.profiles as unknown as { display_name: string } | null)?.display_name ?? '').split(' ')[0],
  }));
  patch.guardians = guardians;
  patch.guardian = {
    ...(patch.guardian ?? s.guardian),
    name: guardians[0]?.name ?? '',
    linked: guardians.length > 0,
    lockEnabled: !!controls.data?.lock_enabled && guardians.length > 0,
    lockNow: !!controls.data?.lock_now && guardians.length > 0,
    lateNightAlerts: controls.data?.late_alerts ?? true,
    socialEnabled: controls.data?.social_enabled ?? true,
    chatEnabled: (controls.data?.social_enabled ?? true) && (controls.data?.chat_enabled ?? true),
  };
  patch.limits = {
    scroll: controls.data?.scroll_limit ?? null,
    games: controls.data?.games_limit ?? null,
    breakIntervalSec: guardians.length > 0 ? (controls.data?.break_interval_sec ?? null) : null,
  };
  if (controls.data)
    patch.lock = {
      start: controls.data.lock_start,
      end: controls.data.lock_end,
      unlockUntil: controls.data.unlock_until,
    };

  const joinedClasses = (classes.data ?? [])
    .map((c) => c.classes as unknown as { id: string; name: string; grade: number } | null)
    .filter((c): c is { id: string; name: string; grade: number } => !!c);
  patch.classes = joinedClasses;

  if (joinedClasses.length > 0) {
    const { data: modRows } = await supabase
      .from('class_modules')
      .select(
        'id, class_id, title, subject, source_name, summary, flashcards, questions, published, created_at, quiz_id, quiz_version, assigned_at, share_source, source_id',
      )
      .in(
        'class_id',
        joinedClasses.map((c) => c.id),
      )
      .eq('published', true)
      .order('created_at', { ascending: false })
      .limit(30);
    if (modRows) {
      patch.classModules = modRows.map((m): ClassModule => ({
        id: m.id,
        classId: m.class_id,
        title: m.title,
        subject: m.subject,
        sourceName: m.source_name,
        summary: m.summary ?? '',
        flashcards: (m.flashcards ?? []) as ModuleFlashcard[],
        questions: (m.questions ?? []) as ModuleQuestion[],
        published: !!m.published,
        createdAt: m.created_at,
        quizId: m.quiz_id ?? null,
        quizVersion: m.quiz_version ?? null,
        assignedAt: m.assigned_at ?? null,
        shareSource: !!m.share_source,
        sourceId: m.source_id ?? null,
      }));
    }
  } else {
    patch.classModules = [];
  }

  if (nudges.data) {
    const server: NudgeEntry[] = nudges.data.map((n) => ({
      id: n.client_id,
      at: n.at,
      level: n.level,
      reasons: n.reasons ?? [],
      response: n.response,
    }));
    const local = s.nudges.filter((n) => dirty.nudges.includes(n.id) && !server.some((x) => x.id === n.id));
    patch.nudges = [...local, ...server.filter((x) => !local.some((l) => l.id === x.id))]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 60);
  }

  if (requests.data)
    patch.requests = requests.data.map((r): TimeRequest => ({
      id: r.id,
      at: r.created_at,
      minutes: r.minutes,
      status: r.status,
    }));

  if (accountReqs.data)
    patch.accountRequests = accountReqs.data.map((r): AccountRequest => ({
      id: r.id,
      at: r.created_at,
      kind: r.kind,
      status: r.status,
      targetId: r.target_id ?? null,
    }));

  if (usage.data) {
    const server: UsageDay[] = usage.data.map((u) => ({
      day: u.day,
      total: u.total_min,
      video: u.video_min,
      social: u.social_min,
      games: u.games_min,
      late: u.late_min,
      offAt: u.off_at,
      breaks: u.breaks,
      learning: u.learning_min,
      sessions: u.sessions,
      unlocks: u.unlocks,
    }));
    // Keep today's higher local break/learning counts until the server reflects them.
    const todayStr = todayKey();
    const today = s.usage.find((u) => u.day === todayStr);
    const localTodayBreaks = Math.max(today?.breaks ?? 0, s.breaksDay === todayStr ? s.breaksToday : 0);
    const localTodayLearning = today?.learning ?? 0;
    const serverToday = server.find((u) => u.day === todayStr);
    patch.usage = server.map((u) =>
      u.day === todayStr
        ? {
            ...u,
            breaks: Math.max(u.breaks, localTodayBreaks),
            learning: Math.max(u.learning, localTodayLearning),
          }
        : u,
    );
    if (!serverToday && (today || localTodayBreaks > 0)) {
      patch.usage.push(
        today ?? {
          day: todayStr,
          total: 0,
          video: 0,
          social: 0,
          games: 0,
          late: 0,
          offAt: null,
          breaks: localTodayBreaks,
          learning: localTodayLearning,
          sessions: 0,
          unlocks: 0,
        },
      );
    }
    const t = patch.usage.find((u) => u.day === todayStr);
    patch.breaksToday = Math.max(t?.breaks ?? 0, localTodayBreaks);
    patch.breaksDay = todayStr;
    if (localTodayBreaks > (serverToday?.breaks ?? 0)) {
      patch.dirty = { ...dirty, usageToday: true };
    }
  }

  if (attempts.data) {
    const days: Record<string, number> = {};
    for (const a of attempts.data) {
      const d = todayKey(new Date(a.created_at));
      days[d] = (days[d] ?? 0) + 1;
    }
    // Answers still in the outbox count too.
    for (const o of s.outbox)
      if (o.kind === 'attempt') {
        const d = todayKey(new Date(o.row.created_at));
        days[d] = (days[d] ?? 0) + 1;
      }
    patch.learnDays = days;
  }

  if (learnMin.data) {
    const minutes: Record<string, number> = {};
    for (const r of learnMin.data) minutes[r.day] = r.learning_min;
    patch.learnMinutes = minutes;
  }

  useAppStore.getState().hydrate(patch);
  afterPull.forEach((f) => f());
}

// ── Push ─────────────────────────────────────────────────────────────────

let flushing = false;
let flushPending = false;

export async function flushStudent(userId: string) {
  if (flushing) {
    flushPending = true;
    return;
  }
  flushing = true;
  try {
    const s = useAppStore.getState();
    const { dirty, outbox } = s;
    const now = new Date().toISOString();

    if (dirty.progress) {
      const { error } = await supabase
        .from('progress')
        .update({
          answers: s.answers,
          breaks_total: s.usage.reduce((a, u) => a + u.breaks, 0),
          built: s.built,
          stats: s.stats,
          offline: s.offline,
          saved: s.feed.saved,
          onboarded: s.onboarded,
          updated_at: now,
        })
        .eq('student_id', userId);
      if (error) throw error;
      useAppStore.getState().clean({ progress: false });
    }

    if (dirty.settings) {
      const { error } = await supabase.from('student_settings').upsert({
        student_id: userId,
        bedtime_start: s.bedtime.start,
        bedtime_end: s.bedtime.end,
        bedtime_days: s.bedtimeDays,
        limit_style: s.guardian.limitStyle,
        paused: s.paused,
        updated_at: now,
      });
      if (error) throw error;
      useAppStore.getState().clean({ settings: false });
    }

    if (dirty.personalization) {
      const [{ error: gErr }, { error: sErr }] = await Promise.all([
        supabase.from('profiles').update({ grade: s.learningGrade }).eq('id', userId),
        supabase.from('student_settings').upsert({
          student_id: userId,
          learning_subject: s.learningSubject,
          updated_at: now,
        }),
      ]);
      if (gErr) throw gErr;
      if (sErr) throw sErr;
      useAppStore.getState().clean({ personalization: false });
      refreshProfile().catch(() => {});
    }

    if (dirty.mastery.length) {
      const skills = [...dirty.mastery];
      const rows = skills.map((k) => ({ student_id: userId, skill_id: k, p: s.mastery[k], updated_at: now }));
      const { error } = await supabase.from('mastery').upsert(rows);
      if (error) throw error;
      const day = todayKey();
      const { error: e2 } = await supabase
        .from('mastery_daily')
        .upsert(skills.map((k) => ({ student_id: userId, day, skill_id: k, p: s.mastery[k] })));
      if (e2) throw e2;
      useAppStore.getState().clean({ mastery: skills });
    }

    if (dirty.nudges.length) {
      const ids = [...dirty.nudges];
      const rows = s.nudges
        .filter((n) => ids.includes(n.id))
        .map((n) => ({
          student_id: userId,
          client_id: n.id,
          at: n.at,
          level: n.level,
          reasons: n.reasons,
          response: n.response,
          source: 'app',
        }));
      if (rows.length) {
        const { error } = await supabase.from('nudge_events').upsert(rows, { onConflict: 'student_id,client_id' });
        if (error) throw error;
      }
      useAppStore.getState().clean({ nudges: ids });
    }

    if (dirty.usageToday) {
      const today = s.usage.find((u) => u.day === todayKey());
      if (today) {
        const { error } = await supabase
          .from('usage_daily')
          .upsert(
            { student_id: userId, day: today.day, breaks: today.breaks, learning_min: today.learning, updated_at: now },
            { onConflict: 'student_id,day' },
          );
        if (error) throw error;
      }
      useAppStore.getState().clean({ usageToday: false });
    }

    if (outbox.length) {
      const batch = outbox.slice(0, 100);
      const settled: OutboxOp[] = [];
      const attempts = batch.filter((o) => o.kind === 'attempt');
      if (attempts.length) {
        const { error } = await supabase.from('attempts').upsert(
          attempts.map((o) => o.row),
          { onConflict: 'student_id,client_id', ignoreDuplicates: true },
        );
        if (error) throw error;
        settled.push(...attempts);
      }
      const flags = batch.filter((o) => o.kind === 'flag');
      if (flags.length) {
        const { error } = await supabase.from('tutor_answers').insert(
          flags.map((o) => ({
            ...o.row,
            source: 'bank',
            status: 'needs_review',
          })),
        );
        if (error) throw error;
        settled.push(...flags);
      }
      // Flush rewards AFTER attempts so quiz/overlay evidence lands first.
      const rewards = batch.filter((o): o is Extract<OutboxOp, { kind: 'reward' }> => o.kind === 'reward');
      const retryUpdates = new Map<OutboxOp, number>();
      for (const r of rewards) {
        const { data, error } = await supabase.rpc('claim_reward', {
          p_key: r.row.key,
          p_kind: r.row.kind,
          p_ref: r.row.ref,
          p_meta: r.row.meta,
        });
        if (error) {
          // Authorization/validation errors won't recover on retry; drop after logging.
          const code = (error as { code?: string }).code ?? '';
          if (code === '42501' || code === '22023') {
            console.warn('[rewards] dropping invalid reward claim:', r.row.key, error.message);
            useAppStore.getState().settleReward(r.row.key, { status: 'dropped' });
            settled.push(r);
          }
          continue;
        }
        const res = data as { status?: string; amount?: number; coins?: number } | null;
        if (res?.status === 'applied' || res?.status === 'duplicate') {
          useAppStore.getState().settleReward(r.row.key, { status: res.status, coins: res.coins });
          settled.push(r);
        } else if (res?.status === 'capped') {
          const { showCapToast } = useAppStore.getState().settleReward(r.row.key, {
            status: 'capped',
            coins: res.coins,
          });
          if (showCapToast) {
            const lang = useAppStore.getState().lang;
            useSession.getState().showToast((lang === 'fil' ? fil : en).rewards.capReached);
          }
          settled.push(r);
        } else if (res?.status === 'pending_evidence') {
          const nextTries = (r.tries ?? 0) + 1;
          if (nextTries >= 5) {
            console.warn('[rewards] dropping reward after 5 pending_evidence retries:', r.row.key);
            useAppStore.getState().settleReward(r.row.key, { status: 'dropped' });
            settled.push(r);
          } else {
            retryUpdates.set(r, nextTries);
          }
        }
      }
      if (settled.length) useAppStore.getState().clean({ outbox: settled });
      if (retryUpdates.size) {
        const curOutbox = useAppStore.getState().outbox;
        useAppStore.getState().hydrate({
          outbox: curOutbox.map((o) =>
            retryUpdates.has(o) && o.kind === 'reward' ? { ...o, tries: retryUpdates.get(o)! } : o,
          ),
        });
      }
    }
  } finally {
    flushing = false;
    if (flushPending) {
      flushPending = false;
      if (hasPending()) flushStudent(userId).catch(() => {});
    }
  }
}

export function hasPending() {
  const { dirty, outbox } = useAppStore.getState();
  return (
    dirty.progress ||
    dirty.settings ||
    dirty.personalization ||
    dirty.usageToday ||
    dirty.mastery.length > 0 ||
    dirty.nudges.length > 0 ||
    outbox.length > 0
  );
}

// ── Lifecycle ────────────────────────────────────────────────────────────

/** Starts syncing for a signed-in student. Returns a stop function. */
export function startStudentSync(userId: string): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const pushSoon = (ms = 400) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (!stopped && hasPending()) flushStudent(userId).catch(() => {});
    }, ms);
  };

  const pull = () =>
    pullStudent(userId).catch(() => {
      // Offline: keep the local copy; the interval retries.
    });

  // Push first so a pull never overwrites unsent local changes.
  flushStudent(userId)
    .catch(() => {})
    .finally(pull);

  const unsubStore = useAppStore.subscribe((state, prev) => {
    if (state.dirty !== prev.dirty || state.outbox !== prev.outbox) pushSoon();
  });

  // Push pending writes every 30 s; pull guardian/teacher changes every 60 s in
  // case a realtime event was missed (phones often drop the socket).
  let ticks = 0;
  const interval = setInterval(() => {
    if (AppState.currentState !== 'active') return;
    ticks += 1;
    if (hasPending()) flushStudent(userId).catch(() => {});
    else if (ticks % 2 === 0) pull();
  }, 30_000);

  let hiddenAt: number | null = null;
  const appState = AppState.addEventListener('change', (st) => {
    if (st !== 'active') {
      hiddenAt ??= Date.now();
      return;
    }
    // A long sleep usually kills the realtime socket: rebuild the channel.
    if (hiddenAt != null && Date.now() - hiddenAt > 5_000) {
      supabase.removeChannel(channel);
      channel = subscribe();
    }
    hiddenAt = null;
    flushStudent(userId)
      .catch(() => {})
      .finally(pull);
  });

  const subscribe = () =>
    supabase
      .channel(`student-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guardian_controls', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'student_settings', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'time_requests', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'account_requests', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guardian_links', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'class_members', filter: `student_id=eq.${userId}` },
        pull,
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'class_modules' }, pull)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'usage_daily', filter: `student_id=eq.${userId}` },
        pull,
      )
      .subscribe();
  let channel = subscribe();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    clearInterval(interval);
    unsubStore();
    appState.remove();
    supabase.removeChannel(channel);
  };
}
