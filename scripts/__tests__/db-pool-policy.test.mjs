import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { createDb, getClient, getDatabasePoolHealth } from '@ima-jin/db/server';
import * as browser from '@ima-jin/db/client';
import { checkClientChunk } from '../check-db-client-bundle.mjs';

const root = new URL('../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const require = createRequire(import.meta.url);
const SLOT = Symbol.for('imajin.db.client');
const URL_SLOT = Symbol.for('imajin.db.client-url');
const originalMax = process.env.DB_POOL_MAX;
const fixtureUrl = 'postgres://localhost/pool_policy_fixture';

afterEach(async () => {
  const client = globalThis[SLOT];
  if (client) await client.end({ timeout: 0 });
  Reflect.deleteProperty(globalThis, SLOT);
  Reflect.deleteProperty(globalThis, URL_SLOT);
  if (originalMax === undefined) delete process.env.DB_POOL_MAX;
  else process.env.DB_POOL_MAX = originalMax;
});

test('uses the published supported dependency and browser-only runtime entry', () => {
  assert.equal(manifest.dependencies['@ima-jin/db'], '^0.9.6');
  assert.equal(browser.DEFAULT_POOL_MAX, 1);
  assert.equal(browser.poolMax({}), 1);
  assert.equal('createDb' in browser, false);
  assert.equal('getClient' in browser, false);
});

test('client bundle guard rejects database server-policy and driver markers', () => {
  assert.equal(checkClientChunk('export const DEFAULT_POOL_MAX = 1;'), true);
  for (const marker of ['DB_ACQUIRE_TIMEOUT', 'DB_QUERY_TIMEOUT', 'idle_in_transaction_session_timeout', 'DATABASE_URL is not configured', 'postgres.js']) {
    assert.equal(checkClientChunk(marker), false);
  }
});

test('shares a bounded one-slot singleton across schemas and ESM/CJS bundle copies', () => {
  delete process.env.DB_POOL_MAX;
  assert.deepEqual(getDatabasePoolHealth(), { max: 1, inFlight: 0, oldestCheckoutMs: 0 });
  assert.equal(globalThis[SLOT], undefined);
  const options = { url: fixtureUrl, allocation: 1 };
  createDb({}, options);
  createDb({}, options);
  const client = getClient(options);
  assert.equal(require('@ima-jin/db/server').getClient(options), client);
  assert.equal(getClient(options), client);
  assert.equal(client.options.max, 1);
  assert.equal(client.options.idle_timeout, 20);
  assert.equal(client.options.connect_timeout, 10);
  assert.equal(client.options.connection.statement_timeout, 30_000);
  assert.equal(client.options.connection.idle_in_transaction_session_timeout, 60_000);
  const source = readFileSync(new URL('node_modules/@ima-jin/db/src/client.ts', root), 'utf8');
  assert.match(source, /DB_ACQUIRE_TIMEOUT_MS['"], 10_000/);
  assert.match(source, /DB_QUERY_TIMEOUT_MS['"], 40_000/);
});

for (const value of ['', '0', '-1', '1.5', '6', 'invalid', '01', ' 1', '2', '3', '4', '5']) {
  test(`rejects DB_POOL_MAX=${JSON.stringify(value)} before client creation for allocation 1`, () => {
    process.env.DB_POOL_MAX = value;
    assert.throws(() => getClient({ url: fixtureUrl, allocation: 1 }), /DB_POOL_MAX/);
    assert.equal(globalThis[SLOT], undefined);
  });
}

test('rejects missing explicit vault configuration without an env fallback', () => {
  process.env.DB_POOL_MAX = '1';
  assert.throws(() => getClient({ url: '', allocation: 1 }), /DATABASE_URL/);
  assert.equal(globalThis[SLOT], undefined);
});

test('cannot reuse an oversized HMR singleton or silently change its vault URL', () => {
  process.env.DB_POOL_MAX = '5';
  const client = getClient({ url: fixtureUrl, allocation: 5 });
  process.env.DB_POOL_MAX = '1';
  assert.throws(() => getClient({ url: fixtureUrl, allocation: 1 }), /allocation/);
  assert.equal(globalThis[SLOT], client);
  assert.throws(() => getClient({ url: 'postgres://localhost/different_fixture', allocation: 1 }), /URL changed/);
});

test('baseline contains only reasoned test/data-migration exceptions, never runtime initializers', () => {
  const baseline = JSON.parse(readFileSync(new URL('scripts/db-pool-baseline.json', root), 'utf8'));
  for (const [file, allowance] of Object.entries(baseline)) {
    assert.match(file, /__tests__|scripts\/.*(?:migrat|baseline|import-legacy|soak\/)/);
    assert.ok(allowance.reason?.length >= 20, file);
    assert.equal(file.startsWith('app/'), false);
    assert.ok(!file.startsWith('src/') || file.includes('/__tests__/'), file);
  }
});

const adapters = {
  coffee: { file: 'src/server.ts', operation: 'start', vault: true },
  learn: { file: 'src/db/client.ts', operation: 'factory', vault: true },
  market: { file: 'src/db/index.ts', operation: 'initialize', vault: true },
  'imajin-events': { file: 'src/db/index.ts', operation: 'proxy', vault: true },
  links: { file: 'src/db/index.ts', operation: 'proxy' },
  '@imajin/fixready': { file: 'src/db/index.ts', operation: 'proxy' },
  '@imajin/karaoke': { file: 'src/db/index.ts', operation: 'proxy' },
  '@imajin/scorecard': { file: 'src/db/index.ts', operation: 'proxy' },
};

test('the real app adapter preserves its boot gate, URL source and published singleton across reloads', () => {
  process.env.DB_POOL_MAX = '1';
  if (manifest.name === 'dykil') {
    const source = readFileSync(new URL('src/lib/db-pool.ts', root), 'utf8');
    const exports = {};
    runInNewContext(ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, process, require: () => browser });
    exports.assertPoolAllocation();
    process.env.DB_POOL_MAX = '2';
    assert.throws(() => exports.assertPoolAllocation(), /allocation/);
    assert.equal(globalThis[SLOT], undefined);
    const boot = readFileSync(new URL('instrumentation.ts', root), 'utf8');
    assert.ok(boot.lastIndexOf('assertPoolAllocation();') < boot.indexOf('await bootstrapSigningIdentity()'));
    return;
  }
  const adapter = adapters[manifest.name];
  assert.ok(adapter, 'Every consumer needs an adapter contract');
  const source = readFileSync(new URL(adapter.file, root), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const config = { DATABASE_URL: fixtureUrl, databaseUrl: fixtureUrl };
  const environment = { DATABASE_URL: 'postgres://localhost/stale_env_fixture' };
  const calls = [];
  let ready = !adapter.vault;
  let installed;
  const store = {};
  function load() {
    const exports = {};
    const getConfig = () => {
      if (!ready) throw new Error('Vault configuration unavailable');
      return config;
    };
    runInNewContext(compiled, {
      exports, globalThis: store, process: { env: environment },
      require(name) {
        if (name === '@ima-jin/db/server') return {
          createDb(schema, options) { calls.push(options); return createDb(schema, options); },
          getClient,
        };
        if (name.endsWith('schema')) return {};
        if (name === './db') return { setDatabase(database) { installed = database; } };
        return { serverConfig: getConfig, getServerConfig: getConfig };
      },
    });
    return exports;
  }
  function use(exports) {
    if (adapter.operation === 'start') { exports.start(); return installed.select(); }
    if (adapter.operation === 'factory') return exports.createDatabase().select();
    if (adapter.operation === 'initialize') exports.initializeDatabase();
    return exports.db.select();
  }
  if (adapter.vault) {
    assert.throws(() => use(load()), /Vault configuration unavailable/);
    assert.equal(globalThis[SLOT], undefined);
    ready = true;
  } else {
    environment.DATABASE_URL = undefined;
    const inert = load();
    assert.equal(globalThis[SLOT], undefined);
    assert.throws(() => use(inert), /DATABASE_URL/);
    environment.DATABASE_URL = fixtureUrl;
  }
  calls.length = 0;
  use(load());
  const client = globalThis[SLOT];
  assert.equal(client.options.max, 1);
  use(load());
  assert.equal(globalThis[SLOT], client);
  assert.ok(calls.length >= 1);
  assert.ok(calls.every(options => options.url === fixtureUrl && options.allocation === 1));
  if (adapter.vault) assert.equal(environment.DATABASE_URL, 'postgres://localhost/stale_env_fixture');
});
