// LearnShift Admin: live, sanitized view of recent Supabase logs (all severities).
//   body: { from, to, sources?: string[], severities?: string[], search?: string, limit?: number }
// Owner/operator at aal2. One Management API query per call, cached 60 s, and
// each admin is limited to 6 calls a minute so ingestion keeps its share of the
// 10 requests/minute logs limit.
import { admin, HttpError, json, serve } from '../_shared/server.ts';
import { classify, isoUtc } from '../_shared/ops-core.ts';
import { attrsOf, LogsBusy, queryLogs, requireStaff } from '../_shared/ops-server.ts';

const SOURCES = ['edge_logs', 'auth_logs', 'postgres_logs', 'function_edge_logs', 'function_logs', 'storage_logs', 'realtime_logs', 'postgrest_logs'];
const cache = new Map<string, { at: number; data: unknown }>();

serve(async (req) => {
  const { staff } = await requireStaff(req, ['owner', 'operator']);
  const b = await req.json().catch(() => ({}));
  const to = new Date(b?.to ?? Date.now());
  const from = new Date(b?.from ?? to.getTime() - 3600_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new HttpError(400, 'Choose a valid time range');
  if (to.getTime() - from.getTime() > 24 * 3600_000) throw new HttpError(400, 'Live logs cover at most 24 hours per search');
  const sources = (Array.isArray(b?.sources) ? b.sources : SOURCES).filter((s: string) => SOURCES.includes(s));
  if (!sources.length) throw new HttpError(400, 'Choose at least one source');
  const limit = Math.min(Math.max(Number(b?.limit ?? 200), 1), 500);
  const search = typeof b?.search === 'string' ? b.search.trim().slice(0, 100) : '';
  const severities: string[] = Array.isArray(b?.severities) ? b.severities : [];

  const key = JSON.stringify([from.toISOString().slice(0, 16), to.toISOString().slice(0, 16), sources, limit]);
  const hit = cache.get(key);
  let rows: Record<string, unknown>[];
  let cachedAt: number;
  if (hit && Date.now() - hit.at < 60_000) {
    rows = hit.data as Record<string, unknown>[];
    cachedAt = hit.at;
  } else {
    const { data: ok } = await admin.rpc('ops_rate_take', { p_key: `logs:${staff.user_id}`, p_max: 6, p_window_s: 60 });
    if (ok === false) throw new HttpError(429, 'Too many live searches. Wait a minute or use stored logs.');
    const sql = `select id, timestamp, source, severity_text, substring(event_message, 1, 2000) as event_message, log_attributes
      from logs where source in (${sources.map((s: string) => `'${s}'`).join(',')})
      order by timestamp desc limit ${limit}`;
    try {
      rows = await queryLogs(sql, from.toISOString(), to.toISOString());
    } catch (e) {
      if (e instanceof LogsBusy) return json({ rows: [], busy: true, message: 'The log service is busy. Showing stored logs only; try again in a minute.' });
      throw e;
    }
    cachedAt = Date.now();
    cache.set(key, { at: cachedAt, data: rows });
    if (cache.size > 50) cache.delete(cache.keys().next().value!);
  }

  const q = search.toLowerCase();
  const out = rows
    .map((r) => {
      const c = classify({
        id: String(r.id),
        timestamp: isoUtc(String(r.timestamp)),
        source: String(r.source),
        severity_text: (r.severity_text as string) ?? null,
        event_message: (r.event_message as string) ?? null,
        attrs: attrsOf(r.log_attributes),
      });
      return {
        id: String(r.id),
        ts: isoUtc(String(r.timestamp)),
        source: String(r.source),
        severity: c.severity,
        env: c.env,
        app: c.app,
        status: c.status,
        method: c.method,
        path: c.path,
        message: c.message,
        request_id: c.requestId,
        attrs: c.attrs,
        fingerprint: c.issue?.fingerprint ?? null,
      };
    })
    .filter((r) => !severities.length || severities.includes(r.severity))
    .filter((r) => !q || r.message.toLowerCase().includes(q) || (r.path ?? '').toLowerCase().includes(q) || r.request_id === search);

  await admin.rpc('ops_audit_service', {
    p_actor: staff.user_id, p_action: 'logs.live_search', p_type: 'logs', p_id: null,
    p_detail: { from: from.toISOString(), to: to.toISOString(), sources, search_length: search.length },
  });
  return json({ rows: out, fetched_at: new Date(cachedAt).toISOString(), cached: Date.now() - cachedAt > 1000 });
});
