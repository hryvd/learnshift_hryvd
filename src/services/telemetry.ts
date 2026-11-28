// Error and app-open reports for LearnShift Admin (the private team console).
// Sends only: event kind, app/shell/platform/version, screen path, error message and
// stack. The server strips emails, tokens, IPs and long numbers before storing.
// Never sends answers, messages, grades or screen-time data. Fire-and-forget: a
// failed report never affects the app.
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';

import { HAS_BACKEND_CONFIG, IS_PITCH, IS_TEACHER_APP, SUPABASE_KEY, SUPABASE_URL } from '@/lib/config';

type Report = {
  kind: 'error' | 'session_start';
  ts: string;
  app: 'mobile' | 'student-web' | 'teacher-web';
  shell: 'native' | 'installed' | 'browser';
  platform: 'android' | 'ios' | 'web' | 'windows' | 'other';
  version: string;
  route?: string;
  message?: string;
  stack?: string;
  fatal?: boolean;
};

const ENABLED = HAS_BACKEND_CONFIG && !IS_PITCH;
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';
export const APP_KIND: Report['app'] = IS_TEACHER_APP ? 'teacher-web' : Platform.OS === 'web' ? 'student-web' : 'mobile';

function webShell(): Report['shell'] {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'browser';
  // The Microsoft Store (PWABuilder) package and "Install app" both run standalone.
  return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches
    ? 'installed'
    : 'browser';
}

export const APP_SHELL: Report['shell'] = Platform.OS === 'web' ? webShell() : 'native';

function platformOf(): Report['platform'] {
  if (Platform.OS === 'android' || Platform.OS === 'ios') return Platform.OS;
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)) return 'windows';
  return Platform.OS === 'web' ? 'web' : 'other';
}
const PLATFORM = platformOf();

/**
 * Product token added to every Supabase request (x-client-info), so the admin console can tell
 * the Android/iPhone app, the student website and LearnShift for Teachers apart in API logs.
 */
export const CLIENT_INFO = `supabase-js-${Platform.OS === 'web' ? 'web' : 'react-native'}/2.119.0 learnshift/${APP_KIND}@${APP_VERSION} (${APP_SHELL}; ${PLATFORM})`;

let tokenGetter: () => Promise<string | null> = async () => null;
/** Lets reports carry the signed-in user (set once from the Supabase client). */
export function setTelemetryToken(fn: () => Promise<string | null>) {
  tokenGetter = fn;
}

let routeGetter: () => string | undefined = () => (typeof window !== 'undefined' && window.location ? window.location.pathname : undefined);
export function setTelemetryRoute(fn: () => string | undefined) {
  routeGetter = fn;
}

const queue: Report[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const recent = new Map<string, number>();
let sentThisMinute = 0;
let minuteStart = 0;

function enqueue(r: Report) {
  if (!ENABLED) return;
  const now = Date.now();
  if (now - minuteStart > 60_000) {
    minuteStart = now;
    sentThisMinute = 0;
  }
  if (sentThisMinute >= 20) return;
  sentThisMinute++;
  queue.push(r);
  if (!timer) timer = setTimeout(flush, 2_000);
}

async function flush() {
  timer = null;
  const events = queue.splice(0, 20);
  if (!events.length) return;
  try {
    const token = await tokenGetter().catch(() => null);
    await fetch(`${SUPABASE_URL}/functions/v1/client-report`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token ?? SUPABASE_KEY}`,
      },
      body: JSON.stringify({ events }),
    });
  } catch {
    // Offline or blocked: drop silently. Reports are best-effort.
  }
}

function base(kind: Report['kind']): Report {
  return { kind, ts: new Date().toISOString(), app: APP_KIND, shell: APP_SHELL, platform: PLATFORM, version: APP_VERSION, route: routeGetter() };
}

export function reportError(error: unknown, opts: { fatal?: boolean } = {}) {
  const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error');
  const key = `${e.message}|${(e.stack ?? '').split('\n')[1] ?? ''}`;
  const last = recent.get(key) ?? 0;
  if (Date.now() - last < 60_000) return; // same error within a minute: once is enough
  recent.set(key, Date.now());
  if (recent.size > 50) recent.delete(recent.keys().next().value!);
  enqueue({ ...base('error'), message: `${e.name}: ${e.message}`.slice(0, 500), stack: (e.stack ?? '').slice(0, 4000), fatal: opts.fatal === true });
}

let lastSession = 0;
/** One "app opened" per launch, and again after 30 minutes in the background. */
export function reportSessionStart() {
  const now = Date.now();
  if (now - lastSession < 30 * 60_000) return;
  lastSession = now;
  enqueue(base('session_start'));
}

let installed = false;
/** Global handlers for uncaught errors and promise rejections. Safe to call more than once. */
export function installTelemetry() {
  if (installed || !ENABLED) return;
  installed = true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message, { fatal: false }));
    window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason));
  } else {
    const g = globalThis as unknown as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void } };
    const prev = g.ErrorUtils?.getGlobalHandler();
    g.ErrorUtils?.setGlobalHandler((e, fatal) => {
      reportError(e, { fatal });
      if (fatal) void flush();
      prev?.(e, fatal);
    });
  }
  AppState.addEventListener('change', (s) => {
    if (s === 'active') reportSessionStart();
  });
}
