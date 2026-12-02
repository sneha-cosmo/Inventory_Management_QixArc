import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEP_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies'
];

/**
 * Compares package.json against package-lock.json (npm lockfile v2/v3)
 * and returns a list of mismatch descriptions.
 */
export function checkLockfileSync(pkg, lock) {
  const issues = [];

  if (!pkg || typeof pkg !== 'object') {
    return ['package.json is invalid or empty'];
  }
  if (!lock || typeof lock !== 'object') {
    return ['package-lock.json is invalid or empty'];
  }
  if (!lock.packages || typeof lock.packages !== 'object' || !lock.packages['']) {
    return ['package-lock.json is missing packages[""] root entry (expected lockfileVersion 2 or 3)'];
  }

  const rootEntry = lock.packages[''];

  if (pkg.name && rootEntry.name && pkg.name !== rootEntry.name) {
    issues.push(`Root name mismatch: package.json="${pkg.name}" vs package-lock.json="${rootEntry.name}"`);
  }
  if (pkg.version && rootEntry.version && pkg.version !== rootEntry.version) {
    issues.push(`Root version mismatch: package.json="${pkg.version}" vs package-lock.json="${rootEntry.version}"`);
  }

  for (const section of DEP_SECTIONS) {
    const pkgDeps = pkg[section] || {};
    const lockDeps = rootEntry[section] || {};

    for (const [depName, spec] of Object.entries(pkgDeps)) {
      if (!(depName in lockDeps)) {
        issues.push(`Missing in package-lock.json root ${section}: "${depName}" (${spec})`);
      } else if (lockDeps[depName] !== spec) {
        issues.push(
          `Version spec mismatch in ${section} for "${depName}": package.json="${spec}" vs package-lock.json="${lockDeps[depName]}"`
        );
      }

      const resolvedKey = `node_modules/${depName}`;
      if (!lock.packages[resolvedKey]) {
        issues.push(`Missing resolved entry "${resolvedKey}" in package-lock.json packages map`);
      }
    }

    for (const depName of Object.keys(lockDeps)) {
      if (!(depName in pkgDeps)) {
        issues.push(`Stale dependency in package-lock.json root ${section}: "${depName}" (not in package.json)`);
      }
    }
  }

  return issues;
}

export function runLockfileCheck(rootDir = process.cwd()) {
  const pkgPath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');

  if (!fs.existsSync(pkgPath)) {
    return { ok: false, issues: ['package.json not found'] };
  }
  if (!fs.existsSync(lockPath)) {
    return { ok: false, issues: ['package-lock.json not found'] };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const issues = checkLockfileSync(pkg, lock);
  return { ok: issues.length === 0, issues };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = runLockfileCheck(process.cwd());
  if (!result.ok) {
    console.error('❌ Lockfile sync check failed (package.json vs package-lock.json):');
    for (const issue of result.issues) {
      console.error(`  - ${issue}`);
    }
    process.exit(1);
  }
  console.log('✅ Lockfile sync check passed: package.json and package-lock.json are in sync.');
}
