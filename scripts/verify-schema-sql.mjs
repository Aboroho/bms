#!/usr/bin/env node
/**
 * ROMS — cross-check the committed migration SQL against the Prisma data model.
 *
 * In the sandbox the Prisma *native* engine cannot be downloaded, so
 * `prisma migrate diff` cannot be run. This script gives real, automated
 * verification of the migration file instead of a claim:
 *
 *   1. Reads the DMMF through the WASM schema parser (authoritative model).
 *   2. Parses prisma/migrations/** /migration.sql (CREATE TABLE / ALTER TABLE).
 *   3. Checks every mapped table exists and every mapped column exists with the
 *      right nullability, and that every FK column + constraint is present.
 *   4. Checks money/quantity columns are DECIMAL (never FLOAT/DOUBLE) — a hard
 *      financial-correctness requirement.
 *   5. Checks no statement creates or drops a database.
 *
 * Exit code 1 on any mismatch. Run with: npm run verify:schema-sql
 */
import fs from 'node:fs';
import path from 'node:path';
import { readDmmf } from './generate-sql-from-dmmf.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'prisma', 'migrations');

function allSql() {
  if (!fs.existsSync(MIGRATIONS_DIR)) throw new Error('No prisma/migrations directory');
  const dirs = fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const files = [];
  for (const d of dirs) {
    const f = path.join(MIGRATIONS_DIR, d, 'migration.sql');
    if (fs.existsSync(f)) files.push(f);
  }
  return files.map((f) => ({ file: f, sql: fs.readFileSync(f, 'utf8') }));
}

function parseTables(sql) {
  const tables = new Map();
  const createRe = /CREATE TABLE\s+`([^`]+)`\s*\(([\s\S]*?)\n\)\s*[^;]*;/g;
  let m;
  while ((m = createRe.exec(sql))) {
    const [, name, body] = m;
    const cols = new Map();
    for (const rawLine of body.split(',\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      const colMatch = /^`([^`]+)`\s+([A-Za-z]+(?:\([\d,\s]+\))?)(.*)$/.exec(line);
      if (!colMatch) continue;
      const [, colName, , rest] = colMatch;
      if (/^ENUM/i.test(colName)) continue;
      cols.set(colName, { type: colMatch[2].toUpperCase(), notNull: /NOT NULL/i.test(rest) });
    }
    tables.set(name, cols);
  }
  return tables;
}

const errors = [];
const warnings = [];
const info = [];

const dmmf = readDmmf();
const sqlFiles = allSql();
const combined = sqlFiles.map((f) => f.sql).join('\n');

// --- 1. no database creation
for (const bad of [/CREATE\s+DATABASE/i, /DROP\s+DATABASE/i, /CREATE\s+SCHEMA/i]) {
  if (bad.test(combined)) errors.push(`Migration contains forbidden statement matching ${bad}`);
}

const tables = parseTables(combined);
const models = dmmf.datamodel.models;
info.push(`models in schema: ${models.length}`);
info.push(`tables in migrations: ${tables.size}`);

// --- 2. tables + columns
let colCount = 0;
for (const model of models) {
  const table = model.dbName ?? model.name;
  const cols = tables.get(table);
  if (!cols) {
    errors.push(`Missing table \`${table}\` (model ${model.name})`);
    continue;
  }
  for (const field of model.fields) {
    if (field.kind === 'object' || field.kind === 'unsupported') continue;
    if (field.isReadOnly && !(model.fields.some((f) => (f.relationFromFields ?? []).includes(field.name)))) continue;
    const col = field.dbName ?? field.name;
    const actual = cols.get(col);
    colCount++;
    if (!actual) {
      errors.push(`Missing column \`${table}\`.\`${col}\` (field ${model.name}.${field.name})`);
      continue;
    }
    const expectedNotNull = field.isRequired || field.isId;
    if (expectedNotNull !== actual.notNull) {
      errors.push(
        `Nullability mismatch \`${table}\`.\`${col}\`: schema=${expectedNotNull ? 'NOT NULL' : 'NULL'} sql=${
          actual.notNull ? 'NOT NULL' : 'NULL'
        }`,
      );
    }
    // money / quantity must never be floating point
    if (field.type === 'Decimal' && !actual.type.startsWith('DECIMAL')) {
      errors.push(`\`${table}\`.\`${col}\` is Decimal in schema but ${actual.type} in SQL`);
    }
    if (field.type === 'Float' && /DEFAULT|amount/i.test(col)) {
      warnings.push(`Float column \`${table}\`.\`${col}\` — check it is not monetary`);
    }
  }
}
info.push(`columns checked: ${colCount}`);

// --- 3. foreign keys
let fkCount = 0;
for (const model of models) {
  const table = model.dbName ?? model.name;
  for (const field of model.fields) {
    if (field.kind !== 'object' || !field.relationFromFields?.length) continue;
    const target = models.find((m) => m.name === field.type);
    if (!target) continue;
    const targetTable = target.dbName ?? target.name;
    const fromCols = field.relationFromFields.map((f) => model.fields.find((x) => x.name === f).dbName ?? f);
    const fkRe = new RegExp(
      `ALTER TABLE\\s+\`${table}\`\\s+ADD CONSTRAINT\\s+\`[^\`]+\`\\s+FOREIGN KEY\\s*\\(${fromCols
        .map((c) => `\`${c}\``)
        .join(',\\s*')}\\)\\s+REFERENCES\\s+\`${targetTable}\``,
    );
    fkCount++;
    if (!fkRe.test(combined)) {
      errors.push(`Missing FK \`${table}\`(${fromCols.join(',')}) -> \`${targetTable}\` (relation ${model.name}.${field.name})`);
    }
  }
}
info.push(`foreign keys checked: ${fkCount}`);

// --- 3b. referential actions must be valid SQL keywords
// (guards against emitting `SETNULL` / `NOACTION` instead of `SET NULL` / `NO ACTION`)
const VALID_ACTIONS = new Set(['CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION', 'SET DEFAULT']);
let actionCount = 0;
for (const m of combined.matchAll(/ON DELETE\s+([A-Z]+(?:\s+[A-Z]+)?)\s+ON UPDATE\s+([A-Z]+(?:\s+[A-Z]+)?);/gi)) {
  actionCount++;
  const onDelete = m[1].toUpperCase();
  const onUpdate = m[2].toUpperCase();
  if (!VALID_ACTIONS.has(onDelete)) errors.push(`Invalid ON DELETE action \`${m[1]}\` (expected one of: ${[...VALID_ACTIONS].join(', ')})`);
  if (!VALID_ACTIONS.has(onUpdate)) errors.push(`Invalid ON UPDATE action \`${m[2]}\` (expected one of: ${[...VALID_ACTIONS].join(', ')})`);
}
if (actionCount !== fkCount) {
  errors.push(`Expected ${fkCount} FK statements with referential actions but found ${actionCount}`);
}
info.push(`referential actions checked: ${actionCount}`);

// --- 4. every money column is DECIMAL(14,2) (the documented precision)
for (const model of models) {
  const table = model.dbName ?? model.name;
  const cols = tables.get(table);
  if (!cols) continue;
  for (const field of model.fields) {
    if (field.kind !== 'scalar') continue;
    const col = cols.get(field.dbName ?? field.name);
    if (!col) continue;
    if (field.type === 'Decimal' && field.nativeType?.[0] === 'Decimal') {
      const [, args] = field.nativeType;
      if (!col.type.includes(args.join(','))) {
        errors.push(`\`${table}\`.\`${col}\` precision mismatch: schema ${args.join(',')} sql ${col.type}`);
      }
    }
  }
}

// --- 5. enum columns must be ENUM in SQL
let enumCols = 0;
for (const model of models) {
  const table = model.dbName ?? model.name;
  const cols = tables.get(table);
  if (!cols) continue;
  for (const field of model.fields) {
    if (field.kind !== 'enum') continue;
    const col = cols.get(field.dbName ?? field.name);
    if (!col) continue;
    enumCols++;
    if (!col.type.startsWith('ENUM')) errors.push(`\`${table}\`.\`${col}\` should be ENUM but is ${col.type}`);
  }
}
info.push(`enum columns checked: ${enumCols}`);

// ---------------------------------------------------------------------------------
for (const line of info) console.log('  •', line);
if (warnings.length) {
  console.log('\nWarnings:');
  warnings.forEach((w) => console.log('  ! ', w));
}
if (errors.length) {
  console.error(`\n✗ ${errors.length} problem(s) found:`);
  errors.slice(0, 60).forEach((e) => console.error('  -', e));
  if (errors.length > 60) console.error(`  … and ${errors.length - 60} more`);
  process.exit(1);
}
console.log('\n✓ Migration SQL matches the Prisma data model.');
