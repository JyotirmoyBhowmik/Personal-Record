#!/usr/bin/env node
/**
 * Launches Next.js dev server on port 3000 while gracefully ignoring any
 * Vite-style CLI flags (such as --host=0.0.0.0) passed by hosting harnesses.
 */
import { spawn } from 'node:child_process';

const port = process.env.PORT || '3000';
const child = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['next', 'dev', '-H', '0.0.0.0', '-p', String(port)],
  { stdio: 'inherit', env: process.env },
);

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
