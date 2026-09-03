import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceScope = '@parenting-assistant/';
const sourceExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

const foundationPackages = ['contracts', 'config', 'observability'];
const knownPackageRules = new Map([
  [
    'contracts',
    {
      allowedPackages: new Set(foundationPackages),
      reason: 'contracts/config/observability may not depend on business packages',
    },
  ],
  [
    'config',
    {
      allowedPackages: new Set(foundationPackages),
      reason: 'contracts/config/observability may not depend on business packages',
    },
  ],
  [
    'observability',
    {
      allowedPackages: new Set(foundationPackages),
      reason: 'contracts/config/observability may not depend on business packages',
    },
  ],
  [
    'domain',
    {
      allowedPackages: new Set(['contracts']),
      reason: 'domain may depend only on contracts',
    },
  ],
  [
    'safety',
    {
      allowedPackages: new Set(),
      reason: 'safety is an independent control-plane package',
    },
  ],
  [
    'channels',
    {
      allowedPackages: new Set([
        ...foundationPackages,
        // These are independent ports, not higher-level business orchestration.
        'safety',
        'providers',
      ]),
      reason: 'channels may not depend on agent, domain, db, apps, or testkit',
    },
  ],
  [
    'providers',
    {
      allowedPackages: new Set(),
      reason: 'providers is an independent adapter package',
    },
  ],
  [
    'db',
    {
      allowedPackages: new Set([...foundationPackages, 'domain']),
      reason:
        'db may implement foundation/domain ports but may not depend on orchestration or apps',
    },
  ],
  [
    'queue',
    {
      allowedPackages: new Set([...foundationPackages, 'db']),
      reason: 'queue may adapt db outbox ports but may not depend on domain orchestration or apps',
    },
  ],
  [
    'agent',
    {
      allowedPackages: new Set([
        ...foundationPackages,
        'domain',
        'safety',
        'providers',
        'channels',
      ]),
      reason:
        'agent may depend on contracts/domain/safety/providers/channels, not db, apps, or testkit',
    },
  ],
  [
    'local-alpha-core',
    {
      allowedPackages: new Set(['agent', 'config', 'contracts', 'db', 'domain', 'providers']),
      reason:
        'local-alpha-core may compose only the reviewed agent, configuration, contract, persistence, domain, and provider packages',
    },
  ],
  [
    'testkit',
    {
      allowedPackages: new Set([
        ...foundationPackages,
        'domain',
        'safety',
        'channels',
        'providers',
        'db',
        'queue',
        'agent',
      ]),
      reason: 'testkit may compose packages but may not depend on deployable apps',
    },
  ],
]);

if (process.argv.includes('--self-test')) {
  runSelfTest();
} else {
  runSelfTest({ quiet: true });
  await runRepositoryCheck();
}

async function runRepositoryCheck() {
  const workspace = await discoverWorkspace(repositoryRoot);
  const missingRules = [...workspace.packages].filter((name) => !knownPackageRules.has(name));
  if (missingRules.length > 0) {
    process.stderr.write(
      `Cross-layer import boundary check has no rule for package(s): ${missingRules.sort().join(', ')}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const files = await collectWorkspaceSourceFiles(repositoryRoot, workspace);
  const violations = [];
  let internalImportCount = 0;

  for (const file of files) {
    const content = await readFile(file, 'utf8');
    const sourceLayer = layerForRepositoryPath(file, repositoryRoot, workspace);
    if (sourceLayer === undefined) {
      continue;
    }
    const imports = parseImports(file, content);
    for (const imported of imports) {
      const target = resolveImportTarget(imported.specifier, file, repositoryRoot, workspace);
      if (target === undefined) {
        continue;
      }
      internalImportCount += 1;
      const violation = evaluateDependency(sourceLayer, target);
      if (violation !== undefined) {
        violations.push({
          ...violation,
          file: toRepositoryPath(file, repositoryRoot),
          line: imported.line,
          column: imported.column,
          importKind: imported.typeOnly ? 'type-only' : imported.kind,
          specifier: imported.specifier,
        });
      }
    }
  }

  violations.sort(compareViolations);
  if (violations.length > 0) {
    const rendered = violations.map(
      (violation) =>
        `${violation.file}:${violation.line}:${violation.column} ` +
        `[${violation.source.name} -> ${violation.target.name}] forbidden ` +
        `${violation.importKind} import '${violation.specifier}': ${violation.reason}`,
    );
    process.stderr.write(`Cross-layer import boundary check failed:\n${rendered.join('\n')}\n`);
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `Cross-layer import boundary check passed (${files.length} source files, ` +
      `${internalImportCount} internal imports).\n`,
  );
}

async function discoverWorkspace(root) {
  const packageNames = await childDirectoryNames(resolve(root, 'packages'));
  const appNames = await childDirectoryNames(resolve(root, 'apps'));
  return {
    packages: new Set(packageNames),
    apps: new Set(appNames),
  };
}

async function childDirectoryNames(parent) {
  let entries;
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch (error) {
    if (isMissingPathError(error)) {
      return [];
    }
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();
}

async function collectWorkspaceSourceFiles(root, workspace) {
  const sourceRoots = [
    ...[...workspace.packages].map((name) => resolve(root, 'packages', name, 'src')),
    ...[...workspace.apps].map((name) => resolve(root, 'apps', name, 'src')),
  ];
  const files = [];
  for (const sourceRoot of sourceRoots) {
    await collectSourceFiles(sourceRoot, files);
  }
  return files.sort();
}

async function collectSourceFiles(directory, files) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isMissingPathError(error)) {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      await collectSourceFiles(path, files);
    } else if (entry.isFile() && sourceExtensions.has(extname(entry.name))) {
      files.push(path);
    }
  }
}

function parseImports(file, content) {
  const sourceFile = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForFile(file),
  );
  const imports = [];

  const addImport = (node, moduleSpecifier, kind, typeOnly) => {
    if (!ts.isStringLiteralLike(moduleSpecifier)) {
      return;
    }
    const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    imports.push({
      specifier: moduleSpecifier.text,
      kind,
      typeOnly,
      line: location.line + 1,
      column: location.character + 1,
    });
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      addImport(
        node,
        node.moduleSpecifier,
        'static',
        importDeclarationIsTypeOnly(node.importClause),
      );
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      addImport(node, node.moduleSpecifier, 're-export', exportDeclarationIsTypeOnly(node));
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression !== undefined
    ) {
      addImport(node, node.moduleReference.expression, 'import-equals', node.isTypeOnly);
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (ts.isLiteralTypeNode(argument)) {
        addImport(node, argument.literal, 'import-type', true);
      }
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const argument = node.arguments[0];
      if (argument !== undefined) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          addImport(node, argument, 'dynamic', false);
        } else if (
          node.arguments.length === 1 &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'require'
        ) {
          addImport(node, argument, 'require', false);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return imports;
}

function importDeclarationIsTypeOnly(importClause) {
  if (importClause === undefined || importClause.name !== undefined) {
    return importClause?.isTypeOnly ?? false;
  }
  if (importClause.isTypeOnly) {
    return true;
  }
  const bindings = importClause.namedBindings;
  return (
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function exportDeclarationIsTypeOnly(declaration) {
  if (declaration.isTypeOnly) {
    return true;
  }
  const clause = declaration.exportClause;
  return (
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}

function scriptKindForFile(file) {
  const extension = extname(file).toLowerCase();
  if (extension === '.tsx') {
    return ts.ScriptKind.TSX;
  }
  if (extension === '.jsx') {
    return ts.ScriptKind.JSX;
  }
  if (['.js', '.mjs', '.cjs'].includes(extension)) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function resolveImportTarget(specifier, sourceFile, root, workspace) {
  const scopedTarget = workspaceTargetFromScopedSpecifier(specifier, workspace);
  if (scopedTarget !== undefined) {
    return scopedTarget;
  }

  if (specifier.startsWith(`${workspaceScope}`)) {
    return {
      kind: 'unknown',
      name: specifier.slice(workspaceScope.length).split('/')[0] ?? '',
    };
  }

  const withoutSuffix = specifier.split(/[?#]/u, 1)[0] ?? specifier;
  let targetPath;
  if (withoutSuffix.startsWith('.')) {
    targetPath = resolve(dirname(sourceFile), withoutSuffix);
  } else if (isAbsolute(withoutSuffix)) {
    targetPath = resolve(withoutSuffix);
  } else if (withoutSuffix.startsWith('packages/') || withoutSuffix.startsWith('apps/')) {
    targetPath = resolve(root, withoutSuffix);
  } else {
    return undefined;
  }

  return layerForRepositoryPath(targetPath, root, workspace);
}

function workspaceTargetFromScopedSpecifier(specifier, workspace) {
  if (!specifier.startsWith(workspaceScope)) {
    return undefined;
  }
  const name = specifier.slice(workspaceScope.length).split('/')[0];
  if (name === undefined || name.length === 0) {
    return undefined;
  }
  if (workspace.packages.has(name)) {
    return { kind: 'package', name };
  }
  if (workspace.apps.has(name)) {
    return { kind: 'app', name };
  }
  return undefined;
}

function layerForRepositoryPath(path, root, workspace) {
  const repositoryPath = toRepositoryPath(path, root);
  if (repositoryPath.startsWith('../') || repositoryPath === '..') {
    return undefined;
  }
  const parts = repositoryPath.split('/');
  const group = parts[0];
  const name = parts[1];
  if (name === undefined) {
    return undefined;
  }
  if (group === 'packages' && workspace.packages.has(name)) {
    return { kind: 'package', name };
  }
  if (group === 'apps' && workspace.apps.has(name)) {
    return { kind: 'app', name };
  }
  return undefined;
}

function evaluateDependency(source, target) {
  if (target.kind === 'unknown') {
    return {
      source,
      target,
      reason: `unknown internal workspace target '${target.name}'`,
    };
  }
  if (source.kind === target.kind && source.name === target.name) {
    return undefined;
  }

  if (source.kind === 'app') {
    if (target.kind === 'package') {
      return undefined;
    }
    return {
      source,
      target,
      reason: 'deployable apps may compose packages but may not import another app',
    };
  }

  if (target.kind === 'app') {
    return {
      source,
      target,
      reason: 'packages may not depend on deployable apps',
    };
  }

  const rule = knownPackageRules.get(source.name);
  if (rule === undefined) {
    return {
      source,
      target,
      reason: `no dependency rule is defined for package '${source.name}'`,
    };
  }
  if (rule.allowedPackages.has(target.name)) {
    return undefined;
  }
  return { source, target, reason: rule.reason };
}

function runSelfTest(options = {}) {
  const workspace = {
    packages: new Set(knownPackageRules.keys()),
    apps: new Set(['api', 'worker']),
  };
  const cases = [
    {
      name: 'allowed type-only domain dependency is parsed without a false positive',
      source: 'packages/domain/src/example.ts',
      content: "import type { OpaqueId } from '@parenting-assistant/contracts';",
      expectedViolations: 0,
      expectedTypeOnly: true,
    },
    {
      name: 'forbidden type-only dependency remains an architectural dependency',
      source: 'packages/domain/src/example.ts',
      content: "import type { AgentDecision } from '@parenting-assistant/agent';",
      expectedViolations: 1,
      expectedTypeOnly: true,
    },
    {
      name: 'inline type specifiers are classified as type-only',
      source: 'packages/domain/src/example.ts',
      content: "import { type OpaqueId } from '@parenting-assistant/contracts';",
      expectedViolations: 0,
      expectedTypeOnly: true,
    },
    {
      name: 'import type expressions are classified without a false positive',
      source: 'packages/domain/src/example.ts',
      content: "type ChildId = import('@parenting-assistant/contracts').OpaqueId;",
      expectedViolations: 0,
      expectedTypeOnly: true,
    },
    {
      name: 'mixed imports remain runtime imports',
      source: 'packages/domain/src/example.ts',
      content: "import { type AgentDecision, orchestrate } from '@parenting-assistant/agent';",
      expectedViolations: 1,
      expectedTypeOnly: false,
    },
    {
      name: 'comments and strings do not create imports',
      source: 'packages/channels/src/example.ts',
      content:
        "// import { agent } from '@parenting-assistant/agent';\n" +
        'const example = "import(\'@parenting-assistant/db\')";',
      expectedViolations: 0,
      expectedImportCount: 0,
    },
    {
      name: 'dynamic imports are checked',
      source: 'packages/agent/src/example.ts',
      content: "await import('@parenting-assistant/db');",
      expectedViolations: 1,
      expectedTypeOnly: false,
    },
    {
      name: 'relative cross-package imports are checked',
      source: 'packages/channels/src/example.ts',
      content: "export { run } from '../../agent/src/index.js';",
      expectedViolations: 1,
      expectedTypeOnly: false,
    },
    {
      name: 'apps may compose packages',
      source: 'apps/api/src/example.ts',
      content: "import { run } from '@parenting-assistant/agent';",
      expectedViolations: 0,
      expectedTypeOnly: false,
    },
  ];

  for (const testCase of cases) {
    const sourceFile = resolve(repositoryRoot, testCase.source);
    const sourceLayer = layerForRepositoryPath(sourceFile, repositoryRoot, workspace);
    assert.notEqual(sourceLayer, undefined, `${testCase.name}: source layer`);
    const imports = parseImports(sourceFile, testCase.content);
    if (testCase.expectedImportCount !== undefined) {
      assert.equal(imports.length, testCase.expectedImportCount, `${testCase.name}: import count`);
    } else {
      assert.equal(imports.length, 1, `${testCase.name}: import count`);
      assert.equal(
        imports[0]?.typeOnly,
        testCase.expectedTypeOnly,
        `${testCase.name}: import kind`,
      );
    }
    const violations = imports.flatMap((imported) => {
      const target = resolveImportTarget(imported.specifier, sourceFile, repositoryRoot, workspace);
      if (target === undefined) {
        return [];
      }
      const violation = evaluateDependency(sourceLayer, target);
      return violation === undefined ? [] : [violation];
    });
    assert.equal(
      violations.length,
      testCase.expectedViolations,
      `${testCase.name}: violation count`,
    );
  }

  if (!options.quiet) {
    process.stdout.write(`Cross-layer import boundary self-test passed (${cases.length} cases).\n`);
  }
}

function compareViolations(left, right) {
  return (
    left.file.localeCompare(right.file) ||
    left.line - right.line ||
    left.column - right.column ||
    left.specifier.localeCompare(right.specifier)
  );
}

function toRepositoryPath(path, root) {
  return relative(root, path).split(sep).join('/');
}

function isMissingPathError(error) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
