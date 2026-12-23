import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DEFAULT_PERIODS, validatePeriods, courseName } from './schedule.mjs';
const portalHost = new URL(process.env.SCHOOL_PORTAL_URL || "https://portal.gzist.edu.cn").hostname;
const academicHost = new URL(process.env.SCHOOL_ACADEMIC_URL || "http://jw.gzist.edu.cn").hostname;


export function defaultConfig() {
  return {
    display: { title: '我的课表', subtitle: '示例高校 · 每一节，都心中有数', showTeacher: true, showClass: false },
    school: { cardId: '00000000000000000000000000000000', campusId: '1' },
    timetable: { periods: structuredClone(DEFAULT_PERIODS), autoPeriods: true },
    selfStudy: { manualNames: [] },
    bark: { enabled: false, server: 'https://api.day.app', minutesBefore: 15, sound: 'bell', group: '课表提醒' },
  };
}

export class Store {
  constructor(directory, masterKey = process.env.MASTER_KEY) {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const keyFile = join(this.directory, 'master.key');
    if (masterKey) {
      if (!/^[a-f\d]{64}$/i.test(masterKey)) throw new Error('MASTER_KEY 必须是 64 位十六进制字符串');
      this.key = Buffer.from(masterKey, 'hex');
    } else {
      if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
      this.key = readFileSync(keyFile);
      if (this.key.length !== 32) throw new Error('数据加密密钥格式错误');
      chmodSync(keyFile, 0o600);
    }
    this.path = join(this.directory, 'state.json');
    this.state = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : { version: 1, config: defaultConfig(), cache: {}, academic: {}, sent: {}, status: {} };
    if (this.state.version !== 1) throw new Error('不支持的数据文件版本');
    this.state.calendars ||= {};
    this.secrets = this.state.sealed ? this.unseal(this.state.sealed) : {};
  }

  seal(value) {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const content = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64');
  }

  unseal(value) {
    try {
      const bytes = Buffer.from(value, 'base64'); const decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
    } catch { throw new Error('无法解密配置，请恢复对应 master.key 或 MASTER_KEY'); }
  }

  save() {
    this.state.sealed = this.seal(this.secrets);
    const temporary = `${this.path}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(temporary, this.path);
    chmodSync(this.path, 0o600);
  }

  adminView() {
    const session = this.secrets.portalSession;
    const cookies = session?.cookies?.cookies || [];
    const schoolSession = { stored: Boolean(session), portalCookies: cookies.some(c => c.domain === portalHost), academicCookies: cookies.some(c => c.domain === academicHost), loginMethod: session?.info?.loginMethod || 'saved', authenticatedAt: session?.info?.authenticatedAt || null, validatedAt: session?.info?.validatedAt || null, jwValidatedAt: session?.info?.jwValidatedAt || null };
    return { config: this.state.config, username: this.secrets.username || '', hasPassword: Boolean(this.secrets.password), hasBarkKey: Boolean(this.secrets.barkKey), schoolSession, status: this.state.status, academic: this.state.academic[this.state.status.term] || null, notificationLog: Object.values(this.state.sent).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12) };
  }

  update(input) {
    if (!input || typeof input !== 'object') throw new Error('配置格式无效');
    const next = structuredClone(this.state.config);
    const string = (value, limit, label) => { if (typeof value !== 'string' || value.length > limit) throw new Error(`${label}格式无效`); return value.trim(); };
    const bool = (value) => { if (typeof value !== 'boolean') throw new Error('开关值必须是布尔值'); return value; };
    if (input.display) {
      next.display.title = string(input.display.title, 40, '标题') || '我的课表';
      next.display.subtitle = string(input.display.subtitle, 100, '副标题');
      next.display.showTeacher = bool(input.display.showTeacher);
      next.display.showClass = bool(input.display.showClass);
    }
    if (input.school) {
      const cardId = string(input.school.cardId, 64, '课表卡片');
      const campusId = string(input.school.campusId, 8, '校区');
      if (!/^[a-f0-9]{32}$/i.test(cardId) || !/^\d+$/.test(campusId)) throw new Error('课表卡片 ID 或校区 ID 无效');
      next.school = { cardId, campusId };
    }
    if (input.timetable) {
      validatePeriods(input.timetable.periods);
      next.timetable = { autoPeriods: bool(input.timetable.autoPeriods), periods: input.timetable.periods.map(({ number, start, end }) => ({ number, start, end })) };
    }
    if (input.selfStudy) {
      if (!Array.isArray(input.selfStudy.manualNames) || input.selfStudy.manualNames.length > 100 || input.selfStudy.manualNames.some((n) => typeof n !== 'string' || n.length > 120)) throw new Error('自修名单格式无效');
      next.selfStudy.manualNames = [...new Set(input.selfStudy.manualNames.map(courseName).filter(Boolean))];
    }
    if (input.bark) {
      const bark = input.bark; const server = string(bark.server, 250, 'Bark 地址'); let url;
      try { url = new URL(server); } catch { throw new Error('Bark 地址必须是 HTTPS 地址'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/?$/.test(url.pathname)) throw new Error('Bark 地址只填写 HTTPS 域名，例如 https://api.day.app');
      if (!Number.isInteger(bark.minutesBefore) || bark.minutesBefore < 1 || bark.minutesBefore > 120) throw new Error('提醒时间须在 1–120 分钟之间');
      if (!['bell', 'default', 'minuet', 'alarm', 'silence'].includes(bark.sound)) throw new Error('不支持的提醒铃声');
      next.bark = { enabled: bool(bark.enabled), server: url.origin, minutesBefore: bark.minutesBefore, sound: bark.sound, group: string(bark.group, 60, '分组') || '课表提醒' };
    }
    const secrets = { ...this.secrets };
    if (input.username !== undefined) secrets.username = string(input.username, 80, '账号');
    if (secrets.username !== this.secrets.username) delete secrets.password;
    if (input.password) secrets.password = string(input.password, 256, '密码');
    if (input.barkKey) secrets.barkKey = string(input.barkKey, 256, 'Bark Key');
    if (input.clearBarkKey === true) { delete secrets.barkKey; next.bark.enabled = false; }
    const accountChanged = secrets.username !== this.secrets.username || secrets.password !== this.secrets.password || next.school.cardId !== this.state.config.school.cardId || next.school.campusId !== this.state.config.school.campusId;
    if (next.bark.enabled && !secrets.barkKey) throw new Error('请先配置 Bark 设备 Key');
    this.state.config = next; this.secrets = secrets;
    if (accountChanged) {
      delete this.secrets.portalSession;
      this.state.cache = {}; this.state.academic = {}; this.state.calendars = {}; this.state.status = {}; this.state.sent = {};
    }
    this.save();
    return { accountChanged };
  }
}
