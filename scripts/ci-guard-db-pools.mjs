import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'coverage', '.turbo']);
export const LEGACY = JSON.parse(readFileSync(new URL('./db-pool-baseline.json', import.meta.url), 'utf8'));

// Fixed counts, never a directory exemption. Remove the runtime entries when
// the normally released @ima-jin/db/server replaces them (imajin-ai#3598).
export function poolUses(source, file) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const bindings = new Set(['postgres', 'Pool', 'Client']);
  let constructions = 0;
  let imports = 0;
  const driver = node => node && ts.isStringLiteral(node) && ['postgres', 'pg'].includes(node.text);
  function visit(node) {
    if (ts.isImportDeclaration(node) && driver(node.moduleSpecifier) && !node.importClause?.isTypeOnly) {
      imports += 1;
      if (node.importClause?.name) bindings.add(node.importClause.name.text);
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          if (!element.isTypeOnly) bindings.add(element.name.text);
        }
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && bindings.has(node.expression.text)) constructions += 1;
      if (ts.isPropertyAccessExpression(node.expression) && ['Pool', 'Client'].includes(node.expression.name.text)) {
        constructions += 1;
      }
      if (driver(node.arguments?.[0]) && (
        node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && /[Rr]equire$/.test(node.expression.text))
      )) imports += 1;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { constructions, imports };
}

export function scanPoolSource(source, file, baseline = LEGACY) {
  const actual = poolUses(source, file);
  const allowed = baseline[file] ?? { constructions: 0, imports: 0 };
  return actual.constructions > allowed.constructions || actual.imports > allowed.imports
    ? [`${file}: new raw database client; use @ima-jin/db/server`]
    : [];
}

export function scanPoolRepo(root = ROOT, baseline = LEGACY) {
  function walk(directory, prefix = '') {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      if (SKIP.has(entry.name)) return [];
      const file = prefix + entry.name;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return walk(path, `${file}/`);
      if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) return [];
      if (file === 'scripts/ci-guard-db-pools.mjs' || file === 'scripts/__tests__/ci-guard-db-pools.test.mjs') return [];
      return scanPoolSource(readFileSync(path, 'utf8'), file, baseline);
    });
  }
  return walk(root);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = scanPoolRepo();
  for (const failure of failures) console.error(failure);
  console.log(failures.length ? 'FAIL: new raw database clients.' : 'PASS: no new raw database clients (legacy rollout baseline retained).');
  process.exitCode = failures.length ? 1 : 0;
}
