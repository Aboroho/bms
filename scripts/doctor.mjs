#!/usr/bin/env node
/**
 * ROMS — preflight / deployment doctor.
 *
 * This is not a smoke test that pretends to prove the system works. It answers one question
 * honestly: *can this deployment serve traffic right now, and if not, what exactly is missing?*
 * Every check is something a real failure has been caused by on shared hosting:
 *
 *   env      required variables, secret strength, production flags
 *   engine   the Prisma query engine binary is present and loadable (the classic "file too short")
 *   schema   the migration SQL matches the data model (no `prisma migrate` needed)
 *   database reachable, and `_prisma_migrations` is applied with no pending migration
 *   seed     the chart of accounts, roles/permissions, at least one active store and admin
 *
 * Exit code 0 = ready. 1 = something will break traffic. 2 = runnable but degraded/unseeded,
 * which is expected on a brand-new install before `db:seed`.
 *
 * Usage:  node scripts/doctor.mjs            (human output)
 *         node scripts/doctor.mjs --json     (machine output, for CI or a cron alert)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const JSON_OUT = process.argv.includes('--json');
const results = [];

function record(group, name, status, detail) {
  results.push({ group, name, status, detail });
}

/** Read .env / .env.production the way Next does, without overriding real env vars. */
function loadEnvFiles() {
  for (const file of ['.env', '.env.production', '.env.local']) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) continue;
    for (const rawLine of fs.readFileSync(full, 'utf8').split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (!match) continue;
      const [, key, rawValue] = match;
      const value = rawValue.replace(/^["']|["']$/g, '');
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

function checkEnv() {
  const production = process.env.NODE_ENV === 'production';
  const required = [
    ['DATABASE_URL', 'MySQL connection string'],
    ['AUTH_SECRET', 'session signing secret (32+ chars)'],
  ];
  if (production) required.push(['CRON_SECRET', 'shared secret for the cron endpoint']);

  for (const [key, purpose] of required) {
    const value = process.env[key];
    if (!value) record('env', key, 'fail', `missing — ${purpose}`);
    else record('env', key, 'ok', 'set');
  }

  const authSecret = process.env.AUTH_SECRET ?? '';
  if (authSecret && authSecret.length < 32) {
    record('env', 'AUTH_SECRET length', 'fail', `${authSecret.length} characters — a session secret must be at least 32`);
  } else if (authSecret) {
    record('env', 'AUTH_SECRET length', 'ok', `${authSecret.length} characters`);
  }
  // A secret that appears in this repository is not a secret.
  if (authSecret && /changeme|example|placeholder|secret123|your-secret/i.test(authSecret)) {
    record('env', 'AUTH_SECRET value', 'fail', 'looks like a placeholder — generate one with: openssl rand -base64 48');
  }

  const appUrl = process.env.APP_URL ?? '';
  if (!appUrl) record('env', 'APP_URL', 'warn', 'not set — defaults to http://localhost:3000');
  else if (production && !appUrl.startsWith('https://')) {
    record('env', 'APP_URL', 'warn', `${appUrl} is not https — session cookies are Secure in production and will not be sent`);
  } else record('env', 'APP_URL', 'ok', appUrl);

  const steadfastEnabled = (process.env.STEADFAST_ENABLED ?? 'false') === 'true';
  if (steadfastEnabled) {
    const missing = ['STEADFAST_API_KEY', 'STEADFAST_SECRET_KEY'].filter((key) => !process.env[key]);
    if (missing.length) record('env', 'Steadfast credentials', 'fail', `STEADFAST_ENABLED=true but ${missing.join(', ')} missing`);
    else record('env', 'Steadfast credentials', 'ok', 'key and secret present');
  } else {
    record('env', 'Steadfast', 'warn', 'disabled — courier submission will refuse to run');
  }

  if (production && !process.env.NODE_TLS_REJECT_UNAUTHORIZED) {
    record('env', 'TLS verification', 'ok', 'not disabled');
  } else if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    record('env', 'TLS verification', 'fail', 'NODE_TLS_REJECT_UNAUTHORIZED=0 disables certificate checks for the whole process');
  }
}

function checkEngine() {
  const candidates = [
    path.join(ROOT, 'node_modules', '.prisma', 'client'),
    path.join(ROOT, 'node_modules', '@prisma', 'engines'),
  ];
  // The same binary may exist in both places; report it once, at its largest size.
  const engines = new Map();
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!/libquery_engine.*\.so\.node$/.test(file)) continue;
      const size = fs.statSync(path.join(dir, file)).size;
      if (!engines.has(file) || engines.get(file) < size) engines.set(file, size);
    }
  }
  let found = false;
  for (const [file, size] of engines) {
    // A real engine is tens of megabytes. A tiny file is the stub used by sandboxed builds.
    if (size < 1_000_000) {
      record('engine', file, 'fail', `only ${size} bytes — this is a stub, not the real query engine. Run \`npm run db:generate\` on the server`);
    } else {
      record('engine', file, 'ok', `${(size / 1_048_576).toFixed(1)} MB`);
      found = true;
    }
  }
  if (!found) record('engine', 'Prisma query engine', 'fail', 'no usable libquery_engine found — run `npm run db:generate`');

  // Also confirm it actually loads for this platform's libc/openssl, which the size check cannot.
  try {
    execFileSync(process.execPath, ['-e', "require('@prisma/client')"], { cwd: ROOT, timeout: 20_000 });
    record('engine', 'Prisma client loads', 'ok', 'module resolves');
  } catch {
    record('engine', 'Prisma client loads', 'warn', 'could not require @prisma/client in a bare process');
  }
}

function checkSchemaSql() {
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-schema-sql.mjs')], {
      cwd: ROOT,
      timeout: 120_000,
      stdio: 'pipe',
    });
    record('schema', 'migration SQL vs model', 'ok', 'in sync');
  } catch (error) {
    const detail = (error.stdout?.toString() || error.message || '').split('\n').filter(Boolean).slice(-3).join(' | ');
    record('schema', 'migration SQL vs model', 'fail', detail || 'mismatch');
  }
}

async function checkDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    record('database', 'connection', 'fail', 'DATABASE_URL missing — skipped');
    return;
  }
  let PrismaClient;
  try {
    ({ PrismaClient } = await import('@prisma/client'));
  } catch (error) {
    record('database', 'connection', 'fail', `cannot load @prisma/client: ${error.message}`);
    return;
  }

  const prisma = new PrismaClient({ log: [] });
  try {
    const started = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    record('database', 'connection', 'ok', `round trip ${Date.now() - started} ms`);

    const [applied] = await prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    const appliedCount = Number(applied?.n ?? 0);
    if (appliedCount === 0) {
      record('database', 'migrations', 'fail', 'no migrations applied — run `npm run db:migrate:deploy`');
    } else {
      record('database', 'migrations', 'ok', `${appliedCount} applied`);
    }

    const [failed] = await prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL`;
    if (Number(failed?.n ?? 0) > 0) record('database', 'migrations', 'fail', 'a migration is unfinished — the database is in a partial state');

    // Seed state — what the app actually needs to function, not just "tables exist".
    if (appliedCount > 0) {
      const checks = [
        ['accounts', () => prisma.account.count(), 'chart of accounts'],
        ['roles', () => prisma.role.count(), 'roles'],
        ['stores', () => prisma.store.count({ where: { isActive: true } }), 'active stores'],
        ['admins', () => prisma.user.count({ where: { status: 'ACTIVE', role: { code: 'ADMIN' } } }), 'active administrators'],
      ];
      for (const [key, run, label] of checks) {
        try {
          const count = await run();
          record('seed', label, count > 0 ? 'ok' : 'warn', String(count));
        } catch (error) {
          record('seed', label, 'warn', `could not query: ${error.message.split('\n')[0]}`);
        }
      }
    }
  } catch (error) {
    // Prisma wraps the useful part ("Can't reach database server", "Access denied for user")
    // under an `Invalid \`prisma.$queryRaw()\`` header. Surface the cause, not the wrapper.
    const lines = String(error.message || error)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const cause =
      lines.find((line) => /Can't reach database server|Access denied|Unknown database|ETIMEDOUT|ECONNREFUSED|does not exist/i.test(line)) ??
      // Prisma's initialisation error only says which file failed; the reason is on the next line.
      (lines.some((line) => /Unable to require/.test(line)) && /file too short|not compatible|GLIBC/i.test(lines.join(' '))
        ? 'the Prisma engine binary cannot load on this host — run `npm run db:generate` here (not on your laptop)'
        : null) ??
      lines.find((line) => !line.startsWith('Invalid `')) ??
      lines[0];
    record('database', 'connection', 'fail', cause);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const ICON = { ok: '  ok  ', warn: ' warn ', fail: ' FAIL ' };
const COLOR = { ok: '\u001b[32m', warn: '\u001b[33m', fail: '\u001b[31m' };

async function main() {
  loadEnvFiles();
  checkEnv();
  checkEngine();
  checkSchemaSql();
  await checkDatabase();

  const failures = results.filter((r) => r.status === 'fail');
  const warnings = results.filter((r) => r.status === 'warn');
  const exitCode = failures.length > 0 ? 1 : warnings.length > 0 ? 2 : 0;

  if (JSON_OUT) {
    console.log(JSON.stringify({ ready: failures.length === 0, exitCode, results }, null, 2));
    process.exit(exitCode);
  }

  let lastGroup = '';
  for (const row of results) {
    if (row.group !== lastGroup) {
      console.log(`\n${row.group.toUpperCase()}`);
      lastGroup = row.group;
    }
    const color = COLOR[row.status] ?? '';
    console.log(`  ${color}${ICON[row.status]}\u001b[0m ${row.name}${row.detail ? ` — ${row.detail}` : ''}`);
  }

  console.log('');
  if (exitCode === 0) console.log('\u001b[32mReady to serve traffic.\u001b[0m');
  else if (exitCode === 1) console.log(`\u001b[31m${failures.length} blocking problem(s). Fix these before deploying.\u001b[0m`);
  else console.log(`\u001b[33mNo blockers, ${warnings.length} warning(s). If this is a fresh install, run \`npm run db:seed\`.\u001b[0m`);
  process.exit(exitCode);
}

main().catch((error) => {
  console.error('doctor crashed:', error);
  process.exit(1);
});
