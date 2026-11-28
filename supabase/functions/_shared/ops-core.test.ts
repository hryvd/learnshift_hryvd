// node --test supabase/functions/_shared/ops-core.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  classify,
  classifyApp,
  cleanClientReport,
  clientIssue,
  maskIp,
  normalizePath,
  sanitize,
  shellOf,
} from './ops-core.ts';

test('sanitize removes credentials and personal data', () => {
  const s = sanitize(
    'Bearer abcdefghijklmnop token=xyz123 email maria.santos@gmail.com from 203.177.12.99 key sb_secret_abcdefghijkl jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop phone 09171234567 "password":"hunter2"',
  );
  assert.ok(!s.includes('abcdefghijklmnop'));
  assert.ok(!s.includes('xyz123'));
  assert.ok(!s.includes('maria.santos'));
  assert.ok(s.includes('m•••@gmail.com'));
  assert.ok(s.includes('203.177.12.0'));
  assert.ok(!s.includes('sb_secret_abcdefghijkl'));
  assert.ok(!s.includes('eyJhbGci'));
  assert.ok(!s.includes('09171234567'));
  assert.ok(!s.includes('hunter2'));
  assert.equal(sanitize(s), s, 'idempotent');
});

test('normalizePath strips ids, numbers and query values', () => {
  assert.equal(
    normalizePath('/rest/v1/profiles?id=eq.6f1c2d3e-1111-2222-3333-444455556666&select=*&apikey=abc'),
    '/rest/v1/profiles?id&select',
  );
  assert.equal(normalizePath('/storage/v1/object/module-sources/6f1c2d3e-1111-2222-3333-444455556666/12'), '/storage/v1/object/module-sources/:id/:n');
});

test('classifyApp uses the LearnShift client token, then the user agent', () => {
  assert.equal(classifyApp('okhttp/4.9.2', 'supabase-js-react-native/2.119.0'), 'android');
  assert.equal(classifyApp('Expo/1017894 CFNetwork/3826 Darwin/24.6.0', null), 'ios');
  assert.equal(classifyApp('Mozilla/5.0 (Windows NT 10.0)', 'supabase-js-web/2.119.0'), 'web');
  assert.equal(classifyApp('Mozilla/5.0 (Windows NT 10.0)', 'supabase-js-web/2.119.0 learnshift/teacher-web@1.0.0 (installed; windows)'), 'teacher-web');
  assert.equal(classifyApp('okhttp/4.9.2', 'supabase-js-react-native/2.119.0 learnshift/mobile@1.0.0 (native; android)'), 'android');
  assert.equal(classifyApp('node', 'supabase-js/2.119.0; runtime=node; runtime-version=24.16.0'), 'script');
  assert.equal(classifyApp('Deno/2.1.4 (variant; SupabaseEdgeRuntime/1.79.1)', null), 'server');
  assert.equal(shellOf('supabase-js-web/2.119.0 learnshift/teacher-web@1.0.0 (installed; windows)'), 'installed');
});

test('edge 5xx from an app becomes a high issue; same path groups together', () => {
  const mk = (id: string, uid: string) =>
    classify({
      id,
      timestamp: '2026-11-28T07:27:26.958000',
      source: 'edge_logs',
      attrs: {
        'response.status_code': '500',
        'request.method': 'POST',
        'request.path': '/rest/v1/rpc/decide_request',
        'request.headers.user_agent': 'okhttp/4.9.2',
        'request.sb.auth_user': uid,
      },
    });
  const a = mk('1', '6f1c2d3e-1111-2222-3333-444455556666');
  const b = mk('2', '7f1c2d3e-1111-2222-3333-444455556666');
  assert.equal(a.app, 'android');
  assert.equal(a.env, 'production');
  assert.equal(a.issue?.severity, 'high');
  assert.equal(a.issue?.feature, 'Extra-time requests');
  assert.equal(a.issue?.fingerprint, b.issue?.fingerprint);
  assert.match(a.issue?.hypothesis ?? '', /^Hypothesis:/);
});

test('script (backend test) traffic never opens production issues', () => {
  const c = classify({
    id: '1',
    timestamp: '2026-11-28T07:27:26Z',
    source: 'edge_logs',
    attrs: {
      'response.status_code': '500',
      'request.path': '/rest/v1/rpc/decide_request',
      'request.headers.user_agent': 'node',
      'request.headers.x_client_info': 'supabase-js/2.119.0; runtime=node; runtime-version=24.16.0',
    },
  });
  assert.equal(c.env, 'test');
  assert.equal(c.issue, null);
});

test('failed password sign-in becomes an auth failure event, not an issue', () => {
  const c = classify({
    id: '1',
    timestamp: '2026-11-28T11:08:11Z',
    source: 'auth_logs',
    severity_text: 'WARNING',
    event_message: '{"component":"api","error":"400: Invalid login credentials","error_code":"invalid_credentials","grant_type":"password","level":"warning","msg":"400: Invalid login credentials"}',
    attrs: { status: '400', path: '/token', grant_type: 'password', remote_addr: '203.177.12.99' },
  });
  assert.equal(c.auth?.outcome, 'failure');
  assert.equal(c.auth?.errorCode, 'invalid_credentials');
  assert.equal(c.auth?.ipMasked, '203.177.12.0');
  assert.equal(c.issue, null);
});

test('postgres: intentional RPC validation is not an issue; constraint violations are', () => {
  const raised = classify({
    id: '1', timestamp: '2026-11-28T07:27:15Z', source: 'postgres_logs', severity_text: 'ERROR',
    event_message: 'Only guardians can link to a student',
    attrs: { 'parsed.error_severity': 'ERROR', 'parsed.sql_state_code': '42501' },
  });
  assert.equal(raised.issue, null);
  for (const msg of ['Messaging is switched off by your guardian', 'Please keep messages kind and respectful', 'Not authorized']) {
    const c = classify({ id: msg, timestamp: '2026-11-28T07:27:15Z', source: 'postgres_logs', severity_text: 'ERROR', event_message: msg, attrs: { 'parsed.error_severity': 'ERROR', 'parsed.sql_state_code': '42501' } });
    assert.equal(c.issue, null, msg);
  }
  const sys = classify({ id: 'x', timestamp: '2026-11-28T07:27:15Z', source: 'postgres_logs', severity_text: 'ERROR', event_message: 'permission denied for table profiles', attrs: { 'parsed.error_severity': 'ERROR', 'parsed.sql_state_code': '42501' } });
  assert.equal(sys.issue?.category, 'db-permission');
  const constraint = classify({
    id: '2', timestamp: '2026-11-28T07:27:16Z', source: 'postgres_logs', severity_text: 'ERROR',
    event_message: 'new row for relation "classes" violates check constraint "classes_grade_check"',
    attrs: { 'parsed.error_severity': 'ERROR', 'parsed.sql_state_code': '23514' },
  });
  assert.equal(constraint.issue?.category, 'db-constraint');
  assert.equal(constraint.issue?.feature, 'Classes');
});

test('client reports are validated, sanitized and grouped by message + top frame', () => {
  const now = new Date('2026-11-29T00:00:00Z');
  const r1 = cleanClientReport({
    kind: 'error', app: 'teacher-web', shell: 'installed', platform: 'windows', version: '1.0.0',
    route: '/teacher/modules?id=123', message: 'TypeError: Cannot read properties of undefined (reading "map") for jo@school.ph',
    stack: 'TypeError: x\n    at ModuleList (https://learnshift--teacher.expo.app/_expo/static/js/web/entry-abc.js:12:345)\n    at div',
    fatal: true, ts: '2026-11-28T23:59:00Z',
  }, now)!;
  const r2 = cleanClientReport({ ...r1, message: 'TypeError: Cannot read properties of undefined (reading "map") for ana@school.ph', ts: '2026-11-28T23:59:30Z' }, now)!;
  assert.equal(r1.route, '/teacher/modules?id');
  assert.ok(!r1.message?.includes('jo@school.ph'));
  assert.equal(r1.severity, 'critical');
  assert.equal(r1.fingerprint, r2.fingerprint);
  const iss = clientIssue(r1);
  assert.equal(iss.feature, 'Quiz studio');
  assert.equal(iss.severity, 'high');
  assert.equal(cleanClientReport({ kind: 'nope' }, now), null);
  assert.equal(cleanClientReport({ kind: 'session_start', ts: '2020-01-01T00:00:00Z' }, now)!.ts, now.toISOString());
});

test('maskIp', () => {
  assert.equal(maskIp('2001:db8:85a3:0:0:8a2e:370:7334'), '2001:db8:85a3::');
  assert.equal(maskIp('garbage'), null);
});
