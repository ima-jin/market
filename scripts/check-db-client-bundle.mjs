import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function checkClientChunk(source) {
  return !/DB_ACQUIRE_TIMEOUT|DB_QUERY_TIMEOUT|idle_in_transaction_session_timeout|DATABASE_URL is not configured|postgres\.js/.test(source);
}

export function checkClientBundle(root = ROOT) {
  function chunks(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return chunks(path);
      return entry.name.endsWith('.js') ? [path] : [];
    });
  }
  const files = chunks(join(root, '.next/static/chunks'));
  if (!files.length) throw new Error('No production client chunks; run the app build first');
  for (const file of files) {
    if (!checkClientChunk(readFileSync(file, 'utf8'))) throw new Error('Database server code found in a production client chunk');
  }
  return files.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`PASS: ${checkClientBundle()} production client chunks contain no DB server-policy/driver markers.`);
}
