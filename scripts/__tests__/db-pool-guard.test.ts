import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { poolUses, scanPoolRepo, scanPoolSource } from '../ci-guard-db-pools.mjs';

it.each([
  'postgres(url)', 'postgres \n (url)', 'new Pool()', 'new pg.Client()',
  "import sql from 'postgres'; sql(url)",
  "import { Pool as Driver } from 'pg'; new Driver()",
  "import * as pg from 'pg'; new pg.Pool()",
  "import { type Client, Pool } from 'pg'; new Pool()",
  "import 'postgres'",
  "const sql = require('postgres'); sql(url)",
  "const driver = await import('pg')",
])('rejects a new raw driver use: %s', source => {
  expect(scanPoolSource(source, 'src/new.ts')).toHaveLength(1);
});

it('permits type-only imports and shared factories', () => {
  expect(scanPoolSource("import type postgres from 'postgres'", 'src/types.ts')).toEqual([]);
  expect(scanPoolSource("import { createDb } from '@ima-jin/db/server'; createDb(schema)", 'src/db.ts')).toEqual([]);
  expect(poolUses("object.method(); import('unrelated'); require('other')", 'script.mjs'))
    .toEqual({ constructions: 0, imports: 0 });
});

it('ratchets existing exact-file allowances without a directory exemption', () => {
  const baseline = { 'scripts/legacy.mjs': { constructions: 1, imports: 1 } };
  const source = "import sql from 'postgres'; sql(url)";
  expect(scanPoolSource(source, 'scripts/legacy.mjs', baseline)).toEqual([]);
  expect(scanPoolSource(`${source}; sql(url)`, 'scripts/legacy.mjs', baseline)).toHaveLength(1);
  expect(scanPoolSource(source, 'scripts/new.mjs', baseline)).toHaveLength(1);
});

it('recurses into source, ignores generated output and its negative fixtures', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'dykil-pool-guard-'));
  for (const directory of ['src/nested', 'scripts', 'node_modules/driver', '.next']) {
    mkdirSync(join(fixture, directory), { recursive: true });
    writeFileSync(join(fixture, directory, 'db.ts'), 'postgres(url)');
  }
  mkdirSync(join(fixture, 'scripts/__tests__'));
  writeFileSync(join(fixture, 'scripts/ci-guard-db-pools.mjs'), 'postgres(url)');
  writeFileSync(join(fixture, 'scripts/__tests__/ci-guard-db-pools.test.mjs'), 'postgres(url)');
  writeFileSync(join(fixture, 'README.txt'), 'postgres(url)');
  expect(scanPoolRepo(fixture, {})).toHaveLength(2);
  expect(scanPoolRepo()).toEqual([]);
});
