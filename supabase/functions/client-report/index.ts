// Errors and session starts from the LearnShift apps (mobile, student web, teacher web).
//   body: { events: ClientReport[] }  (max 20)
// Works signed in (user attached) or signed out (rate-limited by hashed IP + UA).
// Never stores raw IPs, emails, tokens or request bodies.
import { admin, HttpError, json, serve } from '../_shared/server.ts';
import { cleanClientReport, clientIssue, hash } from '../_shared/ops-core.ts';
import { OPS_ENV } from '../_shared/ops-server.ts';

serve(async (req) => {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > 64_000) throw new HttpError(413, 'Report too large');
  const body = await req.json().catch(() => null);
  const list = Array.isArray(body?.events) ? (body.events as unknown[]).slice(0, 20) : null;
  if (!list) throw new HttpError(400, 'events required');

  let userId: string | null = null;
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (token && token.split('.').length === 3) {
    const { data } = await admin.auth.getUser(token);
    userId = data.user?.id ?? null;
  }
  const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  const rateKey = userId ? `u:${userId}` : `a:${hash(`${ip}|${req.headers.get('user-agent') ?? ''}`)}`;

  const now = new Date();
  const events = list
    .map((e) => cleanClientReport(e, now))
    .filter((e): e is NonNullable<typeof e> => e != null)
    .map((e) => {
      const issue = e.kind === 'error' ? clientIssue(e) : null;
      return { ...e, issue: issue ? { ...issue, next_step: issue.nextStep } : null };
    });
  if (!events.length) return json({ stored: 0 });

  const { data, error } = await admin.rpc('ops_client_batch', {
    p_env: OPS_ENV,
    p_user: userId,
    p_rate_key: rateKey,
    p_events: events,
  });
  if (error) throw error;
  return json(data);
});
