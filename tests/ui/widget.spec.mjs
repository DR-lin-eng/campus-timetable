import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// 小组件构建产物由 scripts/ui-server.mjs 挂在 /widget；未构建时给出明确跳过原因。
test.skip(!existsSync(resolve('widget/dist/index.html')), 'widget/dist 未构建：先运行 npm run build:widget');

// 示例第 6 周从 2026-10-05（周一）开始；today/clock 参数冻结时间以便断言。
const DEMO_URL = '/widget/?demo=1&today=2026-10-05&clock=2026-10-05T09:00:00%2B08:00';

test('小组件：示例今日课程、进行中标记、倒计时与自修徽标', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 400, height: 720 });
  await page.goto(DEMO_URL);
  await expect(page.locator('.widget-week')).toHaveText('第 6 周');
  await expect(page.locator('.widget-title small')).toContainText('周一 · 10.05');
  await expect(page.locator('.demo-tag')).toHaveText('示例');
  await expect(page.locator('.course-row')).toHaveCount(2);
  const first = page.locator('.course-row').first();
  await expect(first).toContainText('数据分析入门');
  await expect(first).toContainText('9-503');
  await expect(first).toContainText('王老师');
  await expect(first.locator('.row-state')).toHaveText('进行中');
  const second = page.locator('.course-row').nth(1);
  await expect(second).toContainText('项目管理基础');
  await expect(second).toContainText('自修');
  await expect(second).toContainText('6-306（智慧教室）');
  await expect(second.locator('.row-state')).toHaveText('还有 1 小时 20 分');
  await expect(page.locator('.widget-footer')).toContainText('已同步');
  await page.screenshot({ path: 'artifacts/screenshots/widget-today.png' });
  expect(errors).toEqual([]);
});

test('小组件：周视图网格、深色模式持久化与固定周次', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 400, height: 720 });
  await page.goto(DEMO_URL);

  await page.getByRole('button', { name: '本周' }).click();
  const grid = page.locator('.week-grid');
  await expect(grid).toBeVisible();
  await expect(grid).toHaveAttribute('aria-label', '第 6 周课表');
  await expect(page.locator('.grid-course')).toHaveCount(7);
  await expect(grid).toContainText('软件工程实践');
  await expect(page.locator('.wg-day.is-today')).toContainText('10.05');
  await page.screenshot({ path: 'artifacts/screenshots/widget-week.png' });

  await page.getByRole('button', { name: '设置' }).click();
  await expect(page.locator('.settings-panel')).toBeVisible();
  await page.getByRole('button', { name: '深色' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: '关闭设置' })).toBeVisible();
  const stored = await page.evaluate(() => localStorage.getItem('kejian-widget-settings'));
  assert(stored?.includes('"theme":"dark"'), '深色主题应写入本地设置');
  await page.screenshot({ path: 'artifacts/screenshots/widget-settings-dark.png' });

  await page.getByRole('button', { name: '固定周' }).click();
  await page.getByLabel('固定周次').fill('7');
  await expect(page.locator('.widget-week')).toHaveText('第 7 周');
  await page.getByRole('button', { name: '关闭设置' }).click();
  await page.getByRole('button', { name: '今日' }).click();
  await expect(page.locator('.day-empty')).toContainText('今天没有课程安排');
  await expect(page.locator('.preview-label')).toContainText('周一 · 10.12');
  await expect(page.locator('.preview-row')).toContainText('综合项目实践');
  await expect(page.locator('.preview-card')).toBeVisible();
  await expect(page.locator('.course-row')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('小组件：服务不可用时给出重试提示，恢复后保留数据', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 400, height: 720 });
  await page.route('**/api/public/schedule**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '课表暂时不可用，请稍后再试' }) }));
  await page.goto(DEMO_URL);
  await expect(page.locator('.state.error')).toContainText('课表暂时不可用');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.locator('.state.error')).toBeVisible();
  await page.unroute('**/api/public/schedule**');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.locator('.course-row')).toHaveCount(2);
  expect(errors).toEqual([]);
});

function assert(condition, message) { if (!condition) throw new Error(message); }
