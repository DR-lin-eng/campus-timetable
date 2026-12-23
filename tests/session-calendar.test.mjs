import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.mjs';
import { SchoolClient } from '../server/portal.mjs';
import { TimetableService } from '../server/service.mjs';
import { teachingCalendar, parseAcademic } from '../server/schedule.mjs';
import { createApp } from '../server/app.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII=';
function temporary(t) { const dir = mkdtempSync(join(tmpdir(), 'kejian-calendar-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; }
function school() {
  const state = { scan: true, username: 'fixture-student', calls: [], portalExpired: false, scanBarrier: null };
  const transport = async (input, options) => {
    const url = new URL(input); const path = url.pathname; state.calls.push(`${url.hostname}${path}`);
    const cookie = options.headers.get('Cookie') || '';
    if (path.endsWith('/login')) return new Response('<script src="/assets/js/app.fixture.js"></script>');
    if (path.endsWith('/CreateQRcode')) return Response.json({ uuid: 'fixture-private-qr-state', content: image });
    if (path.endsWith('/CheckScan')) {
      assert.deepEqual(JSON.parse(options.body), { state: 'fixture-private-qr-state' });
      if (state.scanBarrier) await state.scanBarrier;
      return Response.json(state.scan ? { meta: { success: true }, data: { userName: state.username, passWord: 'fixture-temporary-qr-secret', service: 'https://untrusted.example/ignored' } } : { meta: { success: false, message: '未检测到用户登录' }, data: null });
    }
    if (path.endsWith('/v1/tickets')) {
      const form = new URLSearchParams(options.body);
      assert.equal(form.get('username'), 'fixture-student'); assert.equal(form.get('password'), 'fixture-temporary-qr-secret');
      assert.equal(form.get('loginType'), '3'); assert.equal(form.get('service'), encodeURIComponent('https://portal.gzist.edu.cn/shiro-cas'));
      return Response.json({ tgt: 'TGT-fixture-private', ticket: 'ST-fixture-portal' });
    }
    if (path.includes('/v1/tickets/')) return new Response('ST-fixture-jw');
    if (path === '/shiro-cas') { state.portalExpired = false; return new Response('OK', { headers: { 'Set-Cookie': 'Authorization=fixture-portal-cookie; Path=/; Secure; HttpOnly' } }); }
    if (path === '/') return new Response('<script src="/assets/js/app.fixture.js"></script>');
    if (path.endsWith('app.fixture.js')) return new Response('const config={GATEWAY_KEY:"fixture-gateway"}');
    if (path === '/tryLoginUserInfo') return Response.json(cookie.includes('fixture-portal-cookie') && !state.portalExpired ? { meta: { success: true }, data: { userId: 'fixture-student', accessToken: null, tokenId: 'fixture-identity-token' } } : { meta: { success: false } });
    if (path.endsWith('/queryAWeekSchedule')) {
      assert.match(cookie, /fixture-portal-cookie/);
      const week = Number(url.searchParams.get('results')) || 6;
      const payload = fixture(week === 7 ? 'week-7' : 'week-6'); payload.data.zs = week; payload.data.weekcount = 20;
      return Response.json(payload);
    }
    if (path === '/sso/lyiotlogin') return new Response('OK', { headers: { 'Set-Cookie': 'JSESSIONID=fixture-jw-cookie; Path=/; HttpOnly' } });
    if (path.endsWith('cxXsgrkb.html')) return cookie.includes('fixture-jw-cookie') ? Response.json(fixture('academic')) : new Response('<html>login</html>');
    if (path.endsWith('cxRjc.html')) return Response.json(fixture('periods').map(p => ({ xsdj: p.number, qssj: p.start, jssj: p.end })));
    throw new Error(`Unexpected fixture path: ${path}`);
  };
  state.client = new SchoolClient({ transport }); return state;
}

test('扫码仅交换临时凭据，拒绝错号；重启后直接复用门户与教务 Cookie', async () => {
  const mock = school(); const client = mock.client;
  const qr = await client.createQrLogin(); assert.equal(qr.image, image);
  mock.scan = false; assert.equal((await client.pollQrLogin(qr.state, 'fixture-student')).status, 'waiting');
  mock.scan = true; await assert.rejects(client.pollQrLogin(qr.state, 'another-student'), /账号.*不一致/);
  assert.equal(mock.calls.some(c => c.endsWith('/v1/tickets')), false);
  await client.pollQrLogin(qr.state, 'fixture-student');
  await client.academic('2026-2027-1', '1');
  const before = mock.calls.length;
  const resumed = new SchoolClient({ session: client.exportSession(), transport: client.transport });
  await resumed.ensurePortal('fixture-student');
  await resumed.academic('2026-2027-1', '1');
  assert.equal(mock.calls.slice(before).some(c => /tickets|login|CheckScan|kaptcha/.test(c)), false, '不再登录或消耗票据');
  assert.equal(resumed.exportSession().info.loginMethod, 'wechat');
  mock.portalExpired = true; const beforeRenew = mock.calls.length;
  await resumed.ensurePortal('fixture-student');
  assert.equal(mock.calls.slice(beforeRenew).filter(c => c.includes('/v1/tickets/')).length, 1, '门户 Cookie 过期后只用 TGT 恢复');
  assert.equal(mock.calls.slice(beforeRenew).some(c => c.endsWith('/v1/tickets')), false);
});

test('后台扫码需要管理员与 CSRF，绑定会话所有者，成功后加密持久化并缓存整学期', async t => {
  const dir = temporary(t); const store = new Store(dir); store.update({ username: 'fixture-student' });
  const mock = school(); const service = new TimetableService(store, { client: mock.client, now: () => new Date('2026-10-11T23:30:00+08:00') });
  const app = createApp({ store, service, adminPassword: 'fixture-qr-admin-password' });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, options) => fetch(`${base}${path}`, options);
  assert.equal((await call('/api/admin/school/qr', { method: 'POST' })).status, 401);
  const login = async () => {
    const response = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'fixture-qr-admin-password' }) });
    return { Cookie: response.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await response.json()).csrf, 'Content-Type': 'application/json' };
  };
  const headers = await login(); const other = await login();
  assert.equal((await call('/api/admin/school/qr', { method: 'POST', headers: { Cookie: headers.Cookie } })).status, 403);
  const qr = await (await call('/api/admin/school/qr', { method: 'POST', headers, body: '{}' })).json();
  assert.equal(qr.state, undefined); assert.equal(qr.uuid, undefined);
  assert.equal((await call(`/api/admin/school/qr/${qr.id}/poll`, { method: 'POST', headers: other, body: '{}' })).status, 409);
  const result = await (await call(`/api/admin/school/qr/${qr.id}/poll`, { method: 'POST', headers, body: '{}' })).json();
  assert.equal(result.status, 'authenticated'); await service.syncing; await service.warming;
  assert.equal(service.cachedWeeks().length, 20);
  const persisted = new Store(dir);
  assert.equal(persisted.secrets.portalSession.info.loginMethod, 'wechat');
  assert.equal(persisted.secrets.password, undefined);
  const disk = readFileSync(store.path, 'utf8');
  for (const secret of ['fixture-temporary-qr-secret', 'fixture-private-qr-state', 'fixture-portal-cookie', 'fixture-jw-cookie', 'TGT-fixture-private', 'fixture-identity-token']) assert.equal(disk.includes(secret), false);
  const admin = await (await call('/api/admin/config', { headers })).json();
  assert.equal(admin.schoolSession.portalCookies, true); assert.equal(admin.schoolSession.academicCookies, true);
  assert.equal(admin.runtime.cachedWeeks.length, 20);
  const before = mock.calls.length;
  const range = await (await call('/api/public/schedule/range?week=1&count=60')).json();
  assert.equal(range.weeks.length, 20); assert.deepEqual(range.missingWeeks, []); assert.equal(mock.calls.length, before, '公开多周查询不调用学校接口');
  const exposed = JSON.stringify(range); assert.equal(exposed.includes('fixture-student'), false); assert.equal(exposed.includes('fixture-portal-cookie'), false);
  assert.equal((await call('/api/public/schedule/range?count=0')).status, 400);
  assert.equal((await call('/api/public/schedule/range?count=2&count=3')).status, 400);
});

test('取消、过期或配置变化后，迟到的扫码结果不能覆盖学校会话', async t => {
  const store = new Store(temporary(t)); store.update({ username: 'fixture-student' });
  const mock = school(); const service = new TimetableService(store, { client: mock.client });
  let release; mock.scanBarrier = new Promise(resolve => { release = resolve; });
  const qr = await service.startQr('owner'); const polling = service.pollQr('owner', qr.id);
  service.cancelQr('owner', qr.id); release();
  await assert.rejects(polling, /已取消/); assert.equal(store.secrets.portalSession, undefined);
  const expired = await service.startQr('owner'); service.qrSessions.get(expired.id).expiresAt = Date.now() - 1;
  assert.equal((await service.pollQr('owner', expired.id)).status, 'expired');
  const invalid = await service.startQr('owner'); service.reset();
  await assert.rejects(service.pollQr('owner', invalid.id), /不存在/);
});

test('日历在北京时间周一零点推进，跨年有效，学期前后有明确边界', () => {
  assert.equal(teachingCalendar('2026-08-31', 20, new Date('2026-10-11T23:59:59+08:00')).teachingWeek, 6);
  assert.equal(teachingCalendar('2026-08-31', 20, new Date('2026-10-12T00:00:00+08:00')).teachingWeek, 7);
  assert.equal(teachingCalendar('2026-08-31', 20, new Date('2027-01-11T00:00:00+08:00')).teachingWeek, 20);
  assert.equal(teachingCalendar('2026-08-31', 20, new Date('2026-08-30T12:00:00+08:00')).calendarPhase, 'before');
  assert.equal(teachingCalendar('2026-08-31', 20, new Date('2027-01-18T00:00:00+08:00')).calendarPhase, 'after');
});

test('周日同步后跨周自动展示并推送下一周课程，不等下次日更，也不重新请求学校', async t => {
  const store = new Store(temporary(t)); const mock = school();
  const qr = await mock.client.createQrLogin(); await mock.client.pollQrLogin(qr.state, 'fixture-student');
  store.update({ username: 'fixture-student', barkKey: 'fixture-bark-key' }); store.secrets.portalSession = mock.client.exportSession();
  store.state.config.bark.enabled = true;
  let now = new Date('2026-10-11T23:30:00+08:00'); const messages = [];
  const service = new TimetableService(store, { client: mock.client, now: () => now, barkTransport: async (_url, options) => { messages.push(JSON.parse(options.body)); return Response.json({ code: 200 }); } });
  await service.sync(); await service.warming;
  const anchor = store.state.status.semesterStart; const requests = mock.calls.length;
  now = new Date('2026-10-12T18:25:30+08:00');
  const current = await service.publicSchedule(); assert.equal(current.week, 7); assert.equal(current.days[0].date, '2026-10-12');
  await service.tick(); assert.equal(messages.length, 1); assert.match(messages[0].title, /综合项目实践/); assert.match(messages[0].body, /9-203/);
  assert.equal(mock.calls.length, requests); assert.equal(store.state.status.semesterStart, anchor);
  const resumed = new TimetableService(new Store(store.directory), { now: () => now });
  assert.equal((await resumed.publicSchedule()).currentWeek, 7, '重启后仍按持久化锚点推算');
});

test('学校明确拒绝教务授权或暂时故障时，不反复提交密码或丢弃现有 Cookie', async () => {
  const mock = school(); const qr = await mock.client.createQrLogin(); await mock.client.pollQrLogin(qr.state, 'fixture-student');
  const calls = [];
  const transport = async (input, options) => {
    const url = new URL(input); calls.push(url.pathname);
    if (url.pathname.includes('/v1/tickets/')) return Response.json({ meta: { success: true }, data: { code: 'NOAUTHORIZATION', data: 'fixture-private-name' } });
    if (url.pathname.endsWith('cxXsgrkb.html')) return new Response(null, { status: 901 });
    return mock.client.transport(input, options);
  };
  const client = new SchoolClient({ session: mock.client.exportSession(), transport });
  await assert.rejects(client.academic('2026-2027-1', '1', { username: 'fixture-student', password: 'fixture-secret' }), /NOAUTHORIZATION/);
  assert.equal(calls.some(path => path.endsWith('/v1/tickets')), false);
  const offline = new SchoolClient({ session: client.exportSession(), transport: async () => new Response(null, { status: 503 }) });
  await assert.rejects(offline.ensurePortal('fixture-student', 'fixture-secret'), /HTTP 503/);
  assert.equal(offline.exportSession().cookies.cookies.length, client.exportSession().cookies.cookies.length);
});
