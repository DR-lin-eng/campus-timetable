// Electron 主进程：无边框置顶小组件窗口 + 托盘 + 设置持久化 + 课表代理请求。
// 课表请求在主进程完成，避免渲染层 file:// 跨源 CORS 限制，现有服务无需任何改动。
import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULTS = {
  server: 'http://127.0.0.1:3000',
  demo: false,
  theme: 'auto',
  weekMode: 'auto',
  week: 1,
  opacity: 1,
  alwaysOnTop: true,
  clickThrough: false,
  showTeacher: true,
  bounds: null
};

const settingsFile = () => join(app.getPath('userData'), 'widget-settings.json');
let settings = loadSettings();
let win = null;
let tray = null;
let rebuildTray = null;

function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }; }
  catch { return { ...DEFAULTS }; }
}

function persist(patch) {
  settings = { ...settings, ...patch };
  try { writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch { /* 配置目录不可写时仅保留内存值 */ }
  return settings;
}

const debounce = (fn, ms) => { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); }; };

function boundsVisible(bounds) {
  try {
    return screen.getAllDisplays().some(({ workArea }) => bounds.x >= workArea.x - 20 && bounds.y >= workArea.y - 20
      && bounds.x + bounds.width <= workArea.x + workArea.width + 20 && bounds.y + bounds.height <= workArea.y + workArea.height + 20);
  } catch { return false; }
}

function applyEffects() {
  if (!win) return;
  win.setAlwaysOnTop(settings.alwaysOnTop !== false, 'screen-saver');
  win.setIgnoreMouseEvents(settings.clickThrough === true);
}

function createWindow() {
  const initial = Number.isInteger(settings.bounds?.width) && boundsVisible(settings.bounds) ? settings.bounds : { width: 360, height: 520 };
  win = new BrowserWindow({
    ...initial,
    minWidth: 300, minHeight: 340,
    frame: false, transparent: true, resizable: true, hasShadow: true,
    skipTaskbar: true, alwaysOnTop: true, fullscreenable: false, show: false,
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false // ESM 预加载脚本需要
    },
    icon: join(import.meta.dirname, '..', 'assets', 'icon-256.png')
  });
  if (process.platform === 'darwin') {
    app.dock?.hide();
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  }
  applyEffects();
  if (process.env.WIDGET_DEV_URL) win.loadURL(process.env.WIDGET_DEV_URL);
  else win.loadFile(join(import.meta.dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());
  const saveBounds = debounce(() => { if (win) persist({ bounds: win.getBounds() }); }, 500);
  win.on('moved', saveBounds);
  win.on('resized', saveBounds);
  win.on('closed', () => { win = null; });
}

function createTray() {
  const icon = nativeImage.createFromPath(join(import.meta.dirname, '..', 'assets', 'icon-16.png'));
  tray = new Tray(icon);
  tray.setToolTip('课间小组件');
  const toggle = () => { if (!win) return; win.isVisible() ? win.hide() : win.show(); };
  rebuildTray = () => {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: win?.isVisible() ? '隐藏小组件' : '显示小组件', click: toggle },
      { type: 'checkbox', label: '始终置顶', checked: settings.alwaysOnTop !== false, click: (item) => { persist({ alwaysOnTop: item.checked }); applyEffects(); rebuildTray(); } },
      { type: 'checkbox', label: '鼠标穿透', checked: settings.clickThrough === true, click: (item) => { persist({ clickThrough: item.checked }); applyEffects(); rebuildTray(); } },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() }
    ]));
  };
  tray.on('click', toggle);
  rebuildTray();
}

function publicSettings() {
  const { bounds, ...rest } = settings;
  return rest;
}

async function fetchSchedule(query = {}) {
  const week = Number.isInteger(query.week) && query.week >= 1 && query.week <= 60 ? query.week : null;
  const demo = query.demo === true || query.demo === 'true';
  let url;
  try { url = new URL(`${settings.server.replace(/\/+$/, '')}/api/public/schedule`); }
  catch { return { ok: false, error: '服务地址无效，请在设置中检查' }; }
  if (week) url.searchParams.set('week', String(week));
  if (demo) url.searchParams.set('demo', '1');
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: body?.error || `课表服务返回 ${response.status}` };
    return { ok: true, data: body };
  } catch (error) {
    return { ok: false, error: error?.name === 'TimeoutError' ? '连接课表服务超时' : '无法连接课表服务，请检查地址' };
  }
}

ipcMain.handle('settings:get', () => publicSettings());
ipcMain.handle('settings:set', (_event, patch = {}) => {
  if (typeof patch !== 'object' || patch === null) return publicSettings();
  persist(patch);
  applyEffects();
  rebuildTray?.();
  return publicSettings();
});
ipcMain.handle('schedule:fetch', (_event, query = {}) => fetchSchedule(typeof query === 'object' && query ? query : {}));
ipcMain.on('window:hide', () => win?.hide());

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    createWindow();
    createTray();
    app.on('activate', () => win?.show());
  });
}
