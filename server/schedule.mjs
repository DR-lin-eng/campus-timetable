import { createHash } from 'node:crypto';

// Exact qssj / jssj values from the academic system capture, not guessed bell times.
export const DEFAULT_PERIODS = [
  ['08:20', '09:10'], ['09:10', '10:00'], ['10:20', '11:10'], ['11:10', '12:00'],
  ['14:00', '14:50'], ['14:50', '15:40'], ['16:00', '16:50'], ['16:50', '17:40'],
  ['18:40', '19:40'], ['19:40', '20:00'], ['20:20', '21:00'], ['21:00', '21:40'],
].map(([start, end], index) => ({ number: index + 1, start, end }));

export function shanghaiDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T12:00:00+08:00`) + days * 86400000).toISOString().slice(0, 10);
}

export function mondayOf(date) {
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay() || 7;
  return addDays(date, 1 - day);
}

export function teachingCalendar(semesterStart, weekCount, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(semesterStart || '') || !Number.isInteger(weekCount) || weekCount < 1 || weekCount > 60) throw new Error('学期日历尚未建立');
  const elapsed = Date.parse(`${shanghaiDate(now)}T00:00:00+08:00`) - Date.parse(`${semesterStart}T00:00:00+08:00`);
  if (!Number.isFinite(elapsed)) throw new Error('学期起始日期无效');
  const teachingWeek = Math.floor(elapsed / (7 * 86400000)) + 1;
  return { semesterStart, weekCount, teachingWeek, currentWeek: Math.max(1, Math.min(weekCount, teachingWeek)), calendarPhase: teachingWeek < 1 ? 'before' : teachingWeek > weekCount ? 'after' : 'teaching', weekSource: 'semester-anchor' };
}

function decodeText(value) {
  return String(value ?? '').replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|apos|nbsp|ldquo|rdquo);|&#(?:x[\da-f]+|\d+);/gi, (entity) => {
    const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ', '&ldquo;': '“', '&rdquo;': '”' };
    if (named[entity.toLowerCase()] !== undefined) return named[entity.toLowerCase()];
    const n = entity.toLowerCase().startsWith('&#x') ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).trim();
}

export function courseName(value) {
  return decodeText(value).normalize('NFKC').replace(/^\s*(?:\[自修\]|【自修】|\(自修\))\s*/u, '').replace(/\s+/g, '').trim();
}

export function parseAcademic(payload, term) {
  if (!payload || !Array.isArray(payload.kbList)) throw new Error('教务未返回 kbList，互认登录可能已失效');
  const names = new Map();
  const expected = academicTerm(term);
  for (const row of payload.kbList) {
    if (typeof row.kcmc !== 'string') throw new Error('教务课程名称格式变化，无法确认自修名单');
    if ((row.xnm && String(row.xnm) !== expected.xnm) || (row.xqm && String(row.xqm) !== expected.xqm)) {
      throw new Error('教务课表与门户学期不一致');
    }
    if (/^\s*(?:\[自修\]|【自修】|[（(]自修[）)])/u.test(decodeText(row.kcmc))) {
      const name = courseName(row.kcmc);
      names.set(name, { name, source: '教务 [自修] 标记' });
    }
  }
  return { term, verified: true, names: [...names.values()], updatedAt: new Date().toISOString(), source: '教务课表' };
}

export function academicTerm(term) {
  const match = /^(\d{4})-\d{4}-([123])$/.exec(term || '');
  if (!match) throw new Error('学期格式无效');
  return { xnm: match[1], xqm: { 1: '3', 2: '12', 3: '16' }[match[2]] };
}

export function parsePeriods(rows) {
  if (!Array.isArray(rows) || rows.length !== 12) throw new Error('教务作息不是 12 节，请在后台核对');
  const periods = rows.map((r) => ({ number: Number(r.xsdj || r.jcmc), start: r.qssj, end: r.jssj })).sort((a, b) => a.number - b.number);
  validatePeriods(periods);
  return periods;
}

export function validatePeriods(periods) {
  if (!Array.isArray(periods) || periods.length !== 12) throw new Error('必须填写 12 节课的作息');
  let previousEnd = '';
  for (let i = 0; i < periods.length; i++) {
    const { start, end, number } = periods[i];
    if (number !== i + 1 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start >= end || start < previousEnd) {
      throw new Error(`第 ${i + 1} 节时间无效或与上一节重叠`);
    }
    previousEnd = end;
  }
}

function csvFields(text) {
  const result = []; let value = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted;
    } else if ((text[i] === ',' || text[i] === '，') && !quoted) { result.push(value.trim()); value = ''; }
    else value += text[i];
  }
  if (quoted) throw new Error('课程字段引号不完整');
  result.push(value.trim());
  return result;
}

export function parseCell(raw) {
  if (!raw || !String(raw).trim()) return null;
  const fields = csvFields(String(raw)).map(decodeText);
  if (fields.length < 4 || !fields[0]) throw new Error('课程字段格式变化，预期为课程、地点、班级、老师');
  return { name: fields[0], location: fields[1], className: fields[2], teacher: fields.slice(3).join('、') };
}

export function parseSchedule(payload, { week, term, semesterStart, periods = DEFAULT_PERIODS } = {}) {
  if (!payload?.meta?.success || !Array.isArray(payload?.data?.resultsJsonArr)) throw new Error('门户没有返回有效课表');
  const data = payload.data;
  const resolvedWeek = Number(data.zs);
  const resolvedTerm = `${data.xn}-${Number(data.xn) + 1}-${data.xq}`;
  if (!Number.isInteger(resolvedWeek) || resolvedWeek < 1 || resolvedWeek > 60 || (week && resolvedWeek !== Number(week)) || (term && resolvedTerm !== term)) throw new Error('门户返回的周次或学期与请求不一致');
  const grid = data.resultsJsonArr;
  if (grid.length !== 7 || grid.some((day) => !Array.isArray(day) || day.length !== 12 || day.some((cell) => typeof cell !== 'string'))) throw new Error('门户课表不是 7 天 × 12 节');
  const courses = [];
  grid.forEach((day, dayIndex) => {
    for (let index = 0; index < day.length; index++) {
      const info = parseCell(day[index]);
      if (!info) continue;
      let end = index;
      // Only merge adjacent identical cells on the same day, never across gaps.
      while (end + 1 < day.length && day[end + 1] === day[index]) end++;
      const date = semesterStart ? addDays(semesterStart, (resolvedWeek - 1) * 7 + dayIndex) : null;
      const startTime = periods[index].start;
      const endTime = periods[end].end;
      const id = createHash('sha256').update(JSON.stringify([resolvedTerm, resolvedWeek, dayIndex + 1, index + 1, end + 1, info])).digest('hex').slice(0, 20);
      courses.push({ id, ...info, weekday: dayIndex + 1, startPeriod: index + 1, endPeriod: end + 1, week: resolvedWeek, date, startTime, endTime, startsAt: date ? `${date}T${startTime}:00+08:00` : null, endsAt: date ? `${date}T${endTime}:00+08:00` : null });
      index = end;
    }
  });
  return { term: resolvedTerm, week: resolvedWeek, weekCount: Math.min(60, Math.max(resolvedWeek, Number(data.weekcount) || 20)), semesterStart, courses, periods, days: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, date: semesterStart ? addDays(semesterStart, (resolvedWeek - 1) * 7 + i) : null })) };
}

export function applySelfStudy(schedule, academic, manualNames = []) {
  const names = new Map((academic?.names || []).map((entry) => [courseName(entry.name), entry]));
  for (const name of manualNames) names.set(courseName(name), { name: courseName(name), source: '后台补充' });
  return { ...schedule, selfStudyNames: [...names.values()], selfStudyVerified: Boolean(academic?.verified), courses: schedule.courses.map((course) => ({ ...course, selfStudy: names.has(courseName(course.name)), selfStudySource: names.get(courseName(course.name))?.source || null })) };
}
