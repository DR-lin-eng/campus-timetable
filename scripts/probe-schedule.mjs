import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const target = resolve(process.argv[2]);
const fixtureDir = resolve(process.argv[3]);
try {
  const module = await import(pathToFileURL(resolve(target, 'server/schedule.mjs')));
  const payload = JSON.parse(readFileSync(resolve(fixtureDir, 'week-6.json')));
  const academic = module.parseAcademic(JSON.parse(readFileSync(resolve(fixtureDir, 'academic.json'))), '2026-2027-1');
  const result = module.applySelfStudy(module.parseSchedule(payload, { semesterStart: '2026-08-31' }), academic);
  const course = result.courses.find((entry) => entry.name === '项目管理基础');
  console.log(JSON.stringify({ courses: result.courses.length, selfStudyNames: result.selfStudyNames.map((entry) => entry.name), example: { week: course.week, startPeriod: course.startPeriod, endPeriod: course.endPeriod, location: course.location, teacher: course.teacher, selfStudy: course.selfStudy } }));
} catch (error) {
  if (error.code === 'ERR_MODULE_NOT_FOUND') console.log(JSON.stringify({ runnable: false, reason: 'empty original workspace has no schedule application' }));
  else console.error(error.message);
  process.exitCode = 1;
}
