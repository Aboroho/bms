#!/usr/bin/env node
/**
 * ROMS — generate the initial MySQL migration DDL from the Prisma DMMF.
 *
 * Why this exists
 * ---------------
 * The project is developed in a sandbox where the Prisma *native* schema engine
 * cannot be downloaded (binaries.prisma.sh is unreachable), so `prisma migrate
 * diff --script` cannot run here. The Prisma CLI nevertheless ships a WebAssembly
 * build of the schema parser (`prisma_schema_build_bg.wasm`) which exposes
 * `get_dmmf`. This script uses that WASM parser to obtain the exact data model
 * (including `@map`, native types, relation fields and default values) and emits
 * deterministic, reviewable MySQL DDL that matches Prisma's own conventions for
 * the MySQL connector.
 *
 * The generated SQL is committed as `prisma/migrations/0001_init/migration.sql`.
 * On a real machine you can *verify* the result with:
 *     npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
 * and the project also ships `npm run verify:schema-sql` which cross-checks the
 * committed SQL against the DMMF (tables, columns, nullability, indexes, FKs).
 *
 * Usage:
 *     node scripts/generate-sql-from-dmmf.mjs [outFile]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCHEMA = path.join(ROOT, 'prisma', 'schema.prisma');
const WASM = path.join(ROOT, 'node_modules', 'prisma', 'build', 'prisma_schema_build_bg.wasm');

/** Read the DMMF using the WASM schema parser shipped with the Prisma CLI. */
export function readDmmf(schemaPath = SCHEMA) {
  if (!fs.existsSync(WASM)) {
    throw new Error(
      `Prisma schema parser not found at ${WASM}. Run "npm install" first (the parser ships with the prisma CLI package).`,
    );
  }
  const module_ = new WebAssembly.Module(fs.readFileSync(WASM));
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  let instance = null;
  const externrefs = [];
  const imports = {
    __wbindgen_placeholder__: {
      __wbg_set_message_f22ac4a6869ee695: (p, l) => {
        throw new Error('Prisma schema parser panic: ' + decoder.decode(new Uint8Array(instance.memory.buffer, p, l)));
      },
      __wbg_Error_e83987f665cf5504: (p, l) => new Error(decoder.decode(new Uint8Array(instance.memory.buffer, p, l))),
      __wbg___wbindgen_throw_b855445ff6a94295: (p, l) => {
        throw new Error(decoder.decode(new Uint8Array(instance.memory.buffer, p, l)));
      },
      __wbindgen_init_externref_table: () => {
        const table = instance.exports.__wbindgen_externrefs;
        const r = table.grow(4);
        table.set(0, undefined);
        table.set(r, undefined);
        table.set(r + 1, null);
        table.set(r + 2, true);
        table.set(r + 3, false);
      },
    },
  };
  instance = new WebAssembly.Instance(module_, imports);
  const ex = instance.exports;

  const payload = encoder.encode(JSON.stringify({ prismaSchema: fs.readFileSync(schemaPath, 'utf8'), noColor: true }));
  const ptr = ex.__wbindgen_malloc(payload.length, 1);
  new Uint8Array(ex.memory.buffer, ptr, payload.length).set(payload);
  const [outPtr, outLen, errRef, errFlag] = ex.get_dmmf(ptr, payload.length);
  if (errFlag) {
    const err = ex.__wbindgen_externrefs.get(errRef);
    const message = err && err.message ? err.message : 'unknown schema error';
    try {
      ex.__externref_table_dealloc(errRef);
    } catch {
      /* ignore */
    }
    throw new Error('Invalid Prisma schema:\n' + message);
  }
  if (!outLen) throw new Error('Prisma schema parser returned no data model');
  const dmmf = JSON.parse(decoder.decode(new Uint8Array(ex.memory.buffer, outPtr, outLen)));
  externrefs.length = 0;
  return dmmf;
}

// ---------------------------------------------------------------------------------
// scalar type mapping (Prisma MySQL connector conventions)
// ---------------------------------------------------------------------------------
const DEFAULT_NATIVE = {
  String: 'VARCHAR(191)',
  Int: 'INT',
  BigInt: 'BIGINT',
  Float: 'DOUBLE',
  Decimal: 'DECIMAL(65,30)',
  Boolean: 'TINYINT(1)',
  DateTime: 'DATETIME(3)',
  Json: 'JSON',
  Bytes: 'LONGBLOB',
};

function nativeType(field) {
  if (field.nativeType) {
    const [name, args] = field.nativeType;
    return args && args.length ? `${name.toUpperCase()}(${args.join(',')})` : name.toUpperCase();
  }
  return DEFAULT_NATIVE[field.type] ?? 'VARCHAR(191)';
}

const quote = (id) => '`' + id + '`';

/**
 * Render a Prisma referential action (DMMF CamelCase, e.g. `SetNull`,
 * `NoAction`) as the SQL keyword(s). Never use plain `toUpperCase()` here —
 * it would emit the invalid `SETNULL` / `NOACTION` instead of the required
 * `SET NULL` / `NO ACTION`.
 */
const referentialAction = (action) =>
  String(action ?? 'Restrict')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toUpperCase();
const sqlString = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function enumValues(dmmf, name) {
  const e = dmmf.datamodel.enums.find((x) => x.name === name);
  return e ? e.values.map((v) => v.name) : [];
}

/** Inline default rendering, following what the Prisma MySQL connector emits. */
function defaultClause(field, dmmf, model) {
  if (!field.hasDefaultValue) return '';
  const d = field.default;
  if (field.kind === 'enum') {
    const values = enumValues(dmmf, field.type);
    if (d !== null && typeof d === 'object' && d.name === undefined) {
      // fallback below
    }
    const value = typeof d === 'string' ? d : d && d.name ? d.name : null;
    if (value && values.includes(value)) return ` DEFAULT ${sqlString(value)}`;
    return '';
  }
  if (d === null) return '';
  if (typeof d === 'string') return ` DEFAULT ${sqlString(d)}`;
  if (typeof d === 'number' || typeof d === 'bigint') return ` DEFAULT ${d}`;
  if (typeof d === 'boolean') return ` DEFAULT ${d ? 'true' : 'false'}`;
  if (typeof d === 'object') {
    if (Array.isArray(d)) return '';
    switch (d.name) {
      case 'now':
        return field.type === 'DateTime' ? ' DEFAULT CURRENT_TIMESTAMP(3)' : '';
      case 'autoincrement':
        return ' AUTO_INCREMENT';
      case 'cuid':
      case 'uuid':
      case 'nanoid':
      case 'ulid':
        return '';
      case 'dbgenerated': {
        // MySQL before 8.0.13 does not permit expression defaults; Prisma itself
        // falls back to a trigger-free plain default for now()/CURRENT_TIMESTAMP.
        const raw = String(d.args?.[0] ?? '');
        if (/^current_timestamp/i.test(raw)) {
          return field.type === 'DateTime' ? ' DEFAULT CURRENT_TIMESTAMP(3)' : '';
        }
        return ` DEFAULT (${raw})`;
      }
      case 'auto':
        return '';
      default:
        return '';
    }
  }
  return '';
}

function columnName(field) {
  return field.dbName ?? field.name;
}

export function generateSql(dmmf) {
  const models = dmmf.datamodel.models;
  const tableName = (m) => m.dbName ?? m.name;
  const lines = [];
  const push = (s = '') => lines.push(s);

  push('-- =====================================================================================');
  push('-- ROMS — initial database schema (MySQL 8 / MariaDB 10.6+)');
  push('--');
  push('-- Generated from prisma/schema.prisma (Prisma DMMF) by scripts/generate-sql-from-dmmf.mjs.');
  push('-- The application uses ONE existing database: this migration creates tables, indexes and');
  push('-- foreign keys inside it. It never creates or drops a database.');
  push('--');
  push('-- Conventions: DECIMAL for money, UTC DATETIME(3) timestamps, utf8mb4/InnoDB.');
  push('-- =====================================================================================');
  push();

  // ---- tables (no FKs; FKs added afterwards to keep creation order-independent)
  for (const model of models) {
    const cols = [];
    const pk = model.primaryKey;
    // Foreign-key scalar columns are flagged `isReadOnly` in the DMMF, so they must
    // NOT be skipped — only relation *object* fields are rendered as constraints.
    const relationScalarFields = new Set(
      model.fields.filter((f) => f.kind === 'object').flatMap((f) => f.relationFromFields ?? []),
    );
    for (const field of model.fields) {
      if (field.kind === 'object') continue; // relation (handled via FK columns of the owning side)
      if (field.kind === 'unsupported') continue;
      if (field.isReadOnly && !relationScalarFields.has(field.name)) continue;
      const name = columnName(field);
      let type;
      if (field.kind === 'enum') {
        type = `ENUM(${enumValues(dmmf, field.type)
          .map((v) => sqlString(v))
          .join(', ')})`;
      } else {
        type = nativeType(field);
      }
      const isId = field.isId;
      const nullability = field.isRequired || isId ? ' NOT NULL' : ' NULL';
      let def = isId && field.type === 'Int' ? '' : defaultClause(field, dmmf, model);
      if (isId && field.hasDefaultValue && field.default?.name === 'autoincrement') def = '';
      if (isId && field.type === 'BigInt' && field.default?.name === 'autoincrement') def = ' AUTO_INCREMENT';
      cols.push(`  ${quote(name)} ${type}${nullability}${def}`);
    }

    if (pk) {
      cols.push(`  PRIMARY KEY (${pk.fields.map((f) => quote(f)).join(', ')})`);
    } else {
      const idField = model.fields.find((f) => f.isId);
      if (idField) cols.push(`  PRIMARY KEY (${quote(columnName(idField))})`);
    }

    // single-field uniques (composite uniques become separate indexes)
    for (const field of model.fields) {
      if (field.isUnique && !field.isId && field.kind !== 'object') {
        cols.push(`  UNIQUE INDEX ${quote(tableName(model) + '_' + columnName(field) + '_key')} (${quote(columnName(field))})`);
      }
    }
    for (const uq of model.uniqueIndexes ?? []) {
      if (uq.fields.length <= 1) continue;
      const name = tableName(model) + '_' + uq.fields.map((f) => columnName(model.fields.find((x) => x.name === f) ?? { name: f })).join('_') + '_key';
      cols.push(`  UNIQUE INDEX ${quote(name)} (${uq.fields.map((f) => quote(f)).join(', ')})`);
    }
    // non-unique indexes declared in the schema
    for (const idx of model.indexes ?? []) {
      const cols2 = idx.fields.map((f) => quote(columnName(model.fields.find((x) => x.name === f.name) ?? { name: f.name })));
      const name = tableName(model) + '_' + idx.fields.map((f) => columnName(model.fields.find((x) => x.name === f.name) ?? { name: f.name })).join('_') + '_idx';
      cols.push(`  INDEX ${quote(name)} (${cols2.join(', ')})`);
    }

    push(`CREATE TABLE ${quote(tableName(model))} (`);
    push(cols.join(',\n'));
    push(') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;');
    push();
  }

  // ---- foreign keys + supporting indexes
  const fkLines = [];
  const indexStatements = [];
  for (const model of models) {
    const t = tableName(model);
    const existingIndexPrefixes = new Set();
    for (const idx of model.indexes ?? []) existingIndexPrefixes.add(idx.fields[0].name);
    for (const uq of model.uniqueIndexes ?? []) existingIndexPrefixes.add(uq.fields[0]);
    for (const field of model.fields) if (field.isUnique && field.kind !== 'object') existingIndexPrefixes.add(field.name);

    for (const field of model.fields) {
      if (field.kind !== 'object' || !field.relationFromFields || field.relationFromFields.length === 0) continue;
      const target = models.find((m) => m.name === field.type);
      if (!target) continue;
      const targetTable = tableName(target);
      const fromCols = field.relationFromFields.map((f) => columnName(model.fields.find((x) => x.name === f)));
      const toCols = (field.relationToFields && field.relationToFields.length
        ? field.relationToFields
        : [target.fields.find((x) => x.isId)?.name]
      ).map((f) => columnName(target.fields.find((x) => x.name === f) ?? { name: f, dbName: f }));

      // index for the FK columns if one does not already start with the first column
      if (!existingIndexPrefixes.has(field.relationFromFields[0])) {
        const name = t + '_' + fromCols.join('_') + '_idx';
        indexStatements.push(`CREATE INDEX ${quote(name)} ON ${quote(t)} (${fromCols.map((c) => quote(c)).join(', ')});`);
        existingIndexPrefixes.add(field.relationFromFields[0]);
      }

      const onDelete = field.relationOnDelete ?? 'Restrict';
      const onUpdate = field.relationOnUpdate ?? 'Cascade';
      const fkName = t + '_' + fromCols.join('_') + '_fkey';
      fkLines.push(
        `ALTER TABLE ${quote(t)} ADD CONSTRAINT ${quote(fkName)} FOREIGN KEY (${fromCols
          .map((c) => quote(c))
          .join(', ')}) REFERENCES ${quote(targetTable)} (${toCols
          .map((c) => quote(c))
          .join(', ')}) ON DELETE ${referentialAction(onDelete)} ON UPDATE ${referentialAction(onUpdate)};`,
      );
    }
  }

  if (indexStatements.length) {
    push('-- -------------------------------------------------------------------------------------');
    push('-- Indexes supporting foreign keys');
    push('-- -------------------------------------------------------------------------------------');
    indexStatements.forEach(push);
    push();
  }

  push('-- -------------------------------------------------------------------------------------');
  push('-- Foreign keys');
  push('-- -------------------------------------------------------------------------------------');
  fkLines.forEach(push);
  push();

  return lines.join('\n');
}

function main() {
  const outFile = process.argv[2] ?? path.join(ROOT, 'prisma', 'migrations', '0001_init', 'migration.sql');
  const dmmf = readDmmf();
  const sql = generateSql(dmmf);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, sql);
  const tables = dmmf.datamodel.models.length;
  console.log(`Wrote ${outFile}`);
  console.log(`  tables: ${tables}`);
  console.log(`  bytes:  ${sql.length}`);
  console.log(`  sha256: ${crypto.createHash('sha256').update(sql).digest('hex')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main();
}
