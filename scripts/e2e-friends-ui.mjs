// Two-account Friends flow through the real student UI (web), against the LIVE backend.
//
//   npx expo start --web --port 8098          (real build, not pitch; in another terminal)
//   node --env-file=.env scripts/e2e-friends-ui.mjs [baseUrl]
//
// Creates two throwaway @learnshift-test.com students, signs each into its own
// browser, sends a request by friend code from Friend 1, checks Friend 2 sees it
// (Home badge + Friends list) without signing out, accepts it, then opens a chat.
// Both accounts are deleted at the end. Screenshots go to e2e-shots/friends/.
import fs from 'node:fs';
import path from 'node:path';

import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://localhost:8098';
const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;
const REF = new globalThis.URL(URL).hostname.split('.')[0];
const OUT = path.resolve('e2e-shots/friends');
fs.mkdirSync(OUT, { recursive: true });
const run = Date.now().toString(36);

let failed = 0;
const ok = (cond, label, extra) => {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${label}`, cond ? '' : (extra ?? ''));
};

async function student(name, i) {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signUp({
    email: `ls-test-student-${run}-ui${i}@learnshift-test.com`,
    password: `Test-${run}-pw!`,
    options: { data: { role: 'student', display_name: name, grade: 8, lang: 'en' } },
  });
  if (error || !data.session) throw new Error(`sign-up failed: ${error?.message}`);
  return { c, id: data.user.id, session: data.session, name };
}

async function openAs(browser, who, { badToken = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/privacy-policy?full`);
  await page.evaluate(
    ({ ref, session }) => {
      localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(session));
      // Cached profile: lets the app open "signed in" even when the server rejects the token.
      localStorage.setItem(
        'learnshift-profile',
        JSON.stringify({ id: session.user.id, role: 'student', display_name: session.user.user_metadata.display_name, grade: 8, lang: 'en', email: session.user.email }),
      );
      localStorage.setItem(
        'learnshift-app',
        JSON.stringify({ state: { onboarded: true, grade: 8, lang: 'en' }, version: 0 }),
      );
    },
    {
      ref: REF,
      // A rejected token the app still believes is valid: what a phone that slept for a day can hold.
      session: badToken ? { ...who.session, access_token: `${who.session.access_token.slice(0, -6)}AAAAAA` } : who.session,
    },
  );
  await page.goto(`${BASE}/friends?full`);
  return { ctx, page, errors };
}

const users = [];
const browser = await chromium.launch();
try {
  console.log('Two students, two browsers (friend 2 starts with a rejected login token)');
  const f1 = await student('Friend One', 1);
  users.push(f1);
  const f2 = await student('Friend Two', 2);
  users.push(f2);
  const { data: code2 } = await f2.c.rpc('my_friend_code', { regenerate: false });

  const a = await openAs(browser, f1);
  const b = await openAs(browser, f2, { badToken: true });
  await a.page.getByPlaceholder('ABC234').waitFor({ timeout: 30000 });
  ok(true, 'friend 1 reaches the Friends screen signed in');

  // Friend 2 sits on Home first, so the request has to arrive while they wait.
  await b.page.goto(`${BASE}/home?full`);
  // Let Friend 2's app finish starting (and, with a bad token, refresh it and rejoin realtime).
  await b.page.waitForTimeout(9000);

  await a.page.getByPlaceholder('ABC234').fill(code2);
  await a.page.getByText('Add friend', { exact: true }).click();
  await a.page.getByText('Sent requests').waitFor({ timeout: 15000 });
  ok(true, 'friend 1 sends a request with friend 2 code and sees it under Sent requests');
  await a.page.screenshot({ path: path.join(OUT, '1-friend1-sent.png') });

  const badge = b.page.getByText(/Friends · 1 new/);
  const sawBadge = await badge.waitFor({ timeout: 15000 }).then(() => true, () => false);
  ok(sawBadge, 'friend 2 Home shows "Friends · 1 new" without reloading (realtime)');
  await b.page.screenshot({ path: path.join(OUT, '2-friend2-home-badge.png') });

  await b.page.goto(`${BASE}/friends?full`);
  const reqRow = b.page.getByText('Friend One').first();
  ok(await reqRow.waitFor({ timeout: 15000 }).then(() => true, () => false), 'friend 2 sees Friend One under Friend requests');
  await b.page.screenshot({ path: path.join(OUT, '3-friend2-request.png') });
  await b.page.getByText('Accept', { exact: true }).first().click();
  ok(await b.page.getByText('Your friends').waitFor({ timeout: 15000 }).then(() => true, () => false), 'friend 2 accepts');

  await a.page.reload();
  ok(await a.page.getByText('Friend Two').first().waitFor({ timeout: 15000 }).then(() => true, () => false), 'friend 1 now lists Friend Two as a friend');
  await a.page.screenshot({ path: path.join(OUT, '4-friend1-friends.png') });

  const o1 = (await f1.c.rpc('get_social_overview')).data;
  const dm = o1?.friends?.find((f) => f.id === f2.id)?.dm_conversation_id;
  ok(!!dm, 'accepting opens a DM conversation');
  const { error: msgErr } = await f1.c.rpc('send_message', { p_conversation_id: dm, p_body: 'Aral tayo mamaya!', p_kind: 'text' });
  ok(!msgErr, 'friend 1 messages friend 2', msgErr);
  await b.page.goto(`${BASE}/chat/${dm}?full`);
  ok(await b.page.getByText('Aral tayo mamaya!').waitFor({ timeout: 15000 }).then(() => true, () => false), 'friend 2 reads the message in the chat screen');
  await b.page.screenshot({ path: path.join(OUT, '5-friend2-chat.png') });

  ok(a.errors.length + b.errors.length === 0, 'no page errors in either browser', [...a.errors, ...b.errors].slice(0, 3));
} catch (e) {
  failed++;
  console.log('  ✗ run aborted:', e.message);
} finally {
  await browser.close();
  console.log('Cleanup');
  for (const u of users) {
    let d = await u.c.functions.invoke('delete-account', { body: {} });
    if (d.error) d = await u.c.functions.invoke('delete-account', { body: {} });
    console.log(`  ${d.error ? '!' : '✓'} deleted ${u.name}`);
  }
}
console.log(`\n${failed ? `${failed} failed` : 'all passed'} · screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
