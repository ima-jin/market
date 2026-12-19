import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanPoolSource, scanPoolRepo } from '../ci-guard-db-pools.mjs';

for (const source of [
  'postgres(url)',
  'postgres \n (url)',
  "import driver from 'postgres'; driver(url)",
  "const driver = require('postgres'); driver(url)",
  "const driver = await import('postgres')",
  "import { Pool as Driver } from 'pg'; new Driver()",
  "const driver = await import('pg')",
  'new Pool()',
  'new pg.Pool()',
]) {
  test(`rejects new raw construction/import: ${source}`, () => {
    assert.equal(scanPoolSource(source, 'src/new-db.ts').length, 1);
    assert.equal(scanPoolSource(source, 'scripts/new.mjs').length, 1);
  });
}

test('permits type-only imports and the published shared server', () => {
  assert.deepEqual(scanPoolSource("import type postgres from 'postgres';", 'src/types.ts'), []);
  assert.deepEqual(scanPoolSource("import { createDb } from '@ima-jin/db/server'; createDb(schema);", 'src/db.ts'), []);
});

test('ratchets fixed counts without exempting a directory', () => {
  const baseline = { 'src/legacy.ts': { constructions: 1, imports: 0 } };
  assert.deepEqual(scanPoolSource('postgres(url)', 'src/legacy.ts', baseline), []);
  assert.equal(scanPoolSource('postgres(url); postgres(url)', 'src/legacy.ts', baseline).length, 1);
  assert.equal(scanPoolSource('postgres(url)', 'src/other.ts', baseline).length, 1);
  assert.equal(scanPoolSource('new pg.Client(); new pg.Client()', 'src/legacy.ts', baseline).length, 1);
});

test('recurses through source and scripts but skips generated dependencies', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'pool-guard-'));
  for (const dir of ['src', 'scripts', 'node_modules/driver']) {
    mkdirSync(join(fixture, dir), { recursive: true });
    writeFileSync(join(fixture, dir, 'client.ts'), 'postgres(url)');
  }
  assert.equal(scanPoolRepo(fixture, {}).length, 2);
});

test('the real repo has no raw clients beyond its explicitly pending rollout baseline', () => {
  assert.deepEqual(scanPoolRepo(), []);
});

test('the guard and its tests are wired into package scripts and existing CI', () => {
  const root = new URL('../../', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(manifest.scripts['check:db-pools'], 'node scripts/ci-guard-db-pools.mjs');
  assert.equal(manifest.scripts['test:db-pools'], 'node --test scripts/__tests__/ci-guard-db-pools.test.mjs');
  const fullCi = new URL('.github/workflows/ci.yml', root);
  const workflow = existsSync(fullCi) ? fullCi : new URL('.github/workflows/deploy-contract.yml', root);
  const source = readFileSync(workflow, 'utf8');
  assert.match(source, /(?:node scripts\/ci-guard-db-pools\.mjs|npm run check:db-pools)/);
  assert.match(source, /(?:node --test scripts\/__tests__\/ci-guard-db-pools\.test\.mjs|npm run test:db-pools)/);
});
