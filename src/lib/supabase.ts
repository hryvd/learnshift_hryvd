import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { HAS_BACKEND_CONFIG, SUPABASE_KEY, SUPABASE_URL } from './config';
import { credentialStorage } from './credentialStorage';
import { CLIENT_INFO, setTelemetryToken } from '@/services/telemetry';

export const supabase: SupabaseClient = HAS_BACKEND_CONFIG ? createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    // AsyncStorage on native, localStorage on web.
    storage: Platform.OS === 'web' && typeof window === 'undefined' ? undefined : credentialStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  // Names the app in API logs for LearnShift Admin (mobile / student web / teacher app).
  global: { headers: { 'X-Client-Info': CLIENT_INFO } },
}) : new Proxy({} as SupabaseClient, {
  get() { throw new Error('Account services are not configured in this build.'); },
});

if (HAS_BACKEND_CONFIG) {
  setTelemetryToken(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null);
}

// Refresh the session only while the app is in the foreground.
if (HAS_BACKEND_CONFIG && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

/** Turns Supabase / PostgREST / function errors into one short sentence. */
export function errorText(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (!e) return fallback;
  const msg = typeof e === 'string' ? e : ((e as { message?: string }).message ?? '');
  if (/network|fetch|Failed to fetch|timeout/i.test(msg)) return 'No connection. Check your internet and try again.';
  if (/Invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  if (/already registered/i.test(msg)) return 'That email already has an account. Sign in instead.';
  if (/same password|different from the old password/i.test(msg)) return 'Choose a password that is different from your current one.';
  if (/reauthenticat|recent login|nonce/i.test(msg)) return 'For security, sign out and sign back in, then change your password.';
  if (/Password should be|weak password/i.test(msg)) return 'Use at least 8 characters for the password.';
  if (/valid email|invalid format/i.test(msg)) return 'Check the email address.';
  if (/rate limit|Too many/i.test(msg)) return msg.includes('Too many') ? msg : 'Too many tries. Wait a minute.';
  if (/grade_check/i.test(msg)) return 'That grade is not supported yet. Choose a grade from 1 to 10.';
  // Raw database errors are not for people: never show SQL wording.
  if (/violates|constraint|relation "|duplicate key|syntax error|permission denied/i.test(msg)) return fallback;
  return msg && msg.length < 140 ? msg : fallback;
}

/** Reads the `{ error }` body an edge function returned with a non-2xx status. */
export async function functionError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response })?.context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = await ctx.json();
      if (body?.error) return String(body.error);
    } catch {
      // fall through
    }
  }
  return errorText(error);
}
