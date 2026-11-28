// LearnShift Admin: log sanitizing, app attribution, classification and grouping.
// Plain TypeScript with erasable syntax only, so the same file runs in the Deno
// edge functions and under `node --test` (Node 24 strips types natively).

export type Severity = 'debug' | 'info' | 'warning' | 'error' | 'critical';
export type IssueSeverity = 'low' | 'medium' | 'high' | 'critical';
export type App =
  | 'android'
  | 'ios'
  | 'web'
  | 'teacher-web'
  | 'student-web'
  | 'mobile'
  | 'server'
  | 'script'
  | 'unknown';

export type LogRow = {
  id: string;
  timestamp: string; // ISO or ClickHouse "YYYY-MM-DDTHH:MM:SS.ffffff" (UTC)
  source: string;
  severity_text?: string | null;
  event_message?: string | null;
  attrs: Record<string, string | undefined>;
};

export type Classified = {
  severity: Severity;
  app: App;
  env: 'production' | 'test';
  status: number | null;
  method: string | null;
  path: string | null;
  message: string;
  userId: string | null;
  requestId: string | null;
  attrs: Record<string, string>;
  issue: null | {
    fingerprint: string;
    title: string;
    category: string;
    feature: string | null;
    severity: IssueSeverity;
    nextStep: string;
    hypothesis: string | null;
  };
  auth: null | {
    action: string;
    outcome: 'success' | 'failure';
    errorCode: string | null;
    grantType: string | null;
    ipMasked: string | null;
  };
};

// ── Redaction ────────────────────────────────────────────────────────────

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SECRET_KEYS = /\b(sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}|sbp_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const IPV4 = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\b/g;
const KV_SECRET = /("?(?:password|passwd|pass|token|access_token|refresh_token|secret|apikey|api_key|authorization|otp|code|nonce)"?\s*[:=]\s*)("[^"]*"|[^\s,&}]+)/gi;
const LONG_DIGITS = /\b\d{9,}\b/g;

/** Removes credentials and personal data from free text. Idempotent. */
export function sanitize(input: string | null | undefined, max = 600): string {
  if (!input) return '';
  let s = String(input);
  s = s.replace(JWT, '[jwt]');
  s = s.replace(SECRET_KEYS, '[key]');
  s = s.replace(BEARER, '$1 [redacted]');
  s = s.replace(KV_SECRET, '$1[redacted]');
  s = s.replace(EMAIL, (_m, a: string, d: string) => `${a}•••@${d}`);
  s = s.replace(IPV4, '$1.$2.$3.0');
  s = s.replace(LONG_DIGITS, '[number]');
  if (s.length > max) s = s.slice(0, max - 1) + '…';
  return s;
}

/** Path without query values, ids or numbers, for grouping. */
export function normalizePath(path: string | null | undefined): string | null {
  if (!path) return null;
  const [p, q] = String(path).split('?');
  const base = p
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
  if (!q) return base;
  const keys = q
    .split('&')
    .map((kv) => kv.split('=')[0])
    .filter((k) => k && !/^(apikey|token|access_token)$/i.test(k));
  return keys.length ? `${base}?${[...new Set(keys)].sort().join('&')}` : base;
}

/** Message shape for grouping: ids, numbers, quoted values removed. */
export function normalizeMessage(msg: string): string {
  return sanitize(msg, 400)
    .replace(/\S•••@\S+/g, ':email')
    .replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.0\b/g, ':ip')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/'[^']{0,80}'/g, "'…'")
    .replace(/\b\d+(\.\d+)?\b/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function maskIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + '::';
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  return m ? `${m[1]}.${m[2]}.${m[3]}.0` : null;
}

/** FNV-1a 64-bit as hex: stable across Deno and Node, no crypto import. */
export function hash(s: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

export const fingerprintOf = (...parts: (string | number | null | undefined)[]) =>
  hash(parts.map((p) => (p == null ? '' : String(p))).join('|'));

// ── App attribution ──────────────────────────────────────────────────────

/**
 * Which client sent a request. The LearnShift apps add a product token to
 * x-client-info (e.g. "supabase-js-web/2.119.0 learnshift/teacher-web@1.0.0 (installed)");
 * older builds are classified from the user agent only.
 */
export function classifyApp(ua?: string | null, clientInfo?: string | null): App {
  const ci = (clientInfo ?? '').toLowerCase();
  const m = ci.match(/learnshift\/(mobile|teacher-web|student-web)/);
  if (m) {
    if (m[1] === 'mobile') {
      if (/android/.test(ci)) return 'android';
      if (/ios/.test(ci)) return 'ios';
      return 'mobile';
    }
    return m[1] as App;
  }
  if (/runtime=node/.test(ci)) return 'script';
  const u = (ua ?? '').toLowerCase();
  if (!u) return 'unknown';
  if (u.includes('supabaseedgeruntime') || u.startsWith('deno/')) return 'server';
  if (u.startsWith('okhttp') || u.includes('dalvik')) return 'android';
  if (u.startsWith('expo/') || u.includes('cfnetwork') || u.includes('darwin/')) return 'ios';
  if (u === 'node' || u.startsWith('node-fetch') || u.startsWith('undici') || u.includes('supabase-infra') || u.startsWith('curl/')) return 'script';
  if (u.startsWith('mozilla/')) return 'web';
  return 'unknown';
}

/** Shell reported by the client token: native app, installed PWA (Store) or browser. */
export function shellOf(clientInfo?: string | null): 'native' | 'installed' | 'browser' | 'unknown' {
  const m = (clientInfo ?? '').toLowerCase().match(/learnshift\/[a-z-]+@[^\s]*\s*\((native|installed|browser)/);
  return (m?.[1] as 'native' | 'installed' | 'browser') ?? 'unknown';
}

// ── Feature mapping ──────────────────────────────────────────────────────

const FEATURE_BY_TABLE: Record<string, string> = {
  attempts: 'Practice questions',
  mastery: 'Mastery',
  mastery_daily: 'Mastery',
  tutor_answers: 'AI tutor',
  messages: 'Barkada chat',
  conversations: 'Barkada chat',
  friendships: 'Friends',
  friend_codes: 'Friends',
  archipelagos: 'Kapuluan',
  archipelago_members: 'Kapuluan',
  sagwan_nudges: 'Kapuluan',
  classes: 'Classes',
  class_members: 'Classes',
  class_modules: 'Lesson modules',
  quiz_drafts: 'Quiz studio',
  module_sources: 'Lesson uploads',
  usage_daily: 'Screen-time sync',
  app_usage: 'Screen-time sync',
  live_status: 'Screen-time sync',
  nudge_events: 'Learning-break nudges',
  time_requests: 'Extra-time requests',
  guardian_links: 'Guardian linking',
  link_codes: 'Guardian linking',
  guardian_controls: 'Guardian controls',
  student_settings: 'Student settings',
  profiles: 'Accounts',
  progress: 'Rewards',
  reward_events: 'Rewards',
  push_tokens: 'Push notifications',
  account_requests: 'Account requests',
};
const FEATURE_BY_RPC: Record<string, string> = {
  link_student: 'Guardian linking',
  my_link_code: 'Guardian linking',
  join_class: 'Classes',
  decide_request: 'Extra-time requests',
  claim_reward: 'Rewards',
  assign_quiz: 'Quiz studio',
  send_message: 'Barkada chat',
  open_dm_conversation: 'Barkada chat',
  send_friend_request: 'Friends',
  send_friend_request_by_code: 'Friends',
  respond_friend_request: 'Friends',
  create_archipelago: 'Kapuluan',
  invite_to_archipelago: 'Kapuluan',
  respond_archipelago_invite: 'Kapuluan',
  create_device_token: 'Screen-time monitor',
  decide_account_request: 'Account requests',
};
const FEATURE_BY_FUNCTION: Record<string, string> = {
  tutor: 'AI tutor',
  'generate-module': 'Quiz studio',
  ingest: 'Screen-time monitor',
  notify: 'Push notifications',
  'delete-account': 'Account deletion',
  'source-signed-url': 'Lesson uploads',
  'client-report': 'Admin telemetry',
  'ops-ingest': 'Admin telemetry',
  'admin-invite': 'Admin console',
  'admin-logs': 'Admin console',
};

export function featureOfPath(path: string | null): string | null {
  if (!path) return null;
  const rpc = path.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i);
  if (rpc) return FEATURE_BY_RPC[rpc[1]] ?? `RPC ${rpc[1]}`;
  const rest = path.match(/\/rest\/v1\/([a-z0-9_]+)/i);
  if (rest) return FEATURE_BY_TABLE[rest[1]] ?? `Table ${rest[1]}`;
  const fn = path.match(/\/functions\/v1\/([a-z0-9_-]+)/i);
  if (fn) return FEATURE_BY_FUNCTION[fn[1]] ?? `Function ${fn[1]}`;
  if (path.startsWith('/auth/')) return 'Sign-in';
  if (path.startsWith('/storage/')) return 'File storage';
  if (path.startsWith('/realtime/')) return 'Realtime';
  return null;
}

export function featureOfMessage(msg: string): string | null {
  const t = msg.match(/(?:table|relation) "?([a-z_]+)"?/i);
  if (t && FEATURE_BY_TABLE[t[1]]) return FEATURE_BY_TABLE[t[1]];
  return null;
}

// ── Classification ───────────────────────────────────────────────────────

const toInt = (v?: string | null) => {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : null;
};

const sevFromText = (t?: string | null): Severity => {
  const s = (t ?? '').toUpperCase();
  if (s === 'PANIC' || s === 'FATAL' || s === 'CRITICAL') return 'critical';
  if (s === 'ERROR') return 'error';
  if (s === 'WARNING' || s === 'WARN') return 'warning';
  if (s === 'DEBUG') return 'debug';
  return 'info';
};

const sevFromStatus = (status: number | null): Severity =>
  status == null ? 'info' : status >= 500 ? 'error' : status >= 400 ? 'warning' : 'info';

const fnFile = (name: string) => `supabase/functions/${name}/index.ts`;

function parseJsonMessage(m: string | null | undefined): Record<string, unknown> | null {
  if (!m || m[0] !== '{') return null;
  try {
    return JSON.parse(m) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Turns one raw log row into a stored, sanitized event and (maybe) an issue signal. */
export function classify(row: LogRow): Classified {
  const a = row.attrs;
  const ci = a['request.headers.x_client_info'] ?? a['req.headers.x_client_info'];
  const ua = a['request.headers.user_agent'] ?? a['req.headers.user_agent'];
  let app = classifyApp(ua, ci);
  const env: 'production' | 'test' = app === 'script' ? 'test' : 'production';
  const status = toInt(a['response.status_code'] ?? a['status'] ?? a['res.statusCode'] ?? a['error.statusCode']);
  const method = a['request.method'] ?? a['method'] ?? a['req.method'] ?? null;
  const rawPath = a['request.path'] ?? a['request.pathname'] ?? a['path'] ?? a['req.url'] ?? null;
  const path = normalizePath(rawPath);
  const userId = a['request.sb.auth_user'] ?? a['auth_event.actor_id'] ?? a['request.sb.jwt.authorization.payload.subject'] ?? null;
  const requestId = a['request_id'] ?? a['sbReqId'] ?? a['reqId'] ?? null;
  const json = parseJsonMessage(row.event_message);
  let message = sanitize(
    (json?.error as string) ?? (json?.msg as string) ?? a['error.message'] ?? a['msg'] ?? row.event_message ?? '',
  );
  let severity: Severity = row.severity_text ? sevFromText(row.severity_text) : sevFromStatus(status);
  const out: Classified = {
    severity,
    app,
    env,
    status,
    method,
    path,
    message,
    userId: userId && /^[0-9a-f-]{36}$/i.test(userId) ? userId : null,
    requestId,
    attrs: {},
    issue: null,
    auth: null,
  };
  const keep = (k: string, v?: string | null) => {
    if (v != null && v !== '') out.attrs[k] = sanitize(v, 300);
  };

  switch (row.source) {
    case 'edge_logs': {
      severity = sevFromStatus(status);
      out.severity = severity;
      out.message = `${method ?? ''} ${path ?? ''} → ${status ?? '?'}`.trim();
      keep('error_code', a['response.headers.sb_error_code']);
      keep('country', a['request.cf.country']);
      keep('client', ci);
      if (status == null || env === 'test') break;
      const feature = featureOfPath(path);
      if (status >= 500) {
        out.issue = issue('api-5xx', `Server error on ${path}`, 'high', feature, path, row.source,
          `Open Logs → source "API gateway", search "${path}", and match the request id to Postgres or function logs at the same second. If it is an RPC, read its definition in supabase/migrations and re-run it in local staging with the same role.`,
          'Hypothesis: an unhandled database error or timeout inside this endpoint.');
      } else if (status === 429) {
        out.issue = issue('rate-limit', `Requests rate-limited on ${path}`, 'medium', feature, path, row.source,
          'Check whether one user or many hit the limit (Users → sign-ins, Logs by request time). Compare with the limit in the RPC (private.rate_log / rate_take) or Auth rate-limit settings.',
          'Hypothesis: a client retry loop or a limit set too low for real classroom bursts.');
      } else if (status === 400 && /\/rpc\//.test(path ?? '')) {
        out.issue = issue('rpc-400', `App sent a rejected request to ${path}`, 'medium', feature, path, row.source,
          'Find the matching Postgres error in Logs at the same timestamp to see which check failed, then compare the client call in src/services/backend/api.ts with the RPC signature.',
          'Hypothesis: a client/server contract mismatch after an app or migration change.');
      } else if (status === 403 && path && /\/rest\/v1\//.test(path)) {
        out.issue = issue('rls-403', `Permission denied on ${path}`, 'low', feature, path, row.source,
          'Look up the RLS policy for this table in supabase/migrations and check which role made the call (Logs → evidence app/role). Expected for blocked cross-role reads; a problem only if a legitimate screen fails.',
          'Hypothesis: a screen queries a table its role is not allowed to read.');
      }
      break;
    }
    case 'function_edge_logs': {
      const fn = (rawPath ?? '').match(/\/functions\/v1\/([a-z0-9_-]+)/i)?.[1] ?? a['function_id'] ?? 'unknown';
      severity = sevFromStatus(status);
      out.severity = severity;
      out.message = `${method ?? ''} /functions/v1/${fn} → ${status ?? '?'} (${a['execution_time_ms'] ?? '?'} ms)`;
      keep('function', fn);
      keep('execution_time_ms', a['execution_time_ms']);
      keep('client', ci);
      if (env === 'test' || status == null) break;
      if (status >= 500) {
        out.issue = issue('function-5xx', `Edge Function "${fn}" failed`, 'high', FEATURE_BY_FUNCTION[fn] ?? `Function ${fn}`, fn, row.source,
          `Open Logs → source "Function console" for "${fn}" around the last-seen time to read the console.error output, then read ${fnFile(fn)}. Re-run locally with \`supabase functions serve ${fn}\` using the same input shape.`,
          'Hypothesis: an upstream API (e.g. Gemini or Expo push) or a database call threw and the function returned 500.');
      } else if (status === 546 || Number(a['execution_time_ms'] ?? 0) > 140000) {
        out.issue = issue('function-timeout', `Edge Function "${fn}" hit a resource or time limit`, 'high', FEATURE_BY_FUNCTION[fn] ?? `Function ${fn}`, fn, row.source,
          `Check execution time and memory for "${fn}" in Logs; free-tier functions have a wall-clock limit. Look for large inputs (lesson files) in ${fnFile(fn)}.`,
          'Hypothesis: a large upload or slow upstream call exceeded the function limit.');
      }
      break;
    }
    case 'function_logs': {
      const fn = a['function_id'] ?? a['identifier'] ?? 'function';
      keep('function', fn);
      keep('level', a['level']);
      if (severity !== 'error' && severity !== 'critical') break;
      out.issue = issue('function-console-error', `Function error: ${message.slice(0, 90)}`, 'high', featureOfMessage(message), normalizeMessage(message), row.source,
        'This is console.error output from an Edge Function. Find the function by the evidence "function" field, open its index.ts, and search for the logged text. Check the same minute in Logs → API gateway for the request that triggered it.',
        'Hypothesis: an exception caught by the shared serve() wrapper (returns "Something went wrong" to the user).');
      break;
    }
    case 'postgres_logs': {
      const code = a['parsed.sql_state_code'] ?? a['sql_state_code'] ?? null;
      const pgSev = a['parsed.error_severity'] ?? a['error_severity'] ?? row.severity_text;
      severity = sevFromText(pgSev);
      out.severity = severity;
      keep('sql_state', code);
      keep('user', a['parsed.user_name']);
      if (severity !== 'error' && severity !== 'critical') break;
      const feature = featureOfMessage(message);
      const norm = normalizeMessage(message);
      if (severity === 'critical') {
        out.issue = issue('db-fatal', `Database ${pgSev}: ${message.slice(0, 90)}`, 'critical', feature, norm, row.source,
          'Check project health and connection counts first (Supabase dashboard → Reports). A FATAL/PANIC usually means connections were refused or a backend crashed; look for repeated occurrences in the last hour.',
          'Hypothesis: connection exhaustion or a crashed backend process.');
      } else if (code === 'P0001' || code === 'P0002' || (/^[A-Z]/.test(message) && !/^(ERROR|FATAL|PANIC)/.test(message))) {
        // Raised on purpose by LearnShift RPCs (sentence case, e.g. "Messaging is switched off by
        // your guardian"): user-facing validation, not a fault. Postgres' own messages are lowercase.
        out.severity = 'warning';
      } else if (code === '42501') {
        out.issue = issue('db-permission', `Permission denied: ${message.slice(0, 90)}`, 'low', feature, norm, row.source,
          'Find which role ran the statement (evidence "user") and the RLS policy for that table in supabase/migrations. Expected when a role probes data it may not read; investigate if a real screen shows an error at the same time.',
          'Hypothesis: a client query outside its role\'s RLS policy.');
      } else if (code === '23514' || code === '23505' || code === '23502' || code === '23503') {
        out.issue = issue('db-constraint', `Rejected write: ${message.slice(0, 90)}`, 'medium', feature, norm, row.source,
          'Identify the constraint name in the message, find it in supabase/migrations, and compare with what the app sends (src/services/backend/api.ts). Add client-side validation if users can trigger it.',
          'Hypothesis: the app allows input the database refuses (e.g. an out-of-range grade).');
      } else {
        out.issue = issue('db-error', `Database error: ${message.slice(0, 90)}`, 'medium', feature, norm, row.source,
          `Search Logs for SQL state ${code ?? 'unknown'} around the last-seen time and match it to an API request. Reproduce in local staging with the same role.`,
          'Hypothesis: a query or function failing on unexpected data.');
      }
      break;
    }
    case 'auth_logs': {
      const action = a['auth_event.action'] || '';
      const st = status;
      const errCode = (json?.error_code as string) ?? null;
      const grant = a['grant_type'] ?? (json?.grant_type as string) ?? null;
      const isToken = /\/token/.test(rawPath ?? '') || grant != null;
      // auth_logs referer is the app's site_url, so attribute by nothing better than unknown.
      app = 'unknown';
      out.app = app;
      out.env = 'production';
      if (errCode === 'invalid_credentials' || (isToken && st != null && st >= 400 && st < 500 && grant === 'password')) {
        out.auth = { action: 'login', outcome: 'failure', errorCode: errCode ?? `http_${st}`, grantType: grant, ipMasked: maskIp(a['remote_addr']) };
        out.severity = 'warning';
        out.message = `Sign-in failed (${errCode ?? st})`;
      } else if (st != null && st >= 500) {
        out.issue = issue('auth-5xx', `Auth service error on ${path ?? 'auth'}`, 'high', 'Sign-in', path, row.source,
          'Check Auth logs at the same minute for the upstream error (SMTP, database, rate limit). Confirm Auth settings (redirect URLs, SMTP) in the Supabase dashboard.',
          'Hypothesis: email sending or the auth database hook failed.');
      }
      break;
    }
    case 'auth_audit_logs': {
      const action = a['auth_event.action'] ?? (json?.action as string) ?? '';
      out.severity = 'info';
      if (['login', 'logout', 'user_signedup', 'user_deleted', 'user_recovery_requested', 'user_updated_password', 'token_revoked', 'mfa_code_login'].includes(action)) {
        out.auth = { action: action === 'mfa_code_login' ? 'login' : action, outcome: 'success', errorCode: null, grantType: null, ipMasked: maskIp(a['remote_addr'] ?? (json?.remote_addr as string)) };
        out.message = `Auth: ${action}`;
      }
      break;
    }
    case 'storage_logs': {
      keep('bucket', (rawPath ?? '').match(/\/object\/(?:sign\/|public\/|authenticated\/)?([^/]+)/)?.[1]);
      keep('error_code', a['error.errorCode']);
      if (env === 'test') break;
      if (status != null && status >= 500) {
        out.severity = 'error';
        out.issue = issue('storage-5xx', `Storage error on ${path}`, 'high', 'File storage', path, row.source,
          'Check the bucket and object path in the evidence, then the module-sources policies in supabase/migrations. Try the same signed URL flow (source-signed-url) in local staging.',
          'Hypothesis: a storage policy or a missing object behind a signed URL.');
      }
      break;
    }
    case 'realtime_logs': {
      if (severity === 'error' || severity === 'critical') {
        out.issue = issue('realtime-error', `Realtime error: ${message.slice(0, 90)}`, 'medium', 'Realtime', normalizeMessage(message), row.source,
          'Check whether subscriptions in src/services/backend/sync.ts, guardian.ts or teacher.ts reconnect; compare with publication membership in the migrations.',
          'Hypothesis: a channel join rejected by RLS or a dropped socket.');
      }
      break;
    }
    default:
      break;
  }

  function issue(
    category: string,
    title: string,
    sev: IssueSeverity,
    feature: string | null,
    key: string | null,
    source: string,
    nextStep: string,
    hypothesis: string | null,
  ) {
    return {
      fingerprint: fingerprintOf(source, category, key ?? normalizeMessage(message)),
      title: sanitize(title, 200),
      category,
      feature,
      severity: sev,
      nextStep,
      hypothesis,
    };
  }

  return out;
}

/** Hour bucket key for traffic counts. */
export function hourOf(ts: string): string {
  const d = new Date(ts.endsWith('Z') || /[+-]\d\d:?\d\d$/.test(ts) ? ts : ts + 'Z');
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

export function statusClass(status: number | null): string {
  if (status == null) return 'log';
  return `${Math.floor(status / 100)}xx`;
}

/** Normalizes ClickHouse timestamps (no zone) to ISO UTC. */
export function isoUtc(ts: string): string {
  const t = ts.endsWith('Z') || /[+-]\d\d:?\d\d$/.test(ts) ? ts : ts + 'Z';
  return new Date(t).toISOString();
}

// ── Client reports ───────────────────────────────────────────────────────

export type ClientReport = {
  kind: 'error' | 'session_start';
  ts?: string;
  app?: string;
  shell?: string;
  platform?: string;
  version?: string;
  route?: string;
  message?: string;
  stack?: string;
  fatal?: boolean;
};

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/** Validates and sanitizes one report from an app. Returns null if unusable. */
export function cleanClientReport(r: unknown, now = new Date()) {
  if (!r || typeof r !== 'object') return null;
  const x = r as Record<string, unknown>;
  const kind = oneOf(x.kind, ['error', 'session_start'] as const, 'error');
  if (x.kind !== 'error' && x.kind !== 'session_start') return null;
  let ts = now;
  if (typeof x.ts === 'string') {
    const d = new Date(x.ts);
    // Accept client clocks within 7 days back / 10 minutes ahead.
    if (!Number.isNaN(d.getTime()) && d.getTime() > now.getTime() - 7 * 864e5 && d.getTime() < now.getTime() + 6e5) ts = d;
  }
  const app = oneOf(x.app, ['mobile', 'student-web', 'teacher-web'] as const, 'mobile');
  const shell = oneOf(x.shell, ['native', 'installed', 'browser'] as const, 'native');
  const platform = oneOf(x.platform, ['android', 'ios', 'web', 'windows', 'other'] as const, 'other');
  const version = typeof x.version === 'string' ? x.version.replace(/[^\w.+-]/g, '').slice(0, 40) : null;
  const route = typeof x.route === 'string' ? normalizePath(sanitize(x.route, 200)) : null;
  const message = kind === 'error' ? sanitize(typeof x.message === 'string' ? x.message : 'Unknown error', 500) : null;
  const stack = kind === 'error' && typeof x.stack === 'string'
    ? sanitize(x.stack.split('\n').slice(0, 25).join('\n'), 4000)
    : null;
  const severity = kind === 'error' ? (x.fatal === true ? 'critical' : 'error') : 'info';
  const top = stack?.split('\n').find((l) => /\w+\.(?:tsx?|jsx?|bundle)/.test(l) || /at /.test(l)) ?? '';
  const frame = top.replace(/:\d+:\d+/g, '').replace(/\?[^)\s]*/g, '').trim().slice(0, 160);
  const fingerprint = kind === 'error' ? fingerprintOf('client', app, normalizeMessage(message ?? ''), frame) : null;
  return { kind, ts: ts.toISOString(), app, shell, platform, version, route, message, stack, severity, fingerprint, frame };
}

export function clientIssue(c: NonNullable<ReturnType<typeof cleanClientReport>>) {
  const appName = c.app === 'teacher-web' ? 'LearnShift for Teachers' : c.app === 'student-web' ? 'LearnShift web' : 'LearnShift mobile';
  return {
    fingerprint: c.fingerprint!,
    title: sanitize(`${appName}: ${c.message ?? 'Error'}`, 200),
    category: c.severity === 'critical' ? 'client-crash' : 'client-error',
    feature: featureOfRoute(c.route),
    severity: (c.severity === 'critical' ? 'high' : 'medium') as IssueSeverity,
    nextStep: `Open the evidence stack, find the top LearnShift frame${c.frame ? ` (${c.frame})` : ''} in src/, and reproduce on ${c.route ?? 'the reported screen'} with app version ${c.version ?? 'unknown'} (${c.platform}, ${c.shell}). Check whether the first-seen time matches a release.`,
    hypothesis: c.severity === 'critical'
      ? 'Hypothesis: an uncaught exception that unmounted the screen (error boundary shown).'
      : 'Hypothesis: an unhandled promise rejection or render error on this screen.',
  };
}

export function featureOfRoute(route: string | null): string | null {
  if (!route) return null;
  if (route.startsWith('/teacher/modules')) return 'Quiz studio';
  if (route.startsWith('/teacher/review')) return 'Tutor reviews';
  if (route.startsWith('/teacher')) return 'Teacher dashboard';
  if (route.startsWith('/guardian')) return 'Guardian dashboard';
  if (route.includes('/chat')) return 'Barkada chat';
  if (route.includes('/tutor')) return 'AI tutor';
  if (route.includes('/break')) return 'Learning breaks';
  if (route.includes('/module')) return 'Lesson modules';
  if (route.includes('isla') || route.includes('kapuluan')) return 'Kapuluan';
  if (route.includes('onboarding') || route.includes('reset-password')) return 'Sign-in';
  return null;
}
