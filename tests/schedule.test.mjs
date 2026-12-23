import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSchedule, parseAcademic, applySelfStudy, parseCell, courseName, academicTerm, DEFAULT_PERIODS, validatePeriods, shanghaiDate, mondayOf, addDays } from '../server/schedule.mjs';
import { dueReminders, notificationKey, barkMessage, sendBark } from '../server/bark.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const schedule = () => applySelfStudy(parseSchedule(fixture('week-6'), { semesterStart: '2026-08-31' }), parseAcademic(fixture('academic'), '2026-2027-1'));

test('抓包第6周：相邻单节合并为7次课程，按列解析星期、节次及四个字段', () => {
  const result = schedule();
  assert.equal(result.courses.length, 7);
  const course = result.courses.find((c) => c.name === '项目管理基础');
  assert.deepEqual({ week: course.week, weekday: course.weekday, start: course.startPeriod, end: course.endPeriod, name: course.name, location: course.location, teacher: course.teacher, className: course.className }, { week: 6, weekday: 1, start: 3, end: 4, name: '项目管理基础', location: '6-306（智慧教室）', teacher: '李老师', className: '项目管理基础-示例班级(Z)' });
  assert.equal(course.date, '2026-10-05');
  assert.equal(course.startTime, '10:20');
  assert.equal(course.endTime, '12:00');
  assert.equal(course.selfStudy, true);
  assert.equal(result.courses.filter((c) => c.selfStudy).length, 4);
});

test('教务实际 kcmc [自修] 前缀提取去重，信息可视化实践也按完整名称排除', () => {
  const academic = parseAcademic(fixture('academic'), '2026-2027-1');
  assert.deepEqual(academic.names.map((c) => c.name).sort(), ['项目管理基础', '信息可视化', '产品设计概论', '软件工程实践'].sort());
  const result = applySelfStudy({ courses: [{ name: '信息可视化', className: '信息可视化-实践' }, { name: '信息可视化设计' }, { name: '数据分析入门' }] }, academic);
  assert.deepEqual(result.courses.map((c) => c.selfStudy), [true, false, false]);
  assert.equal(courseName(' [自修] 信息可视化 '), '信息可视化');
  assert.throws(() => parseAcademic({ kbList: [{ kcmc: '课程', xnm: '2025', xqm: '3' }] }, '2026-2027-1'), /学期不一致/);
});

test('第7周当前状态课表正确解析，空档两侧相同课程不会跨空档合并', () => {
  const week = parseSchedule(fixture('week-7'), { semesterStart: '2026-08-31' });
  const tuesday = week.courses.filter((c) => c.weekday === 2);
  assert.deepEqual(tuesday.map((c) => [c.startPeriod, c.endPeriod]), [[1, 4], [9, 10]]);
  assert.equal(week.week, 7);
  assert.equal(week.days[2].date, '2026-10-14');
});

test('课程字段支持引号内逗号，多名教师保留，不接受畸形课表或错误周次', () => {
  assert.equal(parseCell('"课程,进阶",6-306,测试班,老师甲,老师乙').name, '课程,进阶');
  assert.equal(parseCell('"课程,进阶",6-306,测试班,老师甲,老师乙').teacher, '老师甲、老师乙');
  assert.throws(() => parseCell('课程,教室'), /字段格式/);
  assert.throws(() => parseSchedule(fixture('week-6'), { week: 7 }), /周次或学期/);
  const invalid = fixture('week-6'); invalid.data.resultsJsonArr[0].pop();
  assert.throws(() => parseSchedule(invalid), /7 天 × 12 节/);
});

test('使用上海时区计算日期和学期起始周，准确跨日及跨年', () => {
  assert.equal(shanghaiDate(new Date('2026-10-04T16:01:00Z')), '2026-10-05');
  assert.equal(mondayOf('2026-10-04'), '2026-09-28');
  assert.equal(mondayOf('2026-10-05'), '2026-10-05');
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.deepEqual(academicTerm('2026-2027-1'), { xnm: '2026', xqm: '3' });
  assert.deepEqual(academicTerm('2026-2027-2'), { xnm: '2026', xqm: '12' });
});

test('作息不允许无效时间、逆序或重叠', () => {
  validatePeriods(DEFAULT_PERIODS);
  const periods = structuredClone(DEFAULT_PERIODS); periods[2].start = '09:59';
  assert.throws(() => validatePeriods(periods), /重叠/);
});

test('同一输入时间：到课提醒包含课程及教室，自修课不会产生推送', () => {
  const value = schedule();
  const due = dueReminders(value, { now: new Date('2026-10-05T08:05:00+08:00') });
  assert.deepEqual(due.map((c) => c.name), ['数据分析入门']);
  assert.deepEqual(dueReminders(value, { now: new Date('2026-10-05T10:05:00+08:00') }), []);
  const message = barkMessage(due[0], { minutesBefore: 15, group: '课表', sound: 'bell' });
  assert.match(message.title, /数据分析入门/); assert.match(message.body, /教室：9-503/);
  const sent = { [notificationKey(due[0], value.term)]: { at: '2026-10-05T00:05:00Z' } };
  assert.deepEqual(dueReminders(value, { now: new Date('2026-10-05T08:06:00+08:00'), sent }), []);
  assert.deepEqual(dueReminders(value, { now: new Date('2026-10-05T08:20:00+08:00') }), []);
  assert.deepEqual(dueReminders(value, { now: new Date('2026-10-05T08:04:59+08:00') }), []);
});

test('Bark 发送用 POST JSON，设备 Key 不进入 URL，非200业务码算失败', async () => {
  await sendBark({ server: 'https://bark.example' }, 'fixture-device', { title: '课程' }, async (url, options) => {
    assert.equal(url, 'https://bark.example/push'); assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'error');
    assert.equal(JSON.parse(options.body).device_key, 'fixture-device'); return Response.json({ code: 200 });
  });
  await assert.rejects(sendBark({ server: 'https://bark.example' }, 'fixture-device', {}, async () => Response.json({ code: 400 })), /未确认/);
});
