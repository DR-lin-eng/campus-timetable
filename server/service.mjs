import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { SchoolClient, CaptchaRequired, SchoolAccessDenied } from './portal.mjs';
import { parseSchedule, parseAcademic, applySelfStudy, shanghaiDate, mondayOf, addDays, teachingCalendar } from './schedule.mjs';
import { dueReminders, notificationKey, barkMessage, sendBark } from './bark.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
export const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SYNC_FRESHNESS_MS = 26 * 60 * 60 * 1000;

export class TimetableService {
  constructor(store, { client, barkTransport, now = () => new Date() } = {}) {
    this.store = store; this.client = client || new SchoolClient({ session: store.secrets.portalSession });
    this.barkTransport = barkTransport; this.now = now;
    this.syncing = null; this.fetching = new Map(); this.ticking = false; this.epoch = 0;
    this.qrSessions = new Map(); this.qrGenerations = new Map(); this.warming = null;
    const { status } = store.state;
    if (status.term && status.semesterStart && !store.state.calendars[status.term]) {
      store.state.calendars[status.term] = { semesterStart: status.semesterStart, weekCount: status.weekCount, establishedAt: status.lastSyncAt };
      store.save();
    }
  }

  reset() { this.epoch++; this.client = new SchoolClient(); this.fetching.clear(); this.qrSessions.clear(); this.qrGenerations.clear(); this.warming = null; }
  configured() { return Boolean(this.store.secrets.username && (this.store.secrets.password || this.store.secrets.portalSession)); }

  calendar() {
    const { state } = this.store; const term = state.status.term;
    return teachingCalendar(state.calendars[term]?.semesterStart || state.status.semesterStart, state.calendars[term]?.weekCount || state.status.weekCount, this.now());
  }

  adminStatus() {
    const { state } = this.store;
    return { syncing: Boolean(this.syncing), cachedWeeks: this.cachedWeeks(), ...(state.status.term ? this.calendar() : {}) };
  }

  cachedWeeks() {
    const { state } = this.store;
    return Object.keys(state.cache).filter(key => key.startsWith(`${state.status.term}:`)).map(key => Number(key.split(':').at(-1))).sort((a, b) => a - b);
  }

  cancelQr(owner, id) {
    if (!id) this.qrGenerations.delete(owner);
    for (const [key, session] of this.qrSessions) if (session.owner === owner && (!id || key === id)) this.qrSessions.delete(key);
  }

  async startQr(owner) {
    if (!this.store.secrets.username) throw new Error('请先填写并保存校园账号，扫码时会核对账号');
    if (this.syncing) throw new Error('课表正在同步，请稍后再扫码');
    this.cancelQr(owner);
    const generation = randomBytes(12).toString('hex'); this.qrGenerations.set(owner, generation);
    for (const [id, session] of this.qrSessions) if (session.expiresAt <= Date.now()) this.qrSessions.delete(id);
    if (this.qrSessions.size >= 20) throw new Error('扫码会话较多，请稍后再试');
    const epoch = this.epoch; const username = this.store.secrets.username;
    const client = this.client.fork();
    const qr = await client.createQrLogin();
    if (epoch !== this.epoch || username !== this.store.secrets.username || this.qrGenerations.get(owner) !== generation) throw new Error('扫码创建已取消或账号配置已变化，请重新扫码');
    const id = randomBytes(24).toString('hex');
    this.qrSessions.set(id, { owner, client, epoch, username, state: qr.state, expiresAt: qr.expiresAt, status: 'waiting', nextPollAt: 0 });
    return { id, image: qr.image, expiresAt: new Date(qr.expiresAt).toISOString(), status: 'waiting' };
  }

  async pollQr(owner, id) {
    const session = this.qrSessions.get(id);
    if (!session || session.owner !== owner) throw new Error('扫码会话不存在，请刷新二维码');
    if (session.epoch !== this.epoch || session.username !== this.store.secrets.username) { this.qrSessions.delete(id); throw new Error('账号配置已变化，请重新扫码'); }
    if (session.status === 'authenticated') return { status: session.status };
    if (session.expiresAt <= Date.now()) { session.status = 'expired'; return { status: 'expired' }; }
    if (session.status !== 'waiting') return { status: session.status };
    if (session.polling) return session.polling;
    if (Date.now() < session.nextPollAt) return { status: 'waiting' };
    session.nextPollAt = Date.now() + 1500;
    session.polling = (async () => {
      try {
        const result = await session.client.pollQrLogin(session.state, session.username);
        if (this.qrSessions.get(id) !== session || session.epoch !== this.epoch || session.username !== this.store.secrets.username || Date.now() >= session.expiresAt) throw new Error('扫码会话已取消或过期，请重新扫码');
        if (result.status === 'authenticated') {
          if (this.syncing) throw new Error('课表正在同步，请稍后重新扫码');
          this.client = session.client;
          this.store.secrets.portalSession = this.client.exportSession();
          this.store.state.status.needsCaptcha = false;
          this.store.state.status.error = null;
          this.store.save();
          session.status = 'authenticated';
          session.state = null;
          this.sync().catch(() => {});
        } else session.status = result.status;
        return { status: session.status };
      } catch (error) { session.status = 'failed'; throw error; }
    })().finally(() => { session.polling = null; });
    return session.polling;
  }

  async sync(answer) {
    if (this.syncing) return this.syncing;
    if (!this.configured()) throw new Error('请先保存校园账号和密码，或使用微信扫码登录');
    this.syncing = this.performSync(answer).finally(() => { this.syncing = null; });
    return this.syncing;
  }

  async performSync(answer) {
    const epoch = this.epoch; const { state, secrets } = this.store; const config = structuredClone(state.config);
    try {
      if (this.client.ensurePortal) await this.client.ensurePortal(secrets.username, secrets.password, answer);
      else if (answer?.code || !this.client.user) await this.client.login(secrets.username, secrets.password, answer);
      else {
        try { await this.client.refreshUser(); }
        catch { await this.client.login(secrets.username, secrets.password, answer); }
      }
      const payload = await this.client.week(config.school.cardId);
      const portalBase = parseSchedule(payload, { periods: config.timetable.periods });
      const semesterStart = state.calendars[portalBase.term]?.semesterStart || addDays(mondayOf(shanghaiDate(this.now())), -(portalBase.week - 1) * 7);
      const base = parseSchedule(payload, { semesterStart, periods: config.timetable.periods });
      let academic = null; let academicError = null; let periods = config.timetable.periods;
      try {
        const result = await this.client.academic(base.term, config.school.campusId, { username: secrets.username, password: secrets.password });
        academic = result.academic;
        if (config.timetable.autoPeriods && result.periods) periods = result.periods;
      } catch (error) { academicError = error instanceof SchoolAccessDenied ? `${error.message}；自动推送已暂停` : '教务互认登录或自修名单同步失败；自动推送已暂停，请重新同步'; }
      if (epoch !== this.epoch) throw new Error('配置已变化，请使用新配置重新同步');
      const at = this.now().toISOString();
      const snapshot = { payload, semesterStart, at };
      state.cache[`${base.term}:${base.week}`] = snapshot;
      state.calendars[base.term] = { ...state.calendars[base.term], semesterStart, weekCount: base.weekCount, establishedAt: state.calendars[base.term]?.establishedAt || at };
      if (academic) state.academic[base.term] = academic;
      // A failed verification is explicit; an old successful list must not silently authorize pushes.
      const calendar = teachingCalendar(semesterStart, base.weekCount, this.now());
      state.status = { ...state.status, term: base.term, currentWeek: calendar.currentWeek, portalWeek: base.week, weekCount: base.weekCount, semesterStart, lastSyncAt: at, lastAttemptAt: at, error: null, academicError, needsCaptcha: false, calendarWarning: calendar.teachingWeek === base.week ? null : `门户报告第 ${base.week} 周，本地按首次同步日历推算为第 ${calendar.teachingWeek} 周，请核对学校是否调整了校历` };
      state.config.timetable.periods = periods;
      secrets.portalSession = this.client.exportSession();
      this.store.save();
      this.warmTerm().catch(() => {});
      return this.publicSnapshot(snapshot);
    } catch (error) {
      if (epoch === this.epoch) {
        state.status.lastAttemptAt = this.now().toISOString();
        state.status.error = error instanceof CaptchaRequired ? '学校会话需要验证码，请在后台点击同步并填写' : error.message;
        state.status.needsCaptcha = error instanceof CaptchaRequired;
        // Retain valid cookies even when a later schedule or JW request fails.
        if (this.client.user && this.client.exportSession) secrets.portalSession = this.client.exportSession();
        this.store.save();
      }
      throw error;
    }
  }

  publicSnapshot(snapshot, demo = false) {
    const { state } = this.store;
    const periods = demo ? fixture('periods') : state.config.timetable.periods;
    let schedule = parseSchedule(snapshot.payload, { semesterStart: snapshot.semesterStart, periods });
    const academic = demo ? parseAcademic(fixture('academic'), schedule.term) : state.academic[schedule.term];
    schedule = applySelfStudy(schedule, academic, demo ? [] : state.config.selfStudy.manualNames);
    const { showTeacher, showClass } = state.config.display;
    const courses = schedule.courses.map((course) => ({ ...course, teacher: showTeacher ? course.teacher : '', className: showClass ? course.className : '' }));
    return { ...schedule, courses, configured: true, demo, availableWeeks: demo ? [6, 7] : undefined, ...(demo ? { currentWeek: 6 } : this.calendar()), cachedWeeks: demo ? [6, 7] : this.cachedWeeks(), updatedAt: snapshot.at, stale: !demo && this.now().getTime() - Date.parse(snapshot.at) > SYNC_INTERVAL_MS, display: state.config.display, selfStudyVerified: schedule.selfStudyVerified && (demo || !state.status.academicError), pushEnabled: !demo && this.pushAllowed(), pushMinutes: state.config.bark.minutesBefore };
  }

  async publicSchedule(requestedWeek, demo = false) {
    if (demo) {
      const week = requestedWeek || 6;
      if (![6, 7].includes(week)) throw new Error('示例只包含第 6、7 周');
      return this.publicSnapshot({ payload: fixture(`week-${week}`), semesterStart: '2026-08-31', at: '2026-10-14T01:00:00.000Z' }, true);
    }
    const { state } = this.store;
    if (!state.status.term) return { configured: this.configured(), ready: false, demo: false, display: state.config.display };
    const week = requestedWeek || this.calendar().currentWeek;
    if (!Number.isInteger(week) || week < 1 || week > state.status.weekCount) throw new Error('周次超出学期范围');
    const key = `${state.status.term}:${week}`;
    const cached = state.cache[key];
    if (cached) return this.publicSnapshot(cached);
    return { configured: this.configured(), ready: false, demo: false, display: state.config.display, term: state.status.term, week, ...this.calendar(), reason: `第 ${week} 周尚未缓存，请管理员同步课表`, cachedWeeks: this.cachedWeeks() };
  }

  async publicRange(startWeek, count = 4, demo = false) {
    const current = await this.publicSchedule(startWeek, demo);
    if (!current.term) return { ...current, weeks: [], missingWeeks: [] };
    const first = startWeek || current.currentWeek;
    const candidates = demo ? [6, 7].filter(w => w >= first && w < first + count) : Array.from({ length: Math.max(0, Math.min(count, current.weekCount - first + 1)) }, (_, i) => first + i);
    const weeks = []; const missingWeeks = [];
    for (const week of candidates) {
      const schedule = await this.publicSchedule(week, demo);
      if (schedule.courses) weeks.push(schedule); else missingWeeks.push(week);
    }
    return { term: current.term, currentWeek: current.currentWeek, semesterStart: current.semesterStart, weekCount: current.weekCount, startWeek: first, endWeek: candidates.at(-1) || first, weeks, missingWeeks, cachedWeeks: current.cachedWeeks };
  }

  async warmTerm() {
    if (this.warming) return this.warming;
    const epoch = this.epoch; const { state } = this.store; const term = state.status.term; const total = state.status.weekCount;
    const operation = (async () => {
      state.status.cacheProgress = { running: true, completed: 0, total, error: null };
      try {
        // Populate the current week first so midnight rollover can use its cache.
        const current = this.calendar().currentWeek;
        const weeks = [current, ...Array.from({ length: total }, (_, i) => i + 1).filter(w => w !== current)];
        for (const week of weeks) {
          if (epoch !== this.epoch || term !== state.status.term) return;
          const cached = state.cache[`${term}:${week}`];
          if (!cached || this.now().getTime() - Date.parse(cached.at) >= SYNC_INTERVAL_MS) await this.fetchWeek(week);
          state.status.cacheProgress.completed++;
        }
        state.status.cacheProgress.updatedAt = this.now().toISOString();
      } catch { if (epoch === this.epoch) state.status.cacheProgress.error = '部分周次缓存未完成；保留已缓存课表，下次同步重试'; }
      finally {
        if (epoch === this.epoch && term === state.status.term) {
          state.status.cacheProgress.running = false;
          if (this.client.exportSession) this.store.secrets.portalSession = this.client.exportSession();
          this.store.save();
        }
      }
    })().finally(() => { if (this.warming === operation) this.warming = null; });
    this.warming = operation;
    return operation;
  }

  async fetchWeek(week) {
    const { state } = this.store; const key = `${state.status.term}:${week}`;
    if (this.fetching.has(key)) return this.fetching.get(key);
    const epoch = this.epoch;
    const operation = (async () => {
      const payload = await this.client.week(state.config.school.cardId, week, state.status.term);
      parseSchedule(payload, { week, term: state.status.term, semesterStart: state.status.semesterStart, periods: state.config.timetable.periods });
      if (epoch !== this.epoch) throw new Error('配置已更新');
      const snapshot = { payload, at: this.now().toISOString(), semesterStart: state.status.semesterStart };
      state.cache[key] = snapshot;
      if (this.client.exportSession) this.store.secrets.portalSession = this.client.exportSession();
      this.store.save();
      return snapshot;
    })().finally(() => { if (this.fetching.get(key) === operation) this.fetching.delete(key); });
    this.fetching.set(key, operation);
    return operation;
  }

  pushAllowed() {
    const { state, secrets } = this.store; const academic = state.academic[state.status.term];
    return Boolean(state.config.bark.enabled && secrets.barkKey && !state.status.error && !state.status.academicError && academic?.verified && academic.term === state.status.term && this.now().getTime() - Date.parse(academic.updatedAt) < SYNC_FRESHNESS_MS && state.status.lastSyncAt && this.now().getTime() - Date.parse(state.status.lastSyncAt) < SYNC_FRESHNESS_MS);
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { state } = this.store;
      const lastAttempt = Date.parse(state.status.lastAttemptAt || 0) || 0;
      if (this.configured() && this.now().getTime() - lastAttempt > SYNC_INTERVAL_MS && (!state.status.needsCaptcha || this.client.ocrUrl)) {
        try { await this.sync(); } catch { /* The admin status contains the sanitized failure. */ }
      }
      if (!this.pushAllowed()) return;
      const epoch = this.epoch; const term = state.status.term;
      const calendar = this.calendar();
      if (calendar.calendarPhase !== 'teaching') return;
      const key = `${term}:${calendar.currentWeek}`; const snapshot = state.cache[key];
      // Daily sync keeps the snapshot authoritative for the whole day. A
      // one-hour cache guard would silently suppress evening reminders after
      // the midday sync completed.
      if (!snapshot || this.now().getTime() - Date.parse(snapshot.at) > SYNC_FRESHNESS_MS) return;
      const schedule = applySelfStudy(parseSchedule(snapshot.payload, { semesterStart: snapshot.semesterStart, periods: state.config.timetable.periods }), state.academic[term], state.config.selfStudy.manualNames);
      const due = dueReminders(schedule, { now: this.now(), minutesBefore: state.config.bark.minutesBefore, sent: state.sent });
      for (const course of due) {
        if (epoch !== this.epoch || !this.pushAllowed()) break;
        // Re-check the live exclusion list immediately before each network send.
        if (applySelfStudy({ courses: [course] }, state.academic[term], state.config.selfStudy.manualNames).courses[0].selfStudy) continue;
        try {
          await sendBark(state.config.bark, this.store.secrets.barkKey, barkMessage(course, state.config.bark), this.barkTransport);
          state.sent[notificationKey(course, term)] = { name: course.name, location: course.location, at: this.now().toISOString(), result: '已发送' };
          state.status.lastPushError = null;
        } catch (error) { state.status.lastPushError = error.message; }
        const cutoff = this.now().getTime() - 45 * 86400000;
        state.sent = Object.fromEntries(Object.entries(state.sent).filter(([, event]) => Date.parse(event.at) >= cutoff));
        this.store.save();
      }
    } finally { this.ticking = false; }
  }
}
