import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkClientBundle, checkClientChunk } from '../check-db-client-bundle.mjs';

it('walks nested production JS chunks and ignores non-JS assets', () => {
  const root = mkdtempSync(join(tmpdir(), 'client-bundle-'));
  mkdirSync(join(root, '.next/static/chunks/nested'), { recursive: true });
  writeFileSync(join(root, '.next/static/chunks/nested/client.js'), 'export const maximum = 1;');
  writeFileSync(join(root, '.next/static/chunks/styles.css'), 'body {}');
  expect(checkClientBundle(root)).toBe(1);
  writeFileSync(join(root, '.next/static/chunks/nested/client.js'), 'DB_ACQUIRE_TIMEOUT');
  expect(() => checkClientBundle(root)).toThrow('Database server code');
});

it('requires built production chunks rather than passing an empty scan', () => {
  const root = mkdtempSync(join(tmpdir(), 'client-bundle-empty-'));
  mkdirSync(join(root, '.next/static/chunks'), { recursive: true });
  expect(() => checkClientBundle(root)).toThrow('run the app build');
});

it.each(['DB_ACQUIRE_TIMEOUT', 'DB_QUERY_TIMEOUT', 'idle_in_transaction_session_timeout', 'DATABASE_URL is not configured', 'postgres.js'])(
  'rejects the server-only marker %s', marker => expect(checkClientChunk(marker)).toBe(false),
);
