import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base 用相对路径，Electron 才能直接以 file:// 加载 dist/index.html。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5174, strictPort: true },
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 600 }
});
