// LearnShift Admin: copies Supabase logs into the ops schema every 5 minutes.
// Called by pg_cron (pg_net) with the x-ops-cron secret. Uses at most 2 Management
// API queries per run (the logs endpoint allows 10/min per token).
//
// Local staging has no Management API: with OPS_ALLOW_FIXTURES=true the body may
// carry { rows: LogRow[] } to run the same pipeline on recorded samples.
import { HttpError, admin, json, serve } from '../_shared/server.ts';
import { classify, classifyApp, hourOf, isoUtc, statusClass, type LogRow } from '../_shared/ops-core.ts';
import { attrsOf, LogsBusy, OPS_ENV, queryLogs, safeEqual } from '../_shared/ops-server.ts';

const CRON_SECRET = Deno.env.get('OPS_CRON_SECRET') ?? '';
const ALLOW_FIXTURES = Deno.env.get('OPS_ALLOW_FIXTURES') === 'true';
const WEBHOOK = Deno.env.get('OPS_ALERT_WEBHOOK') ?? '';
const CONSOLE_URL = (Deno.env.get('OPS_CONSOLE_URL') ?? 'https://teampaty.vercel.app').replace(/\/+$/, '');
const BATCH = 1000;

const EVENTS_SQL = (sinceIso: string) => `
select id, timestamp, source, severity_text, substring(event_message, 1, 2000) as event_message, log_attributes
from logs
where timestamp > toDateTime64('${sinceIso.replace('Z', '').replace('T', ' ')}', 6, 'UTC')
  and (
    source in ('auth_logs', 'auth_audit_logs')
    or severity_text in ('WARNING', 'ERROR', 'FATAL', 'PANIC', 'CRITICAL')
    or (source in ('edge_logs', 'function_edge_logs') and toInt32OrZero(log_attributes['response.status_code']) >= 400)
    or (source = 'storage_logs' and toInt32OrZero(log_attributes['error.statusCode']) >= 400)
  )
order by timestamp asc
limit ${BATCH}`;

const HOURLY_SQL = `
select toStartOfHour(timestamp) as hour, source,
  substring(coalesce(log_attributes['request.headers.user_agent'], log_attributes['req.headers.user_agent'], ''), 1, 80) as ua,
  substring(coalesce(log_attributes['request.headers.x_client_info'], log_attributes['req.headers.x_client_info'], ''), 1, 120) as ci,
  intDiv(toInt32OrZero(coalesce(log_attributes['response.status_code'], log_attributes['status'], '0')), 100) as sc,
  count() as n
from logs
where source in ('edge_logs', 'function_edge_logs', 'auth_logs', 'storage_logs', 'postgres_logs', 'realtime_logs')
group by hour, source, ua, ci, sc`;

type Row = Record<string, unknown>;

function toLogRow(r: Row): LogRow {
  return {
    id: String(r.id),
    timestamp: isoUtc(String(r.timestamp)),
    source: String(r.source),
    severity_text: (r.severity_text as string) ?? null,
    event_message: (r.event_message as string) ?? null,
    attrs: attrsOf(r.log_attributes),
  };
}

function prepare(rows: LogRow[], env: string) {
  const logs: Row[] = [];
  const auth: Row[] = [];
  for (const r of rows) {
    const c = classify(r);
    const rowEnv = c.env === 'test' ? 'test' : env;
    if (c.auth) {
      auth.push({
        external_id: `${r.source}:${r.id}`,
        ts: r.timestamp,
        user_id: c.userId,
        action: c.auth.action,
        outcome: c.auth.outcome,
        error_code: c.auth.errorCode,
        grant_type: c.auth.grantType,
        app: c.app,
        ip_masked: c.auth.ipMasked,
        env: rowEnv,
      });
    }
    const keep = c.issue || c.severity === 'warning' || c.severity === 'error' || c.severity === 'critical';
    if (!keep) continue;
    logs.push({
      external_id: r.id,
      ts: r.timestamp,
      source: r.source,
      severity: c.severity,
      env: rowEnv,
      app: c.app,
      status: c.status,
      method: c.method,
      path: c.path,
      message: c.message,
      user_id: c.userId,
      request_id: c.requestId,
      attrs: c.attrs,
      issue: c.issue
        ? { ...c.issue, next_step: c.issue.nextStep }
        : null,
    });
  }
  return { logs, auth };
}

async function sendAlerts() {
  if (!WEBHOOK) return 0;
  const { data } = await admin.rpc('ops_pending_alerts');
  const pending = (data ?? []) as { id: number; reason: string; issue_id: string; title: string; severity: string; occurrences: number; feature: string | null; app: string }[];
  if (!pending.length) return 0;
  const lines = pending.slice(0, 10).map((a) =>
    `• [${a.severity.toUpperCase()}] ${a.reason === 'regressed' ? 'Came back: ' : 'New: '}${a.title} — ${a.feature ?? a.app}, ${a.occurrences}× — ${CONSOLE_URL}/issues/${a.issue_id}`);
  const text = `LearnShift Admin: ${pending.length} issue alert${pending.length > 1 ? 's' : ''}\n${lines.join('\n')}`;
  const res = await fetch(WEBHOOK, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: text.slice(0, 1900), text }), // Discord uses content, Slack uses text
  });
  if (res.ok) await admin.rpc('ops_alerts_sent', { p_ids: pending.map((a) => a.id) });
  return res.ok ? pending.length : 0;
}

serve(async (req) => {
  if (!safeEqual(req.headers.get('x-ops-cron') ?? '', CRON_SECRET)) throw new HttpError(401, 'Not allowed');
  const body = await req.json().catch(() => ({}));
  const now = new Date();
  const state: Row[] = [];
  let rows: LogRow[] = [];
  let hourly: Row[] = [];

  if (ALLOW_FIXTURES && Array.isArray(body?.rows)) {
    rows = (body.rows as Row[]).map(toLogRow);
    state.push({ source: 'logs', cursor_ts: rows.at(-1)?.timestamp ?? null, rows: rows.length });
  } else {
    const { data: cursors } = await admin.rpc('ops_ingest_cursor');
    const cur = (cursors ?? {}) as Record<string, string | null>;
    const end = new Date(now.getTime() - 30_000);
    const floor = new Date(end.getTime() - 23.5 * 3600_000);
    // Re-read the last 2 minutes each run: late-arriving rows are deduped by id.
    const last = cur.logs ? new Date(new Date(cur.logs).getTime() - 120_000) : floor;
    const since = last < floor ? floor : last;
    try {
      const raw = await queryLogs(EVENTS_SQL(since.toISOString()), floor.toISOString(), end.toISOString());
      rows = raw.map(toLogRow);
      const maxTs = rows.length ? rows[rows.length - 1].timestamp : (cur.logs ?? since.toISOString());
      const gap = cur.logs && new Date(cur.logs) < floor ? 'Coverage gap: the previous run was over a day ago' : null;
      state.push({ source: 'logs', cursor_ts: rows.length === BATCH ? maxTs : (rows.length ? maxTs : cur.logs ?? since.toISOString()), rows: rows.length, error: gap });
    } catch (e) {
      state.push({ source: 'logs', cursor_ts: null, rows: 0, error: e instanceof LogsBusy ? 'Rate limited; will retry next run' : String((e as Error).message).slice(0, 300) });
    }
    // Hourly counts for the current and previous hour (exact values, idempotent).
    try {
      const hStart = new Date(now);
      hStart.setUTCMinutes(0, 0, 0);
      hStart.setUTCHours(hStart.getUTCHours() - 1);
      const raw = await queryLogs(HOURLY_SQL, hStart.toISOString(), now.toISOString());
      const agg = new Map<string, Row>();
      for (const r of raw) {
        const app = classifyApp(r.ua as string, r.ci as string);
        const env = app === 'script' ? 'test' : OPS_ENV;
        const sc = Number(r.sc) > 0 ? `${r.sc}xx` : 'log';
        const key = `${hourOf(String(r.hour))}|${r.source}|${app}|${sc}|${env}`;
        const prev = agg.get(key);
        if (prev) prev.n = Number(prev.n) + Number(r.n);
        else agg.set(key, { hour: hourOf(String(r.hour)), source: r.source, app, status_class: sc, env, n: Number(r.n) });
      }
      hourly = [...agg.values()];
      state.push({ source: 'hourly', cursor_ts: now.toISOString(), rows: hourly.length });
    } catch (e) {
      state.push({ source: 'hourly', cursor_ts: null, rows: 0, error: e instanceof LogsBusy ? 'Rate limited; will retry next run' : String((e as Error).message).slice(0, 300) });
    }
  }

  const { logs, auth } = prepare(rows, OPS_ENV);
  if (ALLOW_FIXTURES && Array.isArray(body?.rows)) {
    // Fixture runs also produce hourly counts from the given rows.
    const agg = new Map<string, Row>();
    for (const r of rows) {
      const c = classify(r);
      const key = `${hourOf(r.timestamp)}|${r.source}|${c.app}|${statusClass(c.status)}|${c.env === 'test' ? 'test' : OPS_ENV}`;
      const prev = agg.get(key);
      if (prev) prev.n = Number(prev.n) + 1;
      else agg.set(key, { hour: hourOf(r.timestamp), source: r.source, app: c.app, status_class: statusClass(c.status), env: c.env === 'test' ? 'test' : OPS_ENV, n: 1 });
    }
    hourly = [...agg.values()];
  }
  const { data, error } = await admin.rpc('ops_ingest_batch', { p_env: OPS_ENV, p_logs: logs, p_auth: auth, p_hourly: hourly, p_state: state });
  if (error) throw error;
  const alerts = await sendAlerts().catch(() => 0);
  return json({ ok: true, fetched: rows.length, ...(data as object), hourly: hourly.length, alerts_sent: alerts, state });
});
