// End-to-end backend test against the live Supabase project.
// Creates a throwaway student, guardian, teacher and stranger, checks every
// privacy rule and the realtime path, then deletes the accounts.
//
//   node --env-file=.env scripts/backend-test.mjs
import { createClient } from '@supabase/supabase-js';

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;
const run = Date.now().toString(36);
let seq = 0;
let failed = 0;
let passed = 0;

function ok(cond, label, extra) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}`, extra ?? '');
  }
}

async function user(role, name) {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signUp({
    email: `ls-test-${role}-${run}-${++seq}@learnshift-test.com`,
    password: `Test-${run}-pw!`,
    options: { data: { role, display_name: name, grade: role === 'student' ? 8 : null, lang: 'en' } },
  });
  if (error || !data.session) throw new Error(`${role} sign-up failed: ${error?.message ?? 'no session'}`);
  return { c, id: data.user.id };
}

const rows = async (q) => {
  const { data, error } = await q;
  return error ? { error } : data;
};

const all = [];
try {
  console.log('Sign-up');
  const student = await user("student", "Test Student");
  all.push(student);
  const guardian = await user("guardian", "Test Guardian");
  all.push(guardian);
  const teacher = await user("teacher", "Test Teacher");
  all.push(teacher);
  const stranger = await user("guardian", "Stranger");
  all.push(stranger);

  const p = await rows(student.c.from('profiles').select('*').eq('id', student.id).single());
  ok(p.role === 'student' && p.grade === 8, 'profile created from sign-up', p);
  const s = await rows(student.c.from('student_settings').select('*').eq('student_id', student.id));
  ok(s.length === 1, 'student settings row created');
  const pr = await rows(student.c.from('progress').select('*').eq('student_id', student.id));
  ok(pr.length === 1 && pr[0].coins === 0, 'progress row created');

  console.log('Role is fixed');
  const { error: roleErr } = await student.c.from('profiles').update({ role: 'teacher' }).eq('id', student.id);
  ok(!!roleErr, 'student cannot change own role');

  console.log('Guardian linking');
  const { data: code } = await student.c.rpc('my_link_code');
  ok(/^\d{6}$/.test(code), 'student gets a 6-digit code', code);
  const { data: badLink, error: badLinkError } = await guardian.c.rpc('link_student', { p_code: 'not-a-code' });
  ok(!badLinkError && badLink?.code === 'invalid_code', 'wrong code is rejected and counted');
  const { data: linked, error: linkErr } = await guardian.c.rpc('link_student', { p_code: code });
  ok(!linkErr && linked.student_id === student.id, 'guardian links with the code', linkErr);
  const { error: teacherLink } = await teacher.c.rpc('link_student', { p_code: code });
  ok(!!teacherLink, 'teacher cannot use a guardian code');
  const gp = await rows(guardian.c.from('profiles').select('display_name').eq('id', student.id));
  ok(gp.length === 1, 'guardian sees student name');
  const sp = await rows(student.c.from('profiles').select('display_name').eq('id', guardian.id));
  ok(sp.length === 1, 'student sees guardian name');

  console.log('Class joining');
  const { data: cls, error: clsErr } = await teacher.c.from('classes').insert({ name: 'Sampaguita', grade: 8 }).select().single();
  ok(!clsErr && /^[A-Z0-9]{6}$/.test(cls.join_code), 'teacher creates class with join code', clsErr);
  // Grade-school classes (grades 1-6) must be allowed: this failed before migration 20261117090000.
  const { data: g1, error: g1Err } = await teacher.c.from('classes').insert({ name: 'Grade 1 test', grade: 1 }).select().single();
  ok(!g1Err && g1?.grade === 1, 'teacher can create a Grade 1 class', g1Err);
  if (g1) await teacher.c.from('classes').delete().eq('id', g1.id);
  const { error: badGrade } = await teacher.c.from('classes').insert({ name: 'Bad grade', grade: 13 });
  ok(!!badGrade, 'grade 13 class is rejected');
  const { error: guardClass } = await guardian.c.from('classes').insert({ name: 'Nope' });
  ok(!!guardClass, 'guardian cannot create a class');
  const { data: joined, error: joinErr } = await student.c.rpc('join_class', { p_code: cls.join_code.toLowerCase() });
  ok(!joinErr && joined.class_id === cls.id, 'student joins with code (any case)', joinErr);
  const roster = await rows(teacher.c.from('class_members').select('student_id, profiles(display_name)').eq('class_id', cls.id));
  ok(roster.length === 1 && roster[0].profiles.display_name === 'Test Student', 'teacher sees roster with names', roster);

  console.log('Student writes');
  const now = new Date().toISOString();
  // The server counts days in Manila time; a UTC date splits data across two days from 00:00–08:00 PHT.
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const w = await Promise.all([
    student.c.from('attempts').insert({ client_id: 'a1', question_id: 'fra-1', skill_id: 'fractions', chosen: 0, correct: false, seconds: 9 }),
    student.c.from('mastery').upsert({ student_id: student.id, skill_id: 'fractions', p: 0.41 }),
    student.c.from('mastery_daily').upsert({ student_id: student.id, day, skill_id: 'fractions', p: 0.41 }),
    student.c.from('usage_daily').upsert({ student_id: student.id, day, total_min: 134, video_min: 80, late_min: 12 }),
    student.c.from('nudge_events').insert({ client_id: 'n1', level: 'break', reasons: [{ key: 'videos' }], response: 'took' }),
    student.c.from('progress').update({ coins: 20 }).eq('student_id', student.id),
  ]);
  ok(w.every((r) => !r.error), 'attempt, mastery, usage, nudge, progress saved', w.map((r) => r.error).filter(Boolean));

  console.log('Privacy: guardian sees habits, never grades');
  ok((await rows(guardian.c.from('usage_daily').select('*').eq('student_id', student.id))).length === 1, 'guardian sees usage');
  ok((await rows(guardian.c.from('nudge_events').select('*').eq('student_id', student.id))).length === 1, 'guardian sees nudges');
  ok((await rows(guardian.c.from('mastery').select('*').eq('student_id', student.id))).length === 0, 'guardian cannot see mastery');
  ok((await rows(guardian.c.from('attempts').select('*').eq('student_id', student.id))).length === 0, 'guardian cannot see answers');
  ok((await rows(guardian.c.from('progress').select('*').eq('student_id', student.id))).length === 0, 'guardian cannot see progress');

  console.log('Privacy: teacher sees learning, never screen time');
  ok((await rows(teacher.c.from('mastery').select('*').eq('student_id', student.id))).length === 1, 'teacher sees mastery');
  ok((await rows(teacher.c.from('attempts').select('*').eq('student_id', student.id))).length === 1, 'teacher sees answers');
  ok((await rows(teacher.c.from('usage_daily').select('*').eq('student_id', student.id))).length === 0, 'teacher cannot see usage');
  ok((await rows(teacher.c.from('nudge_events').select('*').eq('student_id', student.id))).length === 0, 'teacher cannot see nudges');
  ok((await rows(teacher.c.from('time_requests').select('*').eq('student_id', student.id))).length === 0, 'teacher cannot see requests');

  console.log('Privacy: strangers see nothing');
  for (const t of ['profiles', 'usage_daily', 'nudge_events', 'mastery', 'attempts', 'guardian_controls', 'link_codes']) {
    const col = t === 'profiles' ? 'id' : 'student_id';
    ok((await rows(stranger.c.from(t).select('*').eq(col, student.id))).length === 0, `stranger cannot read ${t}`);
  }
  const { error: strangerWrite } = await stranger.c.from('usage_daily').upsert({ student_id: student.id, day, total_min: 1 });
  ok(!!strangerWrite, 'stranger cannot write usage');

  console.log('Controls and time requests (realtime)');
  const { error: selfUnlock } = await student.c.from('guardian_controls').update({ lock_enabled: false }).eq('student_id', student.id);
  const ctl = await rows(guardian.c.from('guardian_controls').select('*').eq('student_id', student.id).single());
  ok(ctl.lock_enabled === false && (selfUnlock || true), 'controls row exists for guardian');
  await guardian.c.from('guardian_controls').update({ lock_enabled: true }).eq('student_id', student.id);
  const { data: afterStudent } = await student.c
    .from('guardian_controls')
    .update({ lock_enabled: false })
    .eq('student_id', student.id)
    .select();
  ok(!afterStudent || afterStudent.length === 0, 'student cannot switch the lock off');
  const { error: fakeApproved } = await student.c.from('time_requests').insert({ minutes: 15, status: 'approved' });
  ok(!!fakeApproved, 'student cannot self-approve a request');

  const events = [];
  const channel = guardian.c
    .channel(`test-${run}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'time_requests' }, (e) => events.push(e))
    .subscribe();
  await new Promise((r) => {
    const t = setInterval(() => {
      if (channel.state === 'joined') {
        clearInterval(t);
        r();
      }
    }, 100);
  });
  await new Promise((r) => setTimeout(r, 1500));
  const { data: req, error: reqErr } = await student.c.from('time_requests').insert({ minutes: 15 }).select().single();
  ok(!reqErr && req.status === 'pending', 'student asks for 15 min', reqErr);
  for (let i = 0; i < 50 && events.length === 0; i++) await new Promise((r) => setTimeout(r, 200));
  ok(events.length === 1 && events[0].new.id === req.id, 'guardian receives the request live');
  await guardian.c.removeChannel(channel);
  const { error: strangerDecide } = await stranger.c.rpc('decide_request', { p_id: req.id, p_approve: true });
  ok(!!strangerDecide, 'stranger cannot approve');
  const { data: decided, error: decideErr } = await guardian.c.rpc('decide_request', { p_id: req.id, p_approve: true });
  ok(!decideErr && decided.status === 'approved', 'guardian approves', decideErr);
  const ctl2 = await rows(student.c.from('guardian_controls').select('unlock_until').eq('student_id', student.id).single());
  const mins = (new Date(ctl2.unlock_until).getTime() - Date.now()) / 60000;
  ok(mins > 14 && mins <= 15.1, 'student is unlocked for 15 minutes', ctl2);

  console.log('Devices');
  const { data: dt } = await student.c.rpc('create_device_token', { p_platform: 'android' });
  ok(/^[0-9a-f]{64}$/.test(dt ?? ''), 'student gets a monitor device token');
  const { error: guardDt } = await guardian.c.rpc('create_device_token', { p_platform: 'android' });
  ok(!!guardDt, 'guardian cannot create a monitor token');
  const { error: pushErr } = await guardian.c.rpc('register_push_token', { p_token: `ExponentPushToken[test-${run}]`, p_platform: 'ios' });
  ok(!pushErr, 'push token registered', pushErr);

  console.log('Monitor ingest');
  const ingest = (token, body) =>
    fetch(`${URL}/functions/v1/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-token': token, apikey: KEY },
      body: JSON.stringify(body),
    });
  const bad = await ingest('0'.repeat(64), { events: [] });
  ok(bad.status === 401, 'unknown device token rejected', bad.status);
  const good = await ingest(dt, {
    platform: 'android',
    events: [{ client_id: 'mon-1', at: new Date().toISOString(), level: 'checkin', reasons: [{ key: 'minutes', value: 45 }] }],
    usage: [{ day, total_min: 150, video_min: 95, sessions: 12 }],
  });
  const gb = await good.json();
  ok(good.ok && gb.events === 1 && gb.usage === 1, 'monitor reports nudge + usage', gb);
  const mon = await rows(guardian.c.from('nudge_events').select('source').eq('client_id', 'mon-1'));
  ok(mon.length === 1 && mon[0].source === 'android', 'guardian sees the monitor nudge');
  const u2 = await rows(guardian.c.from('usage_daily').select('total_min').eq('student_id', student.id).single());
  ok(u2.total_min === 150, 'monitor usage overwrites the day');
  const appsRes = await ingest(dt, {
    platform: 'android',
    apps: [{ day, package: 'com.zhiliaoapp.musically', label: 'TikTok', category: 'video', minutes: 42 }],
    live: { package: 'com.zhiliaoapp.musically', label: 'TikTok', category: 'video', session_min: 7, screen_on: true },
  });
  const ab = await appsRes.json();
  ok(appsRes.ok && ab.apps === 1 && ab.live, 'monitor reports per-app minutes and the app in use', ab);
  ok((await rows(guardian.c.from('app_usage').select('*').eq('student_id', student.id))).length === 1, 'guardian sees per-app minutes');
  ok((await rows(guardian.c.from('live_status').select('*').eq('student_id', student.id))).length === 1, 'guardian sees the app in use');
  ok((await rows(teacher.c.from('app_usage').select('*').eq('student_id', student.id))).length === 0, 'teacher cannot see per-app minutes');
  ok((await rows(teacher.c.from('live_status').select('*').eq('student_id', student.id))).length === 0, 'teacher cannot see the app in use');
  ok((await rows(stranger.c.from('app_usage').select('*').eq('student_id', student.id))).length === 0, 'stranger cannot see per-app minutes');
  const { error: selfApps } = await student.c.from('app_usage').insert({ student_id: student.id, day, package: 'x', label: 'x', category: 'other', minutes: 1 });
  ok(!!selfApps, 'apps can only be written by the phone monitor');

  console.log('Gemini tutor');
  const t0 = Date.now();
  const { data: tut, error: tutErr } = await student.c.functions.invoke('tutor', {
    body: { mode: 'explain', questionId: 'fra-1', wrongIndex: 2, lang: 'fil' },
  });
  ok(!tutErr && tut.steps?.length >= 2 && tut.source === 'generated', `explains an uncovered mistake (${Date.now() - t0} ms, ${tut?.model})`, tutErr?.message ?? tut);
  if (tut) console.log(`    "${tut.what}" · confidence ${tut.confidence}`);
  const saved = await rows(teacher.c.from('tutor_answers').select('id, status').eq('student_id', student.id));
  ok(saved.length === 1, 'teacher sees the tutor answer');
  const { data: rev, error: revErr } = await teacher.c
    .from('tutor_answers')
    .update({ status: 'approved', reviewed_by: teacher.id, reviewed_at: new Date().toISOString() })
    .eq('id', saved[0]?.id)
    .select();
  ok(!revErr && rev?.length === 1, 'teacher approves it', revErr);
  const { data: gRev } = await guardian.c.from('tutor_answers').select('id').eq('student_id', student.id);
  ok((gRev ?? []).length === 0, 'guardian cannot see tutor answers');
  const { data: chat, error: chatErr } = await student.c.functions.invoke('tutor', {
    body: { mode: 'chat', questionId: 'fra-1', lang: 'en', message: 'why do the bottoms need to match?' },
  });
  ok(!chatErr && typeof chat.reply === 'string' && chat.reply.length > 10, 'tutor chat replies', chatErr?.message ?? chat);
  if (chat?.reply) console.log(`    "${chat.reply.slice(0, 140)}"`);
  const { error: badQ } = await student.c.functions.invoke('tutor', { body: { mode: 'explain', questionId: 'nope', wrongIndex: 1 } });
  ok(!!badQ, 'unknown question rejected');

  console.log('Notifications');
  const { data: req2 } = await student.c.from('time_requests').insert({ minutes: 10 }).select().single();
  const { data: n1, error: n1e } = await student.c.functions.invoke('notify', { body: { type: 'time_request', id: req2.id } });
  ok(!n1e && typeof n1.sent === 'number', 'student notifies guardians of a request', n1e?.message);
  const { error: n2e } = await stranger.c.functions.invoke('notify', { body: { type: 'time_request', id: req2.id } });
  ok(!!n2e, "stranger cannot announce someone else's request");
  await guardian.c.rpc('decide_request', { p_id: req2.id, p_approve: false });
  const { error: n3e } = await guardian.c.functions.invoke('notify', { body: { type: 'request_decided', id: req2.id } });
  ok(!n3e, 'guardian notifies the student of the decision', n3e?.message);
  const { error: n4e } = await guardian.c.functions.invoke('notify', { body: { type: 'lock_changed', studentId: student.id } });
  ok(!n4e, 'guardian notifies a lock change', n4e?.message);
  const { error: n5e } = await stranger.c.functions.invoke('notify', { body: { type: 'lock_changed', studentId: student.id } });
  ok(!!n5e, 'stranger cannot notify a lock change');

  console.log('Kapuluan social, chat, privacy & tide engine');
  const friendB = await user('student', 'Friend B');
  all.push(friendB);
  const friendC = await user('student', 'Friend C');
  all.push(friendC);

  // Enroll Friend C in the same class to test classmate discovery
  const { error: cJoinErr } = await friendC.c.rpc('join_class', { p_code: cls.join_code });
  ok(!cJoinErr, 'friend C joins class', cJoinErr);

  const { data: fCodeA, error: codeErrA } = await student.c.rpc('my_friend_code', { regenerate: false });
  ok(!codeErrA && /^[A-Z2-9]{6}$/.test(fCodeA ?? ''), 'student gets a 6-char friend code', fCodeA);
  const { error: guardCodeErr } = await guardian.c.rpc('my_friend_code', { regenerate: false });
  ok(!!guardCodeErr, 'guardian cannot create a friend code');

  const { data: reqCodeRes, error: reqCodeErr } = await friendB.c.rpc('send_friend_request_by_code', { p_code: fCodeA.toLowerCase() });
  ok(!reqCodeErr && reqCodeRes?.status === 'pending', 'friend B sends request via friend code', reqCodeErr);
  const { error: strangerAddErr } = await student.c.rpc('send_friend_request', { p_target_id: friendB.id });
  // Already pending between student & friendB — check arbitrary non-classmate rejection instead:
  const outsider = await user('student', 'Outsider Student');
  all.push(outsider);
  const { error: nonClassErr } = await student.c.rpc('send_friend_request', { p_target_id: outsider.id });
  ok(!!nonClassErr, 'cannot friend-request non-classmate by UUID without friend code');

  const { data: accRes, error: accErr } = await student.c.rpc('respond_friend_request', {
    p_friendship_id: reqCodeRes.id,
    p_accept: true,
  });
  ok(!accErr && accRes?.status === 'accepted' && !!accRes?.conversation_id, 'student accepts friend request and opens DM', accErr);

  // Classmate request (student -> friendC)
  const { data: reqClassRes, error: reqClassErr } = await student.c.rpc('send_friend_request', { p_target_id: friendC.id });
  ok(!reqClassErr && reqClassRes?.status === 'pending', 'student sends classmate friend request', reqClassErr);
  await friendC.c.rpc('respond_friend_request', { p_friendship_id: reqClassRes.id, p_accept: true });

  console.log('Friend requests seen by both sides (two fresh accounts)');
  const f1 = await user('student', 'Friend One');
  all.push(f1);
  const f2 = await user('student', 'Friend Two');
  all.push(f2);
  const overview = async (u) => (await u.c.rpc('get_social_overview')).data;
  // Friend Two listens on realtime before Friend One sends, like the app does.
  let f2Events = 0;
  const f2Channel = f2.c
    .channel(`friends-${run}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => f2Events++);
  await new Promise((resolve) => f2Channel.subscribe((st) => st === 'SUBSCRIBED' && resolve()));
  await new Promise((r) => setTimeout(r, 1500));
  const { data: f2Code } = await f2.c.rpc('my_friend_code', { regenerate: false });
  const { data: r1, error: r1Err } = await f1.c.rpc('send_friend_request_by_code', { p_code: f2Code });
  ok(!r1Err && r1?.status === 'pending', 'friend 1 sends a request with friend 2 code', r1Err);
  const o2 = await overview(f2);
  ok(o2?.incoming_requests?.some((r) => r.id === r1.id && r.user_id === f1.id), 'friend 2 sees friend 1 request as incoming', o2?.incoming_requests);
  const o1 = await overview(f1);
  ok(o1?.outgoing_requests?.some((r) => r.id === r1.id), 'friend 1 sees it as outgoing');
  for (let i = 0; i < 40 && f2Events === 0; i++) await new Promise((r) => setTimeout(r, 250));
  ok(f2Events > 0, 'friend 2 gets a realtime event for the new request');
  const { data: dup } = await f1.c.rpc('send_friend_request_by_code', { p_code: f2Code });
  ok(dup?.id === r1.id && dup?.status === 'pending', 'sending again does not create a duplicate request');
  const { error: declErr } = await f2.c.rpc('respond_friend_request', { p_friendship_id: r1.id, p_accept: false });
  ok(!declErr, 'friend 2 declines', declErr);
  ok(((await overview(f2))?.incoming_requests ?? []).length === 0, 'declined request leaves friend 2 inbox');
  const { data: r2, error: r2Err } = await f1.c.rpc('send_friend_request_by_code', { p_code: f2Code });
  ok(!r2Err && r2?.status === 'pending', 'friend 1 can ask again after a decline', r2Err);
  const { data: accept2, error: acc2Err } = await f2.c.rpc('respond_friend_request', { p_friendship_id: r2.id, p_accept: true });
  ok(!acc2Err && accept2?.status === 'accepted', 'friend 2 accepts', acc2Err);
  ok((await overview(f1))?.friends?.some((f) => f.id === f2.id), 'friend 1 lists friend 2 as a friend');
  ok((await overview(f2))?.friends?.some((f) => f.id === f1.id), 'friend 2 lists friend 1 as a friend');
  const { error: rmErr } = await f1.c.rpc('remove_friend', { p_friend_id: f2.id });
  ok(!rmErr && !(await overview(f2))?.friends?.some((f) => f.id === f1.id), 'remove friend clears both lists', rmErr);
  const { error: blkErr } = await f2.c.rpc('block_user', { p_target_id: f1.id });
  ok(!blkErr, 'friend 2 blocks friend 1', blkErr);
  const { error: blockedReqErr } = await f1.c.rpc('send_friend_request_by_code', { p_code: f2Code });
  ok(!!blockedReqErr, 'blocked student cannot send a new request');
  await f2.c.rpc('unblock_user', { p_target_id: f1.id });
  f2.c.removeChannel(f2Channel);

  // Messaging + profanity + stranger + guardian privacy checks
  const dmId = accRes.conversation_id;
  const { data: msgOk, error: msgErr } = await student.c.rpc('send_message', {
    p_conversation_id: dmId,
    p_body: "Kaya natin 'to!",
    p_kind: 'text',
  });
  ok(!msgErr && msgOk?.id, 'accepted friends can message each other', msgErr);
  const { error: msgBErr } = await friendB.c.rpc('send_message', {
    p_conversation_id: dmId,
    p_body: 'Game, aral tayo!',
    p_kind: 'text',
  });
  ok(!msgBErr, 'friend B replies in DM', msgBErr);

  const { error: profErr } = await student.c.rpc('send_message', {
    p_conversation_id: dmId,
    p_body: 'ang bobo mo naman gago',
    p_kind: 'text',
  });
  ok(!!profErr, 'server profanity filter blocks EN/FIL slurs');

  const strangerMsgs = await rows(stranger.c.from('messages').select('*').eq('conversation_id', dmId));
  ok(Array.isArray(strangerMsgs) && strangerMsgs.length === 0, 'stranger cannot read DM messages');
  const guardianMsgs = await rows(guardian.c.from('messages').select('*').eq('conversation_id', dmId));
  ok(Array.isArray(guardianMsgs) && guardianMsgs.length === 0, 'guardian cannot read DM messages');
  const teacherMsgs = await rows(teacher.c.from('messages').select('*').eq('conversation_id', dmId));
  ok(Array.isArray(teacherMsgs) && teacherMsgs.length === 0, 'teacher cannot read DM messages');

  const { data: gFriends, error: gfErr } = await guardian.c.rpc('guardian_child_friends', { p_student_id: student.id });
  ok(!gfErr && Array.isArray(gFriends) && gFriends.length === 2, 'guardian sees child friend list', gfErr);
  const { error: outsiderGfErr } = await stranger.c.rpc('guardian_child_friends', { p_student_id: student.id });
  ok(!!outsiderGfErr, 'stranger cannot read child friend list');

  // Guardian disables chat -> student cannot send messages
  await guardian.c.from('guardian_controls').update({ chat_enabled: false }).eq('student_id', student.id);
  const { error: chatOffErr } = await student.c.rpc('send_message', {
    p_conversation_id: dmId,
    p_body: 'hello again',
    p_kind: 'text',
  });
  ok(!!chatOffErr, 'guardian chat_enabled=false blocks sending messages');
  await guardian.c.from('guardian_controls').update({ chat_enabled: true }).eq('student_id', student.id);

  // Archipelago pact creation, invite, tide/drift calculation, and Sagwan
  const { data: archRes, error: archErr } = await student.c.rpc('create_archipelago', {
    p_name: 'Barkada Test',
    p_friend_ids: [friendB.id, friendC.id],
  });
  ok(!archErr && archRes?.id && archRes?.invited_count === 2, 'student creates barkada pact and invites 2 friends', archErr);

  const { data: kapB1 } = await friendB.c.rpc('get_my_archipelagos');
  const invB = kapB1?.incoming_invites?.find((i) => i.archipelago_id === archRes.id);
  ok(!!invB, 'friend B receives pact invite');
  await friendB.c.rpc('respond_archipelago_invite', { p_invite_id: invB.id, p_accept: true });

  const { data: kapC1 } = await friendC.c.rpc('get_my_archipelagos');
  const invC = kapC1?.incoming_invites?.find((i) => i.archipelago_id === archRes.id);
  await friendC.c.rpc('respond_archipelago_invite', { p_invite_id: invC.id, p_accept: true });

  // Student A aces attempts today; Friend B stays inactive -> Friend B drifts!
  await student.c.from('attempts').insert([
    { client_id: 'kap-1', question_id: 'fra-1', skill_id: 'fractions', chosen: 1, correct: true, seconds: 5 },
    { client_id: 'kap-2', question_id: 'fra-2', skill_id: 'fractions', chosen: 1, correct: true, seconds: 5 },
    { client_id: 'kap-3', question_id: 'fra-3', skill_id: 'fractions', chosen: 1, correct: true, seconds: 5 },
  ]);
  await student.c.from('usage_daily').upsert({ student_id: student.id, day, breaks: 2, learning_min: 5 });

  const { data: kapNow, error: kapNowErr } = await student.c.rpc('get_my_archipelagos');
  const testArch = kapNow?.archipelagos?.find((a) => a.id === archRes.id);
  const meMem = testArch?.members?.find((m) => m.student_id === student.id);
  const bMem = testArch?.members?.find((m) => m.student_id === friendB.id);
  ok(
    !kapNowErr && testArch?.members?.length === 3 && meMem?.agos_7d > 70 && meMem?.is_lighthouse_leader === true && bMem?.drift_level > 0,
    'tide engine ranks ace scholar as lighthouse leader and drifts inactive friend',
    { meMem, bMem, kapNowErr },
  );

  // Friends still cannot read raw attempts or usage_daily
  ok((await rows(friendB.c.from('attempts').select('*').eq('student_id', student.id))).length === 0, 'friend cannot see raw quiz attempts');
  ok((await rows(friendB.c.from('usage_daily').select('*').eq('student_id', student.id))).length === 0, 'friend cannot see raw usage_daily');

  const { data: sagRes, error: sagErr } = await student.c.rpc('send_sagwan', {
    p_archipelago_id: archRes.id,
    p_recipient_id: friendB.id,
    p_message: "Kaya mo 'yan!",
  });
  ok(!sagErr && sagRes?.id, 'student throws Sagwan paddle to drifting friend', sagErr);

  // Report & Block enforcement
  const { data: repId, error: repErr } = await student.c.rpc('report_user', {
    p_target_id: friendB.id,
    p_reason: 'spam',
    p_details: 'test report',
    p_message_id: msgOk.id,
  });
  ok(!repErr && !!repId, 'student submits moderation report', repErr);

  await student.c.rpc('block_user', { p_target_id: friendB.id });
  const { error: blockedMsgErr } = await friendB.c.rpc('send_message', {
    p_conversation_id: dmId,
    p_body: 'blocked attempt',
    p_kind: 'text',
  });
  ok(!!blockedMsgErr, 'blocked user cannot send DM messages');
  const blockedSee = await rows(student.c.from('messages').select('*').eq('conversation_id', dmId));
  ok(Array.isArray(blockedSee) && blockedSee.length === 0, 'blocked user messages are hidden from blocker');

  console.log('Teacher app: claim_teacher_role');
  {
    // Email sign-ups chose their role already; only fresh OAuth accounts may claim it.
    const st = await user('student', 'Claim Student');
    all.push(st);
    const { data: sd } = await st.c.rpc('claim_teacher_role');
    const { data: sp } = await st.c.from('profiles').select('role').eq('id', st.id).single();
    ok(!!sd?.error && sp?.role === 'student', 'email student cannot claim the teacher role', sd);
    const te = await user('teacher', 'Claim Teacher');
    all.push(te);
    const { data: td } = await te.c.rpc('claim_teacher_role');
    ok(td?.role === 'teacher', 'teacher calling claim stays a teacher', td);
    const gu = await user('guardian', 'Claim Guardian');
    all.push(gu);
    const { data: gd } = await gu.c.rpc('claim_teacher_role');
    const { data: gp } = await gu.c.from('profiles').select('role').eq('id', gu.id).single();
    ok(gd?.code === 'role_taken' && gp?.role === 'guardian', 'guardian cannot claim the teacher role', gd);
    const anon = createClient(URL, KEY, { auth: { persistSession: false } });
    const { error: ae } = await anon.rpc('claim_teacher_role');
    ok(!!ae, 'signed-out caller cannot claim a role');
  }

  console.log('Item 1: Reward ledger, caps, evidence & coin freeze');
  {
    const rStudent = await user('student', 'Reward Student');
    all.push(rStudent);

    // Direct progress.coins write must be silently frozen (old APK compatibility).
    const { error: freezeErr } = await rStudent.c.from('progress').update({ coins: 99999 }).eq('student_id', rStudent.id);
    const prAfterFreeze = await rows(rStudent.c.from('progress').select('coins').eq('student_id', rStudent.id).single());
    ok(!freezeErr && prAfterFreeze?.coins === 0, 'direct update to progress.coins leaves balance frozen at 0', { freezeErr, prAfterFreeze });

    // Direct insert into reward_events denied by RLS / grants.
    const { error: directInsErr } = await rStudent.c
      .from('reward_events')
      .insert({ student_id: rStudent.id, key: 'cheat:1', kind: 'break', amount: 500 });
    ok(!!directInsErr, 'direct insert into reward_events is denied');

    // Break idempotency: +20 once, duplicate on replay.
    const { data: b1, error: b1e } = await rStudent.c.rpc('claim_reward', {
      p_key: 'break:test-1',
      p_kind: 'break',
      p_ref: 'test-1',
      p_meta: {},
    });
    ok(!b1e && b1?.status === 'applied' && b1?.amount === 20 && b1?.coins === 20, 'break claim applies +20', b1 ?? b1e);
    const { data: b1Dup } = await rStudent.c.rpc('claim_reward', {
      p_key: 'break:test-1',
      p_kind: 'break',
      p_ref: 'test-1',
      p_meta: {},
    });
    ok(b1Dup?.status === 'duplicate' && b1Dup?.coins === 20, 'replayed break claim is duplicate with same balance', b1Dup);

    // Quiz evidence check: pending_evidence before attempts, server-recounted after attempts.
    const { data: qPend } = await rStudent.c.rpc('claim_reward', {
      p_key: 'quiz:qsess1',
      p_kind: 'quiz',
      p_ref: 'qsess1',
      p_meta: { sessionId: 'qsess1', correct: 5 },
    });
    ok(qPend?.status === 'pending_evidence' && qPend?.coins === 20, 'quiz claim returns pending_evidence without attempts', qPend);

    await rStudent.c.from('attempts').insert([
      { client_id: 'qsess1:1', question_id: 'fra-1', skill_id: 'fractions', chosen: 0, correct: true, seconds: 5, context: 'quiz' },
      { client_id: 'qsess1:2', question_id: 'fra-2', skill_id: 'fractions', chosen: 0, correct: true, seconds: 5, context: 'quiz' },
      { client_id: 'qsess1:3', question_id: 'fra-3', skill_id: 'fractions', chosen: 1, correct: false, seconds: 5, context: 'quiz' },
    ]);
    // Client lies claiming correct=5; server recounts 2 correct => 20 coins.
    const { data: qOk } = await rStudent.c.rpc('claim_reward', {
      p_key: 'quiz:qsess1',
      p_kind: 'quiz',
      p_ref: 'qsess1',
      p_meta: { sessionId: 'qsess1', correct: 5 },
    });
    ok(qOk?.status === 'applied' && qOk?.amount === 20 && qOk?.coins === 40, 'quiz claim recounts attempts server-side (2 correct = 20)', qOk);

    // Privacy: guardian and teacher cannot read reward_events.
    ok((await rows(guardian.c.from('reward_events').select('*').eq('student_id', rStudent.id))).length === 0, 'guardian cannot read reward_events');
    ok((await rows(teacher.c.from('reward_events').select('*').eq('student_id', rStudent.id))).length === 0, 'teacher cannot read reward_events');
    ok((await rows(rStudent.c.from('reward_events').select('*').eq('student_id', rStudent.id))).length === 2, 'student sees own reward_events');

    // Break daily cap (12/day): already used 1, claim 11 more, 13th must cap.
    for (let i = 2; i <= 12; i++) {
      await rStudent.c.rpc('claim_reward', { p_key: `break:cap-${i}`, p_kind: 'break', p_ref: `cap-${i}`, p_meta: {} });
    }
    const { data: bCap } = await rStudent.c.rpc('claim_reward', { p_key: 'break:cap-13', p_kind: 'break', p_ref: 'cap-13', p_meta: {} });
    ok(bCap?.status === 'capped', '13th break in a Manila day is capped', bCap);

    // Focus cap (240 min/day): 120 + 120 ok, next focus is capped.
    const { data: f1 } = await rStudent.c.rpc('claim_reward', { p_key: 'focus:1', p_kind: 'focus', p_meta: { minutes: 120 } });
    const { data: f2 } = await rStudent.c.rpc('claim_reward', { p_key: 'focus:2', p_kind: 'focus', p_meta: { minutes: 120 } });
    const { data: f3 } = await rStudent.c.rpc('claim_reward', { p_key: 'focus:3', p_kind: 'focus', p_meta: { minutes: 25 } });
    ok(f1?.amount === 72 && f2?.amount === 72 && f3?.status === 'capped', 'focus awards round(min/5)*3 and caps at 240 min/day', { f1, f2, f3 });

    // Daily total 600-coin cap: current coins = 260 (breaks+quiz) + 144 (focus) = 404. Add 4 quizzes of 50 = 200 -> clamped to 600.
    for (let q = 1; q <= 4; q++) {
      const sid = `capq${q}`;
      await rStudent.c.from('attempts').insert(
        [1, 2, 3, 4, 5].map((n) => ({
          client_id: `${sid}:${n}`,
          question_id: `fra-${n}`,
          skill_id: 'fractions',
          chosen: 0,
          correct: true,
          seconds: 4,
          context: 'overlay',
        })),
      );
      await rStudent.c.rpc('claim_reward', { p_key: `overlay:${sid}`, p_kind: 'overlay_quiz', p_ref: sid, p_meta: { sessionId: sid } });
    }
    const prCap = await rows(rStudent.c.from('progress').select('coins').eq('student_id', rStudent.id).single());
    const { data: deckCap } = await rStudent.c.rpc('claim_reward', { p_key: 'deck:cap-1', p_kind: 'deck', p_meta: {} });
    ok(prCap?.coins === 600 && deckCap?.status === 'capped', 'daily 600-coin cap enforced cleanly', { coins: prCap?.coins, deckCap });
  }

  console.log('Item 2: Personalization learning_subject & guardian guard');
  {
    const { error: subjOk } = await student.c
      .from('student_settings')
      .update({ learning_subject: 'science' })
      .eq('student_id', student.id);
    const stRow = await rows(student.c.from('student_settings').select('learning_subject').eq('student_id', student.id).single());
    ok(!subjOk && stRow?.learning_subject === 'science', 'student saves and reads learning_subject', { subjOk, stRow });

    const { error: badSubj } = await student.c
      .from('student_settings')
      .update({ learning_subject: 'invalid-subject' })
      .eq('student_id', student.id);
    ok(!!badSubj, 'invalid learning_subject rejected by check constraint');

    const { error: guardSubj } = await guardian.c
      .from('student_settings')
      .update({ learning_subject: 'math' })
      .eq('student_id', student.id);
    ok(!!guardSubj, 'guardian cannot change student learning_subject');

    const { error: guardBed } = await guardian.c
      .from('student_settings')
      .update({ bedtime_start: 1320 })
      .eq('student_id', student.id);
    ok(!guardBed, 'guardian can still update bedtime_start', guardBed);
  }

  console.log('Item 7: Module sources, editable quiz drafts, immutable assign_quiz & signed URLs');
  let uploadedStoragePath = null;
  {
    const teacher2 = await user('teacher', 'Other Teacher');
    all.push(teacher2);
    const { data: clsB } = await teacher.c.from('classes').insert({ name: 'Narra', grade: 8 }).select().single();
    const studentB = await user('student', 'Student B');
    all.push(studentB);
    await studentB.c.rpc('join_class', { p_code: clsB.join_code });

    // 1. Upload original file to private Storage bucket
    const rawText = 'Slope is rise over run.\nY-intercept is where x = 0.';
    const rawBytes = new TextEncoder().encode(rawText);
    const hashBuf = await crypto.subtle.digest('SHA-256', rawBytes);
    const sha256 = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    uploadedStoragePath = `${teacher.id}/test-${run}.txt`;
    const { error: upErr } = await teacher.c.storage
      .from('module-sources')
      .upload(uploadedStoragePath, rawBytes, { contentType: 'text/plain', upsert: true });
    ok(!upErr, 'teacher uploads original file to private module-sources bucket', upErr);

    const { data: srcRow, error: srcErr } = await teacher.c
      .from('module_sources')
      .insert({
        storage_path: uploadedStoragePath,
        file_name: 'slope-notes.txt',
        mime: 'text/plain',
        size_bytes: rawBytes.byteLength,
        sha256,
        extracted_text: rawText,
      })
      .select()
      .single();
    ok(!srcErr && !!srcRow?.id, 'teacher records module_sources row', srcErr);

    // 2. Create private quiz draft
    const makeQs = (prompt2, ans2) => [
      { id: 'q1', prompt: 'What is slope?', options: ['Rise/run', 'Run/rise', 'x+y', '0'], answer: 0, explanation: 'Rise over run', topic: 'Slope' },
      { id: 'q2', prompt: prompt2, options: ['x=0', 'y=0', 'x=1', 'y=1'], answer: ans2, explanation: 'At x=0', topic: 'Intercept' },
    ];
    const { data: draft, error: dErr } = await teacher.c
      .from('quiz_drafts')
      .insert({
        source_id: srcRow.id,
        title: 'Slope Quiz',
        subject: 'Math',
        summary: 'Linear equations summary',
        flashcards: [{ id: 'f1', front: 'Slope', back: 'Rise over run' }],
        questions: makeQs('Original Q2?', 0),
      })
      .select()
      .single();
    ok(!dErr && draft?.version === 1, 'teacher creates private draft v1', dErr);

    // Privacy: student, guardian, and other teacher cannot see draft or source.
    ok((await rows(student.c.from('quiz_drafts').select('*').eq('id', draft.id))).length === 0, 'student cannot see private draft');
    ok((await rows(teacher2.c.from('quiz_drafts').select('*').eq('id', draft.id))).length === 0, 'other teacher cannot see private draft');
    ok((await rows(teacher2.c.from('module_sources').select('*').eq('id', srcRow.id))).length === 0, 'other teacher cannot see module_sources');
    const { error: t2DlErr } = await teacher2.c.storage.from('module-sources').download(uploadedStoragePath);
    ok(!!t2DlErr, 'other teacher cannot download original from Storage');

    // 3. Edit draft -> version bumps to 2; stale expected_version returns conflict.
    const { data: draftV2, error: updErr } = await teacher.c
      .from('quiz_drafts')
      .update({ questions: makeQs('Edited Q2 prompt?', 1) })
      .eq('id', draft.id)
      .select()
      .single();
    ok(!updErr && draftV2?.version === 2, 'editing draft bumps version to 2', updErr);

    const { data: conflictRes } = await teacher.c.rpc('assign_quiz', {
      p_quiz_id: draft.id,
      p_expected_version: 1,
      p_class_ids: [cls.id],
      p_share_source: false,
    });
    ok(conflictRes?.status === 'conflict' && conflictRes?.current_version === 2, 'assign_quiz rejects stale version with conflict', conflictRes);

    // 4. Assign v2 to class A only (share_source = false); double-tap is idempotent.
    const { data: asg1, error: asg1Err } = await teacher.c.rpc('assign_quiz', {
      p_quiz_id: draft.id,
      p_expected_version: 2,
      p_class_ids: [cls.id],
      p_share_source: false,
    });
    const { data: asg1Dup } = await teacher.c.rpc('assign_quiz', {
      p_quiz_id: draft.id,
      p_expected_version: 2,
      p_class_ids: [cls.id],
      p_share_source: false,
    });
    const studAMods = await rows(student.c.from('class_modules').select('*').eq('class_id', cls.id).eq('published', true));
    const studBMods = await rows(studentB.c.from('class_modules').select('*').eq('class_id', clsB.id).eq('published', true));
    ok(
      !asg1Err &&
        asg1?.status === 'assigned' &&
        asg1Dup?.status === 'assigned' &&
        studAMods.length === 1 &&
        studAMods[0].questions[1].prompt === 'Edited Q2 prompt?' &&
        studBMods.length === 0,
      'assign_quiz publishes immutable v2 snapshot to class A only (idempotent on double-tap)',
      { asg1, studAMods, studBMods },
    );

    // Student module reward: +25 once, duplicate on replay, denied for non-member.
    const modId = studAMods[0].id;
    const { data: mr1 } = await student.c.rpc('claim_reward', { p_key: `module:${modId}`, p_kind: 'module', p_ref: modId, p_meta: {} });
    const { data: mr2 } = await student.c.rpc('claim_reward', { p_key: `module:${modId}`, p_kind: 'module', p_ref: modId, p_meta: {} });
    const { error: mrOut } = await studentB.c.rpc('claim_reward', { p_key: `module:${modId}`, p_kind: 'module', p_ref: modId, p_meta: {} });
    ok(mr1?.status === 'applied' && mr1?.amount === 25 && mr2?.status === 'duplicate' && !!mrOut, 'module reward applies once for enrolled student and denies non-member', { mr1, mr2, mrOut });

    // Signed URL checks: teacher allowed + sha256 matches; student denied when share_source=false; other teacher denied.
    const { data: tSigned, error: tSignErr } = await teacher.c.functions.invoke('source-signed-url', { body: { moduleId: modId } });
    const dlRes = tSigned?.url ? await fetch(tSigned.url) : null;
    const dlBytes = dlRes?.ok ? new Uint8Array(await dlRes.arrayBuffer()) : null;
    const dlHash = dlBytes
      ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', dlBytes)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : null;
    ok(!tSignErr && dlHash === sha256, 'teacher signed URL downloads exact original bytes (sha256 match)', { tSignErr, dlHash, sha256 });

    const { error: sDenySign } = await student.c.functions.invoke('source-signed-url', { body: { moduleId: modId } });
    ok(!!sDenySign, 'student denied signed URL when share_source is false');
    const { error: t2DenySign } = await teacher2.c.functions.invoke('source-signed-url', { body: { moduleId: modId } });
    ok(!!t2DenySign, 'other teacher denied signed URL');

    // 5. Edit draft to v3 without re-assigning -> student A still sees v2.
    const { data: draftV3 } = await teacher.c
      .from('quiz_drafts')
      .update({ questions: makeQs('V3 Q2 prompt?', 2) })
      .eq('id', draft.id)
      .select()
      .single();
    const studAStillV2 = await rows(student.c.from('class_modules').select('quiz_version, questions').eq('class_id', cls.id).eq('published', true));
    ok(draftV3?.version === 3 && studAStillV2.length === 1 && studAStillV2[0].quiz_version === 2, 'editing draft does not mutate already-assigned student snapshot', studAStillV2);

    // 6. Re-assign v3 with share_source=true -> v2 unpublished, v3 published, student gets signed URL.
    await teacher.c.rpc('assign_quiz', { p_quiz_id: draft.id, p_expected_version: 3, p_class_ids: [cls.id], p_share_source: true });
    const studAV3 = await rows(student.c.from('class_modules').select('id, quiz_version, questions').eq('class_id', cls.id).eq('published', true));
    const { data: sAllowSign, error: sAllowErr } = await student.c.functions.invoke('source-signed-url', { body: { moduleId: studAV3[0]?.id } });
    ok(studAV3.length === 1 && studAV3[0].quiz_version === 3 && !sAllowErr && !!sAllowSign?.url, 're-assign publishes v3, unpublishes v2, and enables shared original', { studAV3, sAllowErr });

    // 7. Security: student cannot call assign_quiz or insert/update quiz_id rows directly.
    const { error: studAssignErr } = await student.c.rpc('assign_quiz', {
      p_quiz_id: draft.id,
      p_expected_version: 3,
      p_class_ids: [cls.id],
      p_share_source: false,
    });
    ok(!!studAssignErr, 'student cannot call assign_quiz');
    const { error: studInsModErr } = await student.c.from('class_modules').insert({
      class_id: cls.id,
      title: 'Fake',
      subject: 'Math',
      source_excerpt: 'x',
      quiz_id: draft.id,
      quiz_version: 99,
    });
    ok(!!studInsModErr, 'student cannot insert class_modules directly');
    const { error: teacherDirectUpdErr } = await teacher.c
      .from('class_modules')
      .update({ title: 'Mutated directly' })
      .eq('id', studAV3[0].id);
    const afterDirectUpd = await rows(teacher.c.from('class_modules').select('title').eq('id', studAV3[0].id).single());
    ok(!!teacherDirectUpdErr || afterDirectUpd?.title === 'Slope Quiz', 'direct update of assigned snapshot is blocked', { teacherDirectUpdErr, afterDirectUpd });

    // Cleanup uploaded object
    await teacher.c.storage.from('module-sources').remove([uploadedStoragePath]);
  }

  console.log('Item 8: live_status confidence via ingest');
  {
    const infRes = await ingest(dt, {
      platform: 'android',
      live: { package: 'com.spotify.music', label: 'Spotify', category: 'other', session_min: 1, screen_on: true, confidence: 'inferred' },
    });
    const infRow = await rows(guardian.c.from('live_status').select('package, confidence').eq('student_id', student.id).single());
    ok(infRes.ok && infRow?.confidence === 'inferred', 'ingest stores confidence=inferred', infRow);

    const legRes = await ingest(dt, {
      platform: 'android',
      live: { package: 'com.google.android.youtube', label: 'YouTube', category: 'video', session_min: 3, screen_on: true },
    });
    const legRow = await rows(guardian.c.from('live_status').select('package, confidence').eq('student_id', student.id).single());
    ok(legRes.ok && legRow?.confidence === 'visible', 'ingest defaults omitted confidence to visible for older APKs', legRow);
  }

  console.log('Guardian unlink needs approval; linked students need approval to delete');
  {
    const st = await user('student', 'Unlink Student');
    all.push(st);
    const g1 = await user('guardian', 'Unlink Guardian');
    all.push(g1);
    const g2 = await user('guardian', 'Other Guardian');
    all.push(g2);
    const { data: ucode } = await st.c.rpc('my_link_code');
    const { error: lk } = await g1.c.rpc('link_student', { p_code: ucode });
    ok(!lk, 'guardian links the student', lk);

    // A student can no longer delete the link directly.
    await st.c.from('guardian_links').delete().eq('student_id', st.id).eq('guardian_id', g1.id);
    const stillLinked = await rows(g1.c.from('guardian_links').select('student_id').eq('student_id', st.id));
    ok(Array.isArray(stillLinked) && stillLinked.length === 1, 'student cannot delete the guardian link directly');

    // Cannot ask to unlink from a guardian who is not linked.
    const bad = await st.c.from('account_requests').insert({ kind: 'unlink', target_id: g2.id });
    ok(!!bad.error, 'unlink request for an unlinked guardian is refused');
    const noTarget = await st.c.from('account_requests').insert({ kind: 'unlink' });
    ok(!!noTarget.error, 'unlink request needs a target guardian');

    const req = await st.c.from('account_requests').insert({ kind: 'unlink', target_id: g1.id }).select().single();
    ok(!req.error && req.data?.status === 'pending', 'linked student requests an unlink', req.error);
    const dupe = await st.c.from('account_requests').insert({ kind: 'unlink', target_id: g1.id });
    ok(!!dupe.error, 'duplicate pending unlink request is blocked');
    const seen = await rows(g1.c.from('account_requests').select('id').eq('id', req.data.id));
    ok(Array.isArray(seen) && seen.length === 1, 'target guardian sees the unlink request');

    // Linked student cannot delete the account without approval.
    const delNo = await st.c.functions.invoke('delete-account', { body: {} });
    ok(!!delNo.error, 'linked student cannot delete the account without approval');

    // Another guardian cannot decide it.
    const { error: strangerDecide } = await g2.c.rpc('decide_account_request', { p_id: req.data.id, p_approve: true });
    ok(!!strangerDecide, 'a guardian who is not the target cannot decide it');

    // Decline keeps the link.
    const { error: decErr } = await g1.c.rpc('decide_account_request', { p_id: req.data.id, p_approve: false });
    const afterDecline = await rows(g1.c.from('guardian_links').select('student_id').eq('student_id', st.id));
    ok(!decErr && afterDecline.length === 1, 'declining leaves the student linked', decErr);

    // Student can cancel a pending request.
    const req2 = await st.c.from('account_requests').insert({ kind: 'unlink', target_id: g1.id }).select().single();
    const { data: cancelled } = await st.c.rpc('cancel_account_request', { p_id: req2.data?.id });
    ok(cancelled?.status === 'cancelled', 'student cancels a pending unlink request', cancelled);

    // Approve removes the link.
    const req3 = await st.c.from('account_requests').insert({ kind: 'unlink', target_id: g1.id }).select().single();
    const { error: appErr } = await g1.c.rpc('decide_account_request', { p_id: req3.data?.id, p_approve: true });
    const afterApprove = await rows(g1.c.from('guardian_links').select('student_id').eq('student_id', st.id));
    ok(!appErr && afterApprove.length === 0, 'approving removes the link', appErr);
    const stLinks = await rows(st.c.from('guardian_links').select('guardian_id').eq('student_id', st.id));
    ok(Array.isArray(stLinks) && stLinks.length === 0, 'student no longer has a guardian');
  }
} catch (e) {
  failed++;
  console.log('  ✗ crashed:', e.message);
} finally {
  console.log('Cleanup');
  // Newest first: guardians go before the students they are linked to (a linked student needs approval to delete).
  for (const u of [...all].reverse()) {
    // The busiest test account sometimes needs a second try (first call times out on its many rows).
    let { error } = await u.c.functions.invoke('delete-account', { body: {} });
    if (error) ({ error } = await u.c.functions.invoke('delete-account', { body: {} }));
    if (error) console.log('  ! could not delete a test account:', error.message);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
