// 生成小组件图标（托盘 / 窗口 / 打包用）：绿色圆角方块 + 三根浅色竖条，与网页端 brand-mark 一致。
// 纯 Node 实现 PNG 编码，不引入图像依赖；输出 assets/icon-{16,32,256,512}.png。
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(size, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // 无滤波
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// 品牌比例取自网页端 .brand-mark（37px 容器）。
const GREEN = [45, 87, 70];
const LIGHT = [232, 239, 217];
const inRounded = (u, v, r) => {
  const dx = Math.max(0, Math.abs(u - 0.5) - (0.5 - r));
  const dy = Math.max(0, Math.abs(v - 0.5) - (0.5 - r));
  return dx * dx + dy * dy <= r * r;
};
const inRect = (u, v, x0, y0, w, h) => u >= x0 && u <= x0 + w && v >= y0 && v <= y0 + h;
const BARS = [
  { x: 10 / 37, y: 9 / 37, w: 6 / 37, h: 19 / 37 },
  { x: 21 / 37, y: 9 / 37, w: 6 / 37, h: 7 / 37 },
  { x: 21 / 37, y: 21 / 37, w: 6 / 37, h: 7 / 37 }
];

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const ss = 4; // 4x4 超采样抗锯齿
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0, bar = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          if (!inRounded(u, v, 0.22)) continue;
          cover++;
          if (BARS.some((b) => inRect(u, v, b.x, b.y, b.w, b.h))) bar++;
        }
      }
      if (!cover) continue;
      const [r, g, b] = bar > 0 && bar * 2 >= cover ? LIGHT : GREEN;
      const index = (y * size + x) * 4;
      pixels[index] = r; pixels[index + 1] = g; pixels[index + 2] = b;
      pixels[index + 3] = Math.round(255 * cover / (ss * ss));
    }
  }
  return encodePng(size, pixels);
}

mkdirSync(assetsDir, { recursive: true });
for (const size of [16, 32, 256, 512]) {
  const file = join(assetsDir, `icon-${size}.png`);
  writeFileSync(file, render(size));
  console.log(`已生成 ${file}`);
}
