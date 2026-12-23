import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../server/store.mjs';
import { TimetableService } from '../server/service.mjs';
import { SYNC_INTERVAL_MS, SYNC_FRESHNESS_MS } from '../server/service.mjs';
import { createApp } from '../server/app.mjs';
import { parseAcademic } from '../server/schedule.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
function temporary(t) { const dir = mkdtempSync(join(tmpdir(), 'kejian-test-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; }

test('账号与 Bark Key 落盘加密，错误密钥不能解密，换账号清除旧课表和会话', (t) => {
  const dir = temporary(t); const store = new Store(dir);
  store.update({ username: 'fixture-campus-account', password: 'fixture-school-secret', barkKey: 'fixture-device-key' });
  const text = readFileSync(store.path, 'utf8');
  for (const secret of ['fixture-campus-account', 'fixture-school-secret', 'fixture-device-key']) assert.equal(text.includes(secret), false);
  const resumed = new Store(dir); assert.equal(resumed.secrets.password, 'fixture-school-secret');
  assert.throws(() => new Store(dir, randomBytes(32).toString('hex')), /无法解密/);
  resumed.state.cache['old'] = {}; resumed.state.academic['old'] = {}; resumed.secrets.portalSession = { user: {} }; resumed.save();
  resumed.update({ username: 'another-fixture' });
  assert.deepEqual(resumed.state.cache, {}); assert.deepEqual(resumed.state.academic, {}); assert.equal(resumed.secrets.portalSession, undefined);
  assert.equal(JSON.stringify(resumed.adminView()).includes('fixture-device-key'), false);
});

test('后台认证、CSRF、来源校验、公开数据隔离与周切换', async (t) => {
  const store = new Store(temporary(t)); const service = new TimetableService(store);
  const app = createApp({ store, service, adminPassword: 'fixture-admin-password' });
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve)); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, options) => fetch(`${base}${path}`, options);
  assert.equal((await call('/api/admin/config')).status, 401);
  let response = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://foreign.example' }, body: JSON.stringify({ password: 'fixture-admin-password' }) }); assert.equal(response.status, 403);
  response = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }) }); assert.equal(response.status, 401);
  response = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'fixture-admin-password' }) });
  assert.equal(response.status, 200); const cookie = response.headers.get('set-cookie').split(';')[0]; const { csrf } = await response.json();
  const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
  response = await call('/api/admin/config', { method: 'PUT', headers, body: '{}' }); assert.equal(response.status, 403);
  response = await call('/api/admin/config', { method: 'PUT', headers: { ...headers, 'X-CSRF-Token': csrf }, body: JSON.stringify({ username: 'fixture-campus', password: 'fixture-secret' }) }); assert.equal(response.status, 200);
  const publicData = await (await call('/api/public/schedule?demo=1&week=6')).json();
  assert.equal(publicData.courses.length, 7); assert.equal(publicData.selfStudyNames.length, 4);
  for (const forbidden of ['fixture-secret', 'fixture-campus', 'csrf', 'cardId', 'portalSession', 'sealed']) assert.equal(JSON.stringify(publicData).includes(forbidden), false);
  assert.equal(publicData.courses[0].className, '');
  const secondWeek = await (await call('/api/public/schedule?demo=1&week=7')).json(); assert.equal(secondWeek.week, 7); assert.notEqual(secondWeek.courses.length, publicData.courses.length);
  assert.equal((await call('/api/public/schedule?week=-1')).status, 400);
  assert.equal((await call('/api/public/schedule?week=6&week=7')).status, 400);
  response = await call('/api/admin/logout', { method: 'POST', headers: { ...headers, 'X-CSRF-Token': csrf } }); assert.equal(response.status, 200);
  assert.equal((await call('/api/admin/config', { headers })).status, 401);
});

function seed(store, now) {
  const at = now.toISOString();
  store.state.status = { term: '2026-2027-1', currentWeek: 6, weekCount: 20, semesterStart: '2026-08-31', lastSyncAt: at, lastAttemptAt: at };
  store.state.cache['2026-2027-1:6'] = { payload: fixture('week-6'), semesterStart: '2026-08-31', at };
  store.state.academic['2026-2027-1'] = { ...parseAcademic(fixture('academic'), '2026-2027-1'), updatedAt: at };
  store.state.config.bark.enabled = true; store.secrets.barkKey = 'fixture-device'; store.save();
}

test('定时任务和重启后的持久去重；自修、旧数据、教务失败均不发出消息', async (t) => {
  const dir = temporary(t); const store = new Store(dir); let now = new Date('2026-10-05T08:05:00+08:00'); seed(store, now);
  const messages = []; const transport = async (_url, options) => { messages.push(JSON.parse(options.body)); return Response.json({ code: 200 }); };
  let service = new TimetableService(store, { now: () => now, barkTransport: transport });
  await Promise.all([service.tick(), service.tick()]); assert.equal(messages.length, 1);
  assert.match(messages[0].title, /数据分析入门/); assert.match(messages[0].body, /9-503/);
  service = new TimetableService(new Store(dir), { now: () => now, barkTransport: transport });
  await service.tick(); assert.equal(messages.length, 1);
  now = new Date('2026-10-05T10:05:00+08:00'); seed(store, now);
  service = new TimetableService(store, { now: () => now, barkTransport: transport });
  await service.tick(); assert.equal(messages.length, 1, '建筑工业化自修未发送');
  now = new Date('2026-10-10T08:05:00+08:00'); seed(store, now);
  store.state.status.academicError = '互认失败'; await service.tick(); assert.equal(messages.length, 1);
  delete store.state.status.academicError; store.state.status.lastSyncAt = '2026-10-01T00:00:00Z'; await service.tick(); assert.equal(messages.length, 1);
});

test('真实抓包响应经完整同步形成当前状态，教务失败后仍显示课表且停推', async (t) => {
  const store = new Store(temporary(t)); store.update({ username: 'fixture-user', password: 'fixture-password' });
  let failAcademic = false;
  const client = { user: { userId: 'fixture-user' }, refreshUser: async () => {}, week: async () => fixture('week-7'), academic: async () => { if (failAcademic) throw new Error('offline'); return { academic: parseAcademic(fixture('academic'), '2026-2027-1'), periods: fixture('periods') }; }, exportSession: () => ({ user: null }) };
  const service = new TimetableService(store, { client, now: () => new Date('2026-10-14T01:00:00Z') });
  const result = await service.sync(); assert.equal(result.week, 7); assert.equal(result.days[2].date, '2026-10-14'); assert.equal(result.selfStudyNames.length, 4);
  failAcademic = true; await service.sync(); assert.ok(store.state.status.academicError); assert.equal(service.pushAllowed(), false);
  assert.ok((await service.publicSchedule()).courses.length > 0);
  assert.equal((await service.publicSchedule()).selfStudyVerified, false);
});

test('自动课表同步每天一次，日内 Bark 检查仍保持可用', async (t) => {
  const dir = temporary(t); const store = new Store(dir); store.update({ username: 'fixture-user', password: 'fixture-password' });
  const now = new Date('2026-10-14T12:00:00+08:00'); let refreshCalls = 0;
  const client = { user: { userId: 'fixture-user' }, refreshUser: async () => { refreshCalls++; }, week: async () => fixture('week-7'), academic: async (term) => ({ academic: { ...parseAcademic(fixture('academic'), term), updatedAt: now.toISOString() }, periods: fixture('periods') }), exportSession: () => ({}) };
  const service = new TimetableService(store, { client, now: () => now });
  store.state.status.lastAttemptAt = new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString(); store.save();
  await service.tick(); assert.equal(refreshCalls, 0, '23小时内不重复同步');
  store.state.status.lastAttemptAt = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString(); store.save();
  await service.tick(); assert.equal(refreshCalls, 1, '超过一天才同步');
  assert.equal(SYNC_INTERVAL_MS, 24 * 60 * 60 * 1000); assert.equal(SYNC_FRESHNESS_MS, 26 * 60 * 60 * 1000);
});

test('日间同步后的晚课仍会触发 Bark，缓存超过一小时不再误跳过', async (t) => {
  const dir = temporary(t); const store = new Store(dir); store.update({ username: 'fixture-user', password: 'fixture-password' });
  const syncAt = new Date('2026-10-14T05:59:00Z'); const reminderAt = new Date('2026-10-14T10:25:30Z');
  seed(store, syncAt);
  store.state.cache['2026-2027-1:7'] = { payload: fixture('week-7'), semesterStart: '2026-08-31', at: syncAt.toISOString() };
  store.state.status.currentWeek = 7; store.state.status.lastSyncAt = syncAt.toISOString(); store.state.status.lastAttemptAt = syncAt.toISOString();
  store.state.config.bark.enabled = true; store.secrets.barkKey = 'fixture-device'; store.save();
  const calls = []; const service = new TimetableService(new Store(dir), { now: () => reminderAt, barkTransport: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return Response.json({ code: 200 }); } });
  await service.tick();
  assert.equal(calls.length, 1); assert.match(calls[0].body.title, /综合项目实践/); assert.match(calls[0].body.body, /9-203/);
});
