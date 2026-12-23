// 开发模式：启动 vite（5174）后再启动 Electron 指向开发服务器，退出时一并清理。
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [];
const run = (args, env = {}) => {
  const child = spawn(npm, args, { stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' });
  children.push(child);
  return child;
};

const cleanup = () => { for (const child of children) child.kill(); };
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { cleanup(); process.exit(0); });

const devUrl = 'http://127.0.0.1:5174';
run(['run', 'dev:vite']);
const deadline = Date.now() + 30000;
for (;;) {
  if (Date.now() > deadline) { console.error('等待 vite 开发服务器超时'); cleanup(); process.exit(1); }
  try {
    const response = await fetch(devUrl, { method: 'HEAD' });
    if (response.ok || response.status === 404) break;
  } catch { /* dev server 尚未就绪 */ }
  await new Promise((resolve) => setTimeout(resolve, 300));
}
const electron = run(['run', 'start'], { WIDGET_DEV_URL: devUrl });
electron.on('exit', () => { cleanup(); process.exit(0); });
