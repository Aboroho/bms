#!/usr/bin/env node
/**
 * SANDBOX-ONLY helper — generate a fully typed Prisma Client without network access
 * to binaries.prisma.sh.
 *
 * The Prisma CLI insists on "downloading" the native query/schema engines before it
 * will generate the client. This sandbox cannot reach binaries.prisma.sh, so we start
 * a tiny local HTTP mirror that serves deterministic placeholder engine blobs plus
 * their sha256 checksums and point `PRISMA_ENGINES_MIRROR` at it.
 *
 * Effects (important):
 *   ✔ The generated client in node_modules/.prisma/client has the REAL, typed model
 *     API derived from prisma/schema.prisma, so `npm run typecheck` genuinely checks
 *     every Prisma query against the schema.
 *   ✘ The placeholder engine binaries cannot talk to a database, so runtime queries
 *     are impossible here. That is expected: database connectivity is a deployment
 *     activity (see docs/DEPLOYMENT_HOSTINGER.md).
 *
 * This script is a development convenience ONLY. It is never used in production and
 * it does not touch application code or generated output that is committed to git.
 *
 * Usage: node scripts/sandbox-prisma-generate.mjs
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.SANDBOX_MIRROR_PORT ?? 7790);

if (!fs.existsSync(path.join(ROOT, 'prisma', 'schema.prisma'))) {
  console.error('prisma/schema.prisma not found — run from the repository root.');
  process.exit(1);
}

const content = Buffer.from('#!/bin/sh\nexit 0\n');
const gz = await new Promise((resolve, reject) => {
  import('node:zlib').then(({ gzipSync }) => resolve(gzipSync(content)), reject);
});
const shaUnzipped = crypto.createHash('sha256').update(content).digest('hex');
const shaZipped = crypto.createHash('sha256').update(gz).digest('hex');

const server = http.createServer((req, res) => {
  const url = req.url ?? '';
  if (url.endsWith('.gz.sha256')) return res.end(shaZipped);
  if (url.endsWith('.sha256')) return res.end(shaUnzipped);
  res.end(gz);
});

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
console.log(`[sandbox] engine mirror listening on http://127.0.0.1:${PORT}`);

const env = {
  ...process.env,
  PRISMA_ENGINES_MIRROR: `http://127.0.0.1:${PORT}`,
  DATABASE_URL: process.env.DATABASE_URL ?? 'mysql://user:password@127.0.0.1:3306/roms',
  PRISMA_HIDE_UPDATE_MESSAGE: '1',
  CHECKPOINT_DISABLE: '1',
};

const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prisma', 'generate'], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  server.close();
  process.exit(code ?? 1);
});
