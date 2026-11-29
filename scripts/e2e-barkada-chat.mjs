// Barkada chat: Paty sticker tap latency + Quick Cheer text, seen by sender and recipient.
//   npm run export:web
//   node --env-file=.env scripts/e2e-barkada-chat.mjs
// Creates two throwaway @learnshift-test.com students, makes them a Barkada, and deletes them at the end.
// Screenshots go to e2e-shots/barkada-*. Exit code 1 if any check fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const URL_ = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;
if (!URL_ || !KEY) {
  console.error('Run with --env-file=.env');
  process.exit(1);
}
const ROOT = path.resolve('dist');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('Run `npm run export:web` first.');
  process.exit(1);
}
const PORT = 8766;
const BASE = `http://localhost:${PORT}`;
const OUT = 'e2e-shots';
fs.mkdirSync(OUT, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.css': 'text/css' };
const server = http
  .createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  })
  .listen(PORT);

const run = Date.now().toString(36);
const PW = 'Test-pass-1234';
const results = [];
const log = (id, ok, note = '') => {
  results.push({ id, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${note ? ` — ${note}` : ''}`);
};

const accounts = [];
async function makeStudent(name) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false } });
  const email = `ls-test-student-${run}-${accounts.length}@learnshift-test.com`;
  const { data, error } = await c.auth.signUp({ email, password: PW, options: { data: { role: 'student', display_name: name, grade: 8, lang: 'en' } } });
  if (error || !data.session) throw new Error(`signup: ${error?.message ?? 'no session'}`);
  const u = { c, email, id: data.user.id, name };
  accounts.push(u);
  return u;
}

const browser = await chromium.launch();
const consoleErrors = [];
async function phone() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  (globalThis.__pages ??= []).push(p);
  p.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 220)));
  p.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message.slice(0, 220)));
  return { ctx, p };
}
async function signIn(p, email) {
  await p.goto(`${BASE}/onboarding?mode=signin`);
  await p.getByPlaceholder('you@example.com').fill(email);
  await p.locator('input[type=password]').fill(PW);
  await p.getByRole('button', { name: 'Sign in' }).last().click();
  await p.waitForURL((u) => !/onboarding/.test(u.pathname), { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(2500);
}
// Chat bubbles live in the message ScrollView; count exact-text matches above the composer.
// Only bubbles in the message list count: the picker chip and tile sit in the composer at the bottom.
async function countText(p, text) {
  const composerTop = await p.getByPlaceholder(/encouraging note/i).boundingBox().then((b) => (b ? b.y - 120 : 650));
  let n = 0;
  for (const e of await p.getByText(text, { exact: true }).all()) {
    const bx = await e.boundingBox();
    if (bx && bx.y < composerTop) n++;
  }
  return n;
}
async function waitForCount(p, text, n, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await countText(p, text)) >= n) return Date.now() - t0;
    await p.waitForTimeout(25);
  }
  return null;
}

try {
  const a = await makeStudent('Alma Cruz');
  const b = await makeStudent("Ben O'Brien");

  // Friends by code, then a Barkada with both.
  const { data: codeA } = await a.c.rpc('my_friend_code', { regenerate: false });
  const { data: req, error: reqErr } = await b.c.rpc('send_friend_request_by_code', { p_code: codeA });
  if (reqErr) throw reqErr;
  const { error: accErr } = await a.c.rpc('respond_friend_request', { p_friendship_id: req.id, p_accept: true });
  if (accErr) throw accErr;
  const { data: arch, error: archErr } = await a.c.rpc('create_archipelago', { p_name: `Barkada ${run}`, p_friend_ids: [b.id] });
  if (archErr) throw archErr;
  const { data: kapB } = await b.c.rpc('get_my_archipelagos');
  const inv = kapB?.incoming_invites?.find((i) => i.archipelago_id === arch.id);
  await b.c.rpc('respond_archipelago_invite', { p_invite_id: inv.id, p_accept: true });
  const conv = arch.conversation_id;
  log('Setup: two students share a Barkada chat', !!conv, conv);

  const A = await phone();
  const B = await phone();
  await signIn(A.p, a.email);
  await signIn(B.p, b.email);
  await A.p.goto(`${BASE}/chat/${conv}`);
  await B.p.goto(`${BASE}/chat/${conv}`);
  await A.p.waitForTimeout(4000);
  await B.p.waitForTimeout(4000);

  // ── 1. Sticker: tap the Paty face (the biggest part of the tile) ──
  const STICKER = 'Lock in time';
  const pickTile = A.p.getByText(STICKER, { exact: true }).last().locator('xpath=..');
  const before = await countText(A.p, STICKER);
  const tileBox = await pickTile.boundingBox();
  // Upper third of the tile = the Paty face, not the label.
  await A.p.touchscreen.tap(tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 3);
  const faceMs = await waitForCount(A.p, STICKER, before + 1, 3000);
  log('Sticker: tap on Paty face shows bubble for sender within 300 ms', faceMs !== null && faceMs <= 300, faceMs === null ? 'no bubble after 3 s' : `${faceMs} ms`);

  // ── 1b. Sticker: two different stickers tapped back to back both send ──
  const S1 = 'Ace work!';
  const S2 = 'Study break?';
  const b1 = await countText(A.p, S1);
  const b2 = await countText(A.p, S2);
  await A.p.getByText(S1, { exact: true }).last().tap();
  await A.p.waitForTimeout(60);
  await A.p.getByText(S2, { exact: true }).last().tap();
  const r1 = await waitForCount(A.p, S1, b1 + 1, 3000);
  const r2 = await waitForCount(A.p, S2, b2 + 1, 3000);
  log('Sticker: rapid second tap is not dropped', r1 !== null && r2 !== null, `first ${r1 ?? 'missing'}, second ${r2 ?? 'missing'}`);

  // ── 2. Quick Cheer text ──
  await A.p.getByText('Quick cheers', { exact: true }).tap();
  await A.p.waitForTimeout(300);
  const PHRASE = 'Nice job on today’s streak!';
  await A.p.getByText(PHRASE, { exact: true }).last().tap();
  await A.p.waitForTimeout(1500);
  const phraseWidth = async (p) => {
    const els = await p.getByText(PHRASE, { exact: true }).all();
    let best = 0;
    for (const e of els) {
      const bx = await e.boundingBox();
      if (bx && bx.y < 600) best = Math.max(best, bx.width); // bubble, not the picker chip
    }
    return best;
  };
  const wA = await phraseWidth(A.p);
  log('Cheer: sender sees the phrase text next to the star', wA > 40, `text width ${wA}px`);
  await A.p.screenshot({ path: `${OUT}/barkada-sender.png` });

  // ── Recipient, live ──
  await B.p.waitForTimeout(2500);
  const recvSticker = await countText(B.p, STICKER);
  const wB = await phraseWidth(B.p);
  log('Recipient sees the sticker live', recvSticker >= 1, `${recvSticker} bubble(s)`);
  log('Recipient sees the cheer text live', wB > 40, `text width ${wB}px`);
  await B.p.screenshot({ path: `${OUT}/barkada-recipient.png` });

  // ── After reopening ──
  for (const [who, P] of [['sender', A.p], ['recipient', B.p]]) {
    await P.goto(`${BASE}/home`);
    await P.waitForTimeout(1500);
    await P.goto(`${BASE}/chat/${conv}`);
    await P.waitForTimeout(4000);
    const n = await countText(P, STICKER);
    const w = await phraseWidth(P);
    log(`Reopen (${who}): sticker present exactly once`, n === 1, `${n}`);
    log(`Reopen (${who}): cheer text visible`, w > 40, `text width ${w}px`);
    await P.screenshot({ path: `${OUT}/barkada-reopen-${who}.png` });
  }

  // Duplicate check on the server.
  const { data: rows } = await a.c.from('messages').select('kind, body').eq('conversation_id', conv).neq('kind', 'system');
  const summary = (rows ?? []).map((r) => `${r.kind}:${r.body}`).join(' | ');
  log('Server has one row per send (4 sends)', (rows ?? []).length === 4, summary);

  await A.ctx.close();
  await B.ctx.close();
} catch (e) {
  log('Run aborted', false, e?.message?.split('\n')[0] ?? String(e));
  for (const [i, pg] of (globalThis.__pages ?? []).entries()) await pg.screenshot({ path: `${OUT}/barkada-abort-${i}.png` }).catch(() => {});
} finally {
  for (const u of accounts) {
    const { error } = await u.c.functions.invoke('delete-account', { body: {} });
    if (error) console.log(`cleanup failed for ${u.email}: ${error.message}`);
  }
  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (consoleErrors.length) console.log(`console errors:\n  ${[...new Set(consoleErrors)].slice(0, 10).join('\n  ')}`);
  process.exit(failed ? 1 : 0);
}
