import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { TimetableService } from './service.mjs';
import { createApp } from './app.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const store = new Store(resolve(process.env.DATA_DIR || resolve(root, 'data')));
const service = new TimetableService(store);
const app = createApp({ store, service, distDir: resolve(root, 'dist') });
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, process.env.HOST || '0.0.0.0', (error) => {
  if (error) {
    console.error(`服务启动失败：${error.code || error.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`课间已启动：http://localhost:${port}`);
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) console.log('后台尚未启用：请在 .env 配置至少 12 位 ADMIN_PASSWORD');
});
const timer = setInterval(() => service.tick().catch(() => console.error('定时任务未完成，请查看后台同步状态')), 20000);
timer.unref();
service.tick().catch(() => {});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { clearInterval(timer); server.close(() => process.exit(0)); });
