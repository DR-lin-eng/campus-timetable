import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test('公开页：示例7次课程、四门自修、详情、周切换、列表及深色模式', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?demo=1');
  await expect(page.locator('.course-card')).toHaveCount(7);
  await expect(page.locator('.self-study-chips>span')).toHaveCount(4);
  await page.getByRole('button', { name: /^项目管理基础，/ }).click();
  const dialog = page.getByRole('dialog', { name: '课程详情' });
  await expect(dialog).toContainText('李老师'); await expect(dialog).toContainText('6-306（智慧教室）'); await expect(dialog).toContainText('第 3–4 节'); await expect(dialog).toContainText('自修 · 不推送');
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible();
  mkdirSync('artifacts/screenshots', { recursive: true });
  await page.screenshot({ path: 'artifacts/screenshots/desktop.png', fullPage: true });
  await page.getByRole('combobox', { name: '选择教学周' }).selectOption('7');
  await expect(page.getByRole('table', { name: '第 7 周课表' })).toBeVisible();
  await expect(page.locator('.course-card').first()).toContainText('综合项目实践');
  await page.getByRole('button', { name: '回到本周' }).click(); await expect(page.locator('.course-card')).toHaveCount(7);
  await page.getByRole('button', { name: '列表', exact: true }).click(); await expect(page.locator('.list-course')).toHaveCount(7);
  await page.getByRole('button', { name: '切换深色模式' }).click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: 'artifacts/screenshots/dark.png', fullPage: true });
  await page.getByRole('button', { name: '全屏大屏' }).click(); await expect(page.locator('.app-shell')).toHaveClass(/is-fullscreen/);
  await page.getByRole('button', { name: '退出全屏' }).click(); await expect(page.locator('.app-shell')).not.toHaveClass(/is-fullscreen/);
  expect(errors).toEqual([]);
});

test('手机：页面没有横向溢出，课表区域可横滑，列表与课程详情可读', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/?demo=1');
  await expect(page.locator('.course-card')).toHaveCount(7);
  const size = await page.evaluate(() => ({ body: document.documentElement.scrollWidth, width: innerWidth, scrollable: document.querySelector('.table-scroll').scrollWidth > document.querySelector('.table-scroll').clientWidth }));
  expect(size.body).toBeLessThanOrEqual(size.width); expect(size.scrollable).toBe(true);
  await page.screenshot({ path: 'artifacts/screenshots/mobile-week.png', fullPage: true });
  await page.getByRole('button', { name: '列表', exact: true }).click();
  await expect(page.locator('.list-course')).toHaveCount(7);
  await page.screenshot({ path: 'artifacts/screenshots/mobile-list.png', fullPage: true });
  await page.locator('.list-course').first().click(); await expect(page.getByRole('dialog')).toContainText('9-503');
});

test('后台：配置校园账号、学校验证码同步、自修名单、展示设置与 Bark 测试', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.goto('/admin');
  await page.getByLabel('后台管理密码').fill('fixture-ui-admin-password');
  await page.getByRole('button', { name: '登录后台' }).click(); await expect(page.getByRole('heading', { name: '后台设置.' })).toBeVisible();
  await page.getByLabel('校园账号', { exact: true }).fill('fixture-ui-student');
  await page.getByLabel('校园密码', { exact: true }).fill('fixture-ui-school-password');
  await page.getByRole('button', { name: '保存并同步' }).click();
  const dialog = page.getByRole('dialog', { name: '学校验证码' }); await expect(dialog).toBeVisible();
  await dialog.getByLabel('验证码', { exact: true }).fill('1234');
  await dialog.getByRole('button', { name: '登录并同步课表' }).click(); await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: '自修课程', exact: true }).click();
  await expect(page.locator('.automatic-study')).toContainText('项目管理基础'); await expect(page.locator('.automatic-study .self-study-chips>span')).toHaveCount(4);
  await page.getByRole('button', { name: '大屏展示', exact: true }).click();
  await page.getByLabel('页面标题', { exact: true }).fill('我的校园课表');
  await page.getByLabel('展示班级名称').check();
  await page.getByRole('button', { name: '保存配置', exact: true }).click(); await expect(page.getByRole('status')).toContainText('配置已保存');
  await page.getByRole('button', { name: 'Bark 推送', exact: true }).click();
  await page.getByLabel('Bark 设备 Key', { exact: true }).fill('fixture-ui-device');
  await page.getByLabel('启用课前提醒').check();
  await page.getByRole('button', { name: '保存并发送测试' }).click(); await expect(page.getByRole('status')).toContainText('Bark 确认接收');
  await page.screenshot({ path: 'artifacts/screenshots/admin.png', fullPage: true });
  await page.getByRole('button', { name: '退出登录' }).click(); await expect(page.getByRole('button', { name: '登录后台' })).toBeVisible();
  await page.goto('/'); await expect(page.getByRole('heading', { name: '我的校园课表.' })).toBeVisible();
});
