// Isolated browser-test fixture. It never authenticates against a real school.
import express from 'express';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../server/store.mjs';
import { TimetableService } from '../server/service.mjs';
import { createApp } from '../server/app.mjs';
import { CaptchaRequired } from '../server/portal.mjs';
import { parseAcademic } from '../server/schedule.mjs';

const dir = mkdtempSync(join(tmpdir(), 'kejian-ui-'));
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII=';
function fakeClient() {
  return { user: null, polls: 0, fork() { return fakeClient(); }, async createQrLogin() { return { state: 'fixture-ui-qr-state', image, expiresAt: Date.now() + 300000 }; }, async pollQrLogin(_state, username) { if (++this.polls < 2) return { status: 'waiting' }; if (username !== 'fixture-ui-student') throw new Error('扫码账号与已保存的校园账号不一致'); this.user = { userId: username }; return { status: 'authenticated' }; }, async login(_username, _password, answer) { if (answer?.code !== '1234') throw new CaptchaRequired({ id: 'fixture-ui-challenge', image }); this.user = { userId: 'fixture-ui-user' }; }, async prepareLogin() { return { id: 'fixture-ui-challenge', image }; }, async refreshUser() {}, async week(_card, week = 7) { const result = fixture(Number(week) === 6 ? 'week-6' : 'week-7'); result.data.zs = Number(week); return result; }, async academic(term) { return { academic: parseAcademic(fixture('academic'), term), periods: fixture('periods') }; }, exportSession() { return {}; } };
}
class UiService extends TimetableService { reset() { this.epoch++; this.client = fakeClient(); } }
const store = new Store(dir);
const service = new UiService(store, { client: fakeClient(), barkTransport: async () => Response.json({ code: 200 }) });
const app = createApp({ store, service, adminPassword: 'fixture-ui-admin-password', distDir: resolve('dist') });
// 桌面小组件的构建产物也挂到测试服务器（与公开 API 同源），供 Playwright 验证。
const widgetDist = resolve('widget/dist');
if (existsSync(join(widgetDist, 'index.html'))) app.use('/widget', express.static(widgetDist, { maxAge: '1h' }));
const server = app.listen(3099, '127.0.0.1');
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0); }));
