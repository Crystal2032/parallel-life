/**
 * 一条命令同时启动 Vite（5173）与 API（8787）。
 * 用法：npm run dev
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const viteEntry = join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(viteEntry)) {
  console.error('[parallel-life] 未找到 vite，请先运行 npm install');
  process.exit(1);
}

const children = [
  spawn(process.execPath, [viteEntry], { stdio: 'inherit' }),
  spawn(process.execPath, [join(process.cwd(), 'server', 'index.mjs')], { stdio: 'inherit' }),
];

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

children.forEach((child) => {
  child.on('exit', (code) => {
    if (!shuttingDown) shutdown(code ?? 0);
  });
});
