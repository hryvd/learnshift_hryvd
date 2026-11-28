// Shared helpers for the LearnShift Admin functions (Deno).
import { admin, HttpError } from './server.ts';

export const OPS_ENV = Deno.env.get('OPS_ENV') ?? 'production';
const MGMT_TOKEN = Deno.env.get('OPS_MGMT_TOKEN') ?? '';
const PROJECT_REF = Deno.env.get('OPS_PROJECT_REF') ?? (Deno.env.get('SUPABASE_URL') ?? '').match(/https:\/\/([a-z0-9]+)\./)?.[1] ?? '';

/** Constant-time string compare. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Claims of an already-verified access token (verified via admin.auth.getUser first). */
export function claimsOf(token: string): Record<string, unknown> {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p.padEnd(p.length + ((4 - (p.length % 4)) % 4), '=')));
  } catch {
    return {};
  }
}

export type Staff = { user_id: string; email: string; display_name: string; role: 'owner' | 'operator' | 'analyst'; status: string; primary_owner?: boolean };

/** Verifies the caller's session, active staff membership, role, and aal2 for the primary owner. */
export async function requireStaff(req: Request, roles: Staff['role'][]): Promise<{ staff: Staff; token: string }> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in first');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Sign in first');
  const { data: s } = await admin.rpc('ops_staff_info', { p_user: data.user.id });
  const staff = s as Staff | null;
  if (!staff || staff.status !== 'active') throw new HttpError(403, 'Not an admin');
  // Two-step is required only for the primary owner (owner's decision); teammates use a password.
  if (staff.primary_owner && claimsOf(token).aal !== 'aal2') throw new HttpError(403, 'Two-step verification required');
  if (!roles.includes(staff.role)) throw new HttpError(403, 'Your admin role cannot do this');
  return { staff, token };
}

export class LogsBusy extends Error {}

/** Runs one SQL query against the Management API logs endpoint (≤24h window). */
export async function queryLogs(sql: string, startIso: string, endIso: string): Promise<Record<string, unknown>[]> {
  if (!MGMT_TOKEN || !PROJECT_REF) throw new Error('Log access is not configured (OPS_MGMT_TOKEN)');
  const u = new URL(`https://api.supabase.com/v1/projects/${PROJECT_REF}/analytics/endpoints/logs`);
  u.searchParams.set('sql', sql);
  u.searchParams.set('iso_timestamp_start', startIso);
  u.searchParams.set('iso_timestamp_end', endIso);
  const res = await fetch(u, { headers: { Authorization: `Bearer ${MGMT_TOKEN}` } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 429 || /Too Many Requests/i.test(body?.message ?? '')) throw new LogsBusy('Log service is busy (rate limit)');
  if (!res.ok) throw new Error(`Logs API ${res.status}`);
  if (body?.error) throw new Error(`Logs query failed: ${String(body.error).slice(0, 200)}`);
  return (body?.result ?? []) as Record<string, unknown>[];
}

/** Flattens ClickHouse map output into a string record. */
export function attrsOf(v: unknown): Record<string, string | undefined> {
  if (!v || typeof v !== 'object') return {};
  const out: Record<string, string | undefined> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = val == null ? undefined : String(val);
  return out;
}
