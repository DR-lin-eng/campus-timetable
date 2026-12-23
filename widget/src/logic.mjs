// 小组件纯逻辑：渲染层与 node --test 共用，不依赖浏览器或 Electron。

export const DEFAULT_SETTINGS = {
  server: 'http://127.0.0.1:3000', // Electron 默认；浏览器预览模式默认改为同源 ''
  demo: false,
  theme: 'auto', // auto | light | dark
  weekMode: 'auto', // auto 跟随本周 | manual 固定周
  week: 1,
  opacity: 1, // 0.5–1
  alwaysOnTop: true,
  clickThrough: false,
  showTeacher: true
};

export const THEMES = ['auto', 'light', 'dark'];
export const WEEK_MODES = ['auto', 'manual'];
const CN_WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

const bool = (value, fallback) => (value === true || value === 'true' ? true : value === false || value === 'false' ? false : fallback);

// 合并并收敛设置；base 提供缺省值（浏览器与 Electron 的 server 缺省不同）。
export function sanitizeSettings(patch = {}, base = DEFAULT_SETTINGS) {
  const merged = { ...base, ...(patch || {}) };
  const out = { ...merged };
  if (typeof out.server !== 'string') out.server = base.server ?? '';
  out.server = out.server.trim().replace(/\/+$/, '');
  out.demo = bool(out.demo, base.demo ?? false);
  if (!THEMES.includes(out.theme)) out.theme = 'auto';
  if (!WEEK_MODES.includes(out.weekMode)) out.weekMode = 'auto';
  out.week = Number.isInteger(out.week) && out.week >= 1 && out.week <= 60 ? out.week : base.week ?? 1;
  out.opacity = Math.min(1, Math.max(0.5, Number(out.opacity) || 1));
  out.alwaysOnTop = bool(out.alwaysOnTop, true);
  out.clickThrough = bool(out.clickThrough, false);
  out.showTeacher = bool(out.showTeacher, true);
  return out;
}

// past | active | future，按合并后的起止时间判断。
export function courseState(course, now) {
  const start = Date.parse(course.startsAt);
  const end = Date.parse(course.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'future';
  if (now >= end) return 'past';
  if (now >= start) return 'active';
  return 'future';
}

export function countdownText(ms) {
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 1) return '即将开始';
  if (minutes < 60) return `还有 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `还有 ${hours} 小时 ${rest} 分` : `还有 ${hours} 小时`;
}

export function remainingText(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  if (minutes < 60) return `剩余 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `剩余 ${hours} 小时 ${rest} 分` : `剩余 ${hours} 小时`;
}

export function sortCourses(courses) {
  return [...(courses || [])].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.startPeriod - b.startPeriod);
}

export function todayList(data, today) {
  return sortCourses((data?.courses || []).filter((course) => course.date === today));
}

export function upcomingFrom(list, now) {
  return (list || []).find((course) => courseState(course, now) === 'future') || null;
}

// 今天没有剩余课程时，找下一个有课的日期做预告。
// 返回 { date, label, diffDays, courses } 或 null。
export function nextDayPreview(data, today, limit = 3) {
  const courses = data?.courses || [];
  const dates = [...new Set(courses.map((course) => course.date).filter((date) => date && date > today))].sort();
  if (!dates.length) return null;
  const date = dates[0];
  const weekday = data?.days?.find((day) => day.date === date)?.weekday;
  const diffDays = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  const label = diffDays === 1 ? '明天' : weekday ? `周${CN_WEEKDAY[weekday % 7]}` : fmtDate(date);
  return { date, label, diffDays, courses: sortCourses(courses.filter((course) => course.date === date)).slice(0, limit) };
}

export function periodLabel(course) {
  return course.startPeriod === course.endPeriod ? `第 ${course.startPeriod} 节` : `第 ${course.startPeriod}–${course.endPeriod} 节`;
}

export function fmtDate(date) {
  return date ? date.slice(5).replace('-', '.') : '—';
}

// 北京时间日期串 YYYY-MM-DD（与网页端一致）。
export function shanghaiDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// 与网页端相同的课程配色。
export function palette(name) {
  let sum = 0;
  for (const ch of String(name)) sum += ch.codePointAt(0);
  return ['sage', 'lavender', 'sand', 'blue'][sum % 4];
}
