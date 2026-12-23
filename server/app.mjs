import express from 'express';
import { randomBytes, createHash, timingSafeEqual, scryptSync } from 'node:crypto';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { CaptchaRequired } from './portal.mjs';
import { sendBark } from './bark.mjs';

export function createApp({ store, service, adminPassword = process.env.ADMIN_PASSWORD, publicOrigin = process.env.PUBLIC_ORIGIN, distDir, trustProxy = process.env.TRUST_PROXY === 'true' }) {
  const app = express(); app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1);
  const adminReady = typeof adminPassword === 'string' && adminPassword.length >= 12;
  const salt = randomBytes(32); const passwordHash = adminReady ? scryptSync(adminPassword, salt, 32) : null;
  const sessions = new Map(); const attempts = new Map(); const rates = new Map();
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const secure = Boolean(publicOrigin?.startsWith('https://'));
  const sessionDuration = 8 * 3600000;
  const adminView = () => ({ ...store.adminView(), runtime: service.adminStatus(), ocrEnabled: Boolean(service.client.ocrUrl) });
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
    if (secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '48kb', type: 'application/json' }));

  function originCheck(req, res, next) {
    const origin = req.get('Origin');
    const expected = publicOrigin || `${req.protocol}://${req.get('Host')}`;
    if (origin && origin !== expected) return res.status(403).json({ error: '请求来源不匹配' });
    if (req.get('Sec-Fetch-Site') === 'cross-site') return res.status(403).json({ error: '不允许跨站操作' });
    next();
  }

  function requireAdmin(req, res, next) {
    const token = /(?:^|;\s*)timetable_session=([a-f\d]{64})(?:;|$)/.exec(req.get('Cookie') || '')?.[1];
    const session = token ? sessions.get(hash(token)) : null;
    if (!session || session.expiresAt <= Date.now()) return res.status(401).json({ error: '请先登录后台' });
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-CSRF-Token') !== session.csrf) return res.status(403).json({ error: '会话验证失败，请刷新页面' });
    req.adminSession = session; req.sessionKey = hash(token); next();
  }

  function cleanMaps() {
    const now = Date.now();
    for (const [key, value] of sessions) if (value.expiresAt <= now) sessions.delete(key);
    for (const map of [attempts, rates]) for (const [key, value] of map) if (value.until <= now) map.delete(key);
  }

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/public', (req, res, next) => {
    cleanMaps();
    const key = req.ip; const rate = rates.get(key) || { count: 0, until: Date.now() + 60000 };
    if (++rate.count > 120) return res.status(429).json({ error: '查询过于频繁，请稍后重试' });
    rates.set(key, rate);
    next();
  });
  function scheduleQuery(req, res, next) {
    const raw = req.query.week;
    if (raw !== undefined && (typeof raw !== 'string' || !/^\d{1,2}$/.test(raw) || Number(raw) < 1 || Number(raw) > 60)) return res.status(400).json({ error: '周次无效' });
    if (req.query.demo !== undefined && !['0', '1'].includes(req.query.demo)) return res.status(400).json({ error: '示例参数无效' });
    next();
  }
  app.get('/api/public/schedule/range', scheduleQuery, async (req, res) => {
    const count = req.query.count;
    if (count !== undefined && (typeof count !== 'string' || !/^\d{1,2}$/.test(count) || Number(count) < 1 || Number(count) > 60)) return res.status(400).json({ error: '周数无效' });
    try { res.json(await service.publicRange(req.query.week ? Number(req.query.week) : undefined, count ? Number(count) : 4, req.query.demo === '1')); }
    catch { res.status(503).json({ error: '多周课表暂时不可用，请稍后再试' }); }
  });
  app.get('/api/public/schedule', scheduleQuery, async (req, res) => {
    const raw = req.query.week;
    try { res.json(await service.publicSchedule(raw ? Number(raw) : undefined, req.query.demo === '1')); }
    catch { res.status(503).json({ error: '课表暂时不可用，请稍后再试' }); }
  });

  app.post('/api/admin/login', originCheck, (req, res) => {
    cleanMaps();
    if (!adminReady) return res.status(503).json({ error: '请先在服务器 .env 设置至少 12 位 ADMIN_PASSWORD，并重启服务' });
    const key = req.ip; const attempt = attempts.get(key) || { count: 0, until: Date.now() + 15 * 60000 };
    if (attempt.count >= 8) return res.status(429).json({ error: '登录尝试过多，请 15 分钟后重试' });
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length > 1024 || !timingSafeEqual(scryptSync(password, salt, 32), passwordHash)) {
      attempt.count++; attempts.set(key, attempt); return res.status(401).json({ error: '后台密码不正确' });
    }
    attempts.delete(key);
    if (sessions.size >= 100) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString('hex'); const csrf = randomBytes(24).toString('hex');
    sessions.set(hash(token), { csrf, expiresAt: Date.now() + sessionDuration });
    res.cookie('timetable_session', token, { httpOnly: true, sameSite: 'strict', secure, maxAge: sessionDuration, path: '/api/admin' });
    res.json({ csrf });
  });

  app.use('/api/admin', originCheck, requireAdmin);
  app.get('/api/admin/session', (req, res) => res.json({ csrf: req.adminSession.csrf }));
  app.post('/api/admin/logout', (req, res) => {
    service.cancelQr(req.sessionKey);
    sessions.delete(req.sessionKey); res.clearCookie('timetable_session', { path: '/api/admin', httpOnly: true, sameSite: 'strict', secure }); res.json({ ok: true });
  });
  app.get('/api/admin/config', (_req, res) => res.json(adminView()));
  app.put('/api/admin/config', (req, res) => {
    try { const { accountChanged } = store.update(req.body); if (accountChanged) service.reset(); res.json({ ok: true, ...adminView() }); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.post('/api/admin/sync', async (req, res) => {
    const answer = req.body?.answer;
    if (answer && (typeof answer.code !== 'string' || answer.code.length > 16 || typeof answer.id !== 'string' || answer.id.length > 64)) return res.status(400).json({ error: '验证码格式无效' });
    try { await service.sync(answer); res.json({ ok: true, ...adminView() }); }
    catch (error) {
      if (error instanceof CaptchaRequired) res.status(409).json({ error: error.message, challenge: error.challenge });
      else res.status(502).json({ error: error.message });
    }
  });
  app.post('/api/admin/challenge', async (_req, res) => {
    try { res.json({ challenge: await service.client.prepareLogin() }); }
    catch (error) { res.status(502).json({ error: error.message }); }
  });
  app.post('/api/admin/school/qr', async (req, res) => {
    try { res.json(await service.startQr(req.sessionKey)); }
    catch (error) { res.status(502).json({ error: error.message }); }
  });
  app.post('/api/admin/school/qr/:id/poll', async (req, res) => {
    if (!/^[a-f\d]{48}$/.test(req.params.id)) return res.status(400).json({ error: '扫码会话格式无效' });
    try { res.json(await service.pollQr(req.sessionKey, req.params.id)); }
    catch (error) { res.status(409).json({ error: error.message }); }
  });
  app.delete('/api/admin/school/qr/:id', (req, res) => {
    service.cancelQr(req.sessionKey, req.params.id); res.json({ ok: true });
  });
  app.post('/api/admin/bark/test', async (_req, res) => {
    if (!store.secrets.barkKey) return res.status(400).json({ error: '请先保存 Bark 设备 Key' });
    try {
      await sendBark(store.state.config.bark, store.secrets.barkKey, { title: '课间 · 推送连接成功', body: '课前提醒会包含课程、教室与时间。自修课程不会发送上课提醒。', group: store.state.config.bark.group, sound: store.state.config.bark.sound }, service.barkTransport);
      res.json({ ok: true });
    } catch (error) { res.status(502).json({ error: error.message }); }
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));
  if (distDir && existsSync(join(distDir, 'index.html'))) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get(['/', '/admin', '/admin/'], (_req, res) => res.sendFile(join(distDir, 'index.html')));
  }
  app.use((error, _req, res, _next) => res.status(error?.status === 413 ? 413 : 400).json({ error: '请求内容无效或过大' }));
  return app;
}
