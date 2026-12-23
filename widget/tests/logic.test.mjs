import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, sanitizeSettings, courseState, countdownText, remainingText,
  todayList, upcomingFrom, nextDayPreview, periodLabel, shanghaiDate, palette
} from '../src/logic.mjs';

const course = (over = {}) => ({
  id: 'c1', name: '数据分析入门', date: '2026-10-05', weekday: 1,
  startPeriod: 1, endPeriod: 2, startTime: '08:20', endTime: '10:00',
  startsAt: '2026-10-05T08:20:00+08:00', endsAt: '2026-10-05T10:00:00+08:00',
  location: '9-503', teacher: '王老师', selfStudy: false, ...over
});

test('sanitizeSettings：收敛类型、范围与枚举', () => {
  const base = { ...DEFAULT_SETTINGS };
  const s = sanitizeSettings({ server: 'http://127.0.0.1:3000/ ', theme: 'pink', weekMode: 'always', week: 99, opacity: 0.1, demo: 'true', alwaysOnTop: 'yes', clickThrough: 1, showTeacher: 'no' }, base);
  assert.equal(s.server, 'http://127.0.0.1:3000');
  assert.equal(s.theme, 'auto');
  assert.equal(s.weekMode, 'auto');
  assert.equal(s.week, base.week);
  assert.equal(s.opacity, 0.5);
  assert.equal(s.demo, true);
  // 非布尔值（'yes' / 1 / 'no'）一律回退缺省，不做隐式转换。
  assert.equal(s.alwaysOnTop, true);
  assert.equal(s.clickThrough, false);
  assert.equal(s.showTeacher, true);
  assert.equal(sanitizeSettings({ opacity: 2 }, base).opacity, 1);
  assert.equal(sanitizeSettings({ week: 7 }, base).week, 7);
  assert.equal(sanitizeSettings({ server: 123 }, base).server, base.server);
});

test('courseState：按起止时间区分过去、进行中、未开始', () => {
  const c = course();
  assert.equal(courseState(c, Date.parse('2026-10-05T08:00:00+08:00')), 'future');
  assert.equal(courseState(c, Date.parse('2026-10-05T09:00:00+08:00')), 'active');
  assert.equal(courseState(c, Date.parse('2026-10-05T10:00:00+08:00')), 'past');
  assert.equal(courseState({ startsAt: 'bad', endsAt: 'bad' }, 0), 'future');
});

test('countdownText / remainingText：分钟与人可读的小时混合', () => {
  assert.equal(countdownText(0), '即将开始');
  assert.equal(countdownText(30 * 60000), '还有 30 分钟');
  assert.equal(countdownText(59.5 * 60000), '还有 1 小时'); // 向上取整到 60 分钟后按小时显示
  assert.equal(countdownText(80 * 60000), '还有 1 小时 20 分');
  assert.equal(countdownText(120 * 60000), '还有 2 小时');
  assert.equal(remainingText(15 * 60000), '剩余 15 分钟');
  assert.equal(remainingText(95 * 60000), '剩余 1 小时 35 分');
});

test('todayList / upcomingFrom：按日期过滤并按时间排序', () => {
  const first = course();
  const second = course({ id: 'c2', name: '项目管理基础', date: '2026-10-05', startPeriod: 3, endPeriod: 4, startTime: '10:20', endTime: '12:00', startsAt: '2026-10-05T10:20:00+08:00', endsAt: '2026-10-05T12:00:00+08:00', selfStudy: true });
  const other = course({ id: 'c3', date: '2026-10-08' });
  const data = { courses: [other, second, first] };
  const list = todayList(data, '2026-10-05');
  assert.deepEqual(list.map((c) => c.id), ['c1', 'c2']);
  const now = Date.parse('2026-10-05T09:00:00+08:00');
  assert.equal(upcomingFrom(list, now).id, 'c2');
  assert.equal(upcomingFrom([first], now), null);
  assert.deepEqual(todayList({ courses: [] }, '2026-10-05'), []);
});

test('nextDayPreview：明天与跨天标签、最多三条预告', () => {
  const days = Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, date: `2026-10-${String(12 + i).padStart(2, '0')}` }));
  const make = (id, date, period, start, end) => course({ id, date, startPeriod: period, endPeriod: period, startTime: start, endTime: end, startsAt: `${date}T${start}:00+08:00`, endsAt: `${date}T${end}:00+08:00` });
  const data = {
    days,
    courses: [
      make('a', '2026-10-12', 9, '18:40', '20:30'),
      make('b', '2026-10-13', 1, '08:20', '09:10'),
      make('c', '2026-10-13', 2, '09:10', '10:00'),
      make('d', '2026-10-13', 3, '10:20', '11:10')
    ]
  };
  const preview = nextDayPreview(data, '2026-10-05');
  assert.equal(preview.date, '2026-10-12');
  assert.equal(preview.diffDays, 7);
  assert.equal(preview.label, '周一');
  assert.deepEqual(preview.courses.map((c) => c.id), ['a']);
  assert.equal(nextDayPreview(data, '2026-10-12').label, '明天');
  assert.deepEqual(nextDayPreview(data, '2026-10-12').courses.map((c) => c.id), ['b', 'c', 'd']);
  assert.equal(nextDayPreview({ courses: [] }, '2026-10-05'), null);
});

test('periodLabel / shanghaiDate / palette：展示辅助', () => {
  assert.equal(periodLabel(course()), '第 1–2 节');
  assert.equal(periodLabel(course({ startPeriod: 3, endPeriod: 3 })), '第 3 节');
  assert.equal(shanghaiDate(new Date('2026-10-05T07:00:00Z')), '2026-10-05');
  assert.equal(palette('数据分析入门'), palette('数据分析入门'));
  assert.ok(['sage', 'lavender', 'sand', 'blue'].includes(palette('项目管理基础')));
});
