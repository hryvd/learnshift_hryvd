// LearnShift Admin: owners invite team members.
//   body: { action: 'invite', email, display_name, role }   → { mode, link? }
//         { action: 'relink', user_id }                       → { link }   (new staff-only accounts)
// Existing LearnShift accounts keep their profile and password; they only gain console access.
// New emails get a staff-only account (no app profile) and a one-time set-password link that
// the owner shares directly (no email is sent, so the free-tier email limits don't apply).
import { admin, HttpError, json, serve } from '../_shared/server.ts';
import { requireStaff } from '../_shared/ops-server.ts';

const CONSOLE_URL = (Deno.env.get('OPS_CONSOLE_URL') ?? 'https://teampaty.vercel.app').replace(/\/+$/, '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function setPasswordLink(email: string): Promise<string> {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
  if (error || !data?.properties?.hashed_token) throw new HttpError(500, 'Could not create the invite link');
  return `${CONSOLE_URL}/auth/accept?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=recovery`;
}

serve(async (req) => {
  const { staff } = await requireStaff(req, ['owner']);
  const body = await req.json().catch(() => ({}));

  if (body?.action === 'relink') {
    const uid = String(body.user_id ?? '');
    const { data: info } = await admin.rpc('ops_staff_info', { p_user: uid });
    const target = info as { email: string; app_account: boolean } | null;
    if (!target) throw new HttpError(404, 'Admin not found');
    if (target.app_account) throw new HttpError(400, 'This person signs in with their existing LearnShift password');
    const link = await setPasswordLink(target.email);
    await admin.rpc('ops_audit_service', { p_actor: staff.user_id, p_action: 'staff.relink', p_type: 'staff', p_id: uid, p_detail: {} });
    return json({ link, expires_hint: 'The link works once and expires after the project OTP expiry (default 1 hour).' });
  }

  if (body?.action !== 'invite') throw new HttpError(400, 'Unknown action');
  const email = String(body.email ?? '').trim().toLowerCase();
  const name = String(body.display_name ?? '').trim();
  const role = String(body.role ?? '');
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email address');
  if (name.length < 1 || name.length > 80) throw new HttpError(400, 'Enter a name (up to 80 characters)');
  if (!['owner', 'operator', 'analyst'].includes(role)) throw new HttpError(400, 'Choose a role');

  const { data: existingId, error: findErr } = await admin.rpc('ops_find_user', { p_email: email });
  if (findErr) throw findErr;

  if (existingId) {
    const { data: info } = await admin.rpc('ops_staff_info', { p_user: existingId });
    if (info && (info as { status: string }).status === 'active') throw new HttpError(409, 'This person is already an admin');
    const { error } = await admin.rpc('ops_staff_add', {
      p_actor: staff.user_id, p_user: existingId, p_email: email, p_name: name, p_role: role, p_app_account: true,
    });
    if (error) throw error;
    return json({ mode: 'existing', sign_in_url: `${CONSOLE_URL}/sign-in`, message: `${name} can sign in with their existing LearnShift email and password, then set up two-step verification.` });
  }

  // Reserve first so the signup trigger skips the LearnShift app profile for this email.
  const { error: resErr } = await admin.rpc('ops_staff_reserve', { p_email: email });
  if (resErr) throw resErr;
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { ls_staff_only: true },
    user_metadata: { display_name: name },
  });
  if (createErr || !created.user) throw new HttpError(500, 'Could not create the admin account');
  const { error: addErr } = await admin.rpc('ops_staff_add', {
    p_actor: staff.user_id, p_user: created.user.id, p_email: email, p_name: name, p_role: role, p_app_account: false,
  });
  if (addErr) {
    await admin.auth.admin.deleteUser(created.user.id);
    throw addErr;
  }
  const link = await setPasswordLink(email);
  return json({ mode: 'new', link, message: `Send this one-time link to ${name}. It lets them set a password, then set up two-step verification.` });
});
