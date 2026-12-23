import { spawn } from 'node:child_process';

const commands = [
  [process.execPath, ['--watch', '--env-file-if-exists=.env', 'server/index.mjs']],
  [process.execPath, ['node_modules/vite/bin/vite.js']],
];
const children = commands.map(([cmd, args]) => spawn(cmd, args, { stdio: 'inherit', env: process.env }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { children.forEach((child) => child.kill(signal)); });
children.forEach((child) => child.on('exit', (code) => { children.forEach((other) => { if (other !== child) other.kill(); }); process.exitCode = code || 0; }));
