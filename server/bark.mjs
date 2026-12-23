import { createHash } from 'node:crypto';

export function notificationKey(course, term) {
  return createHash('sha256').update(JSON.stringify([term, course.date, course.weekday, course.startPeriod, course.name])).digest('hex');
}

export function dueReminders(schedule, { now = new Date(), minutesBefore = 15, sent = {} } = {}) {
  return schedule.courses.filter((course) => {
    if (course.selfStudy || !course.startsAt) return false;
    const start = Date.parse(course.startsAt);
    const due = start - minutesBefore * 60000;
    return now.getTime() >= due && now.getTime() < start && now.getTime() - due <= 10 * 60000 && !sent[notificationKey(course, schedule.term)];
  });
}

export function barkMessage(course, config) {
  return {
    title: `${config.minutesBefore} 分钟后 · ${course.name}`,
    body: [`${course.date} ${course.startTime}–${course.endTime} · 第 ${course.startPeriod}–${course.endPeriod} 节`, `教室：${course.location || '未安排'}`, course.teacher ? `老师：${course.teacher}` : '', course.className ? `班级：${course.className}` : ''].filter(Boolean).join('\n'),
    group: config.group, sound: config.sound, level: 'active',
  };
}

export async function sendBark(config, deviceKey, message, transport = fetch) {
  let response;
  try {
    response = await transport(`${config.server}/push`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...message, device_key: deviceKey }), redirect: 'error', signal: AbortSignal.timeout(10000) });
  } catch { throw new Error('Bark 连接失败，请检查推送服务地址'); }
  let result;
  try { result = await response.json(); } catch { throw new Error('Bark 返回内容无效'); }
  if (!response.ok || result.code !== 200) throw new Error('Bark 未确认推送成功，请检查设备 Key');
}
