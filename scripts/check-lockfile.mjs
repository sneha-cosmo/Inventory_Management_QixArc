import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEP_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies'
];

// Resolve lockfile package paths without relying on the current machine's
// node_modules or platform. Scoped and nested packages can use ancestor entries.
function hasResolvedDependency(packages, ownerKey, dependencyName) {
  let ancestor = ownerKey;
  while (true) {
    const candidate = ancestor
      ? `${ancestor}/node_modules/${dependencyName}`
      : `node_modules/${dependencyName}`;
    if (packages[candidate]) return true;
    if (!ancestor) return false;

    const parentIndex = ancestor.lastIndexOf('/node_modules/');
    ancestor = parentIndex === -1 ? '' : ancestor.slice(0, parentIndex);
  }
}

/**
 * Compares package.json against package-lock.json (npm lockfile v2/v3)
 * and checks that transitive dependencies have resolved entries, including
 * optional binaries for other platforms. npm ci remains the authoritative
 * check for version compatibility and installation.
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

  for (const [ownerKey, entry] of Object.entries(lock.packages)) {
    if (!ownerKey) continue; // Root declarations were checked above.

    // Optional dependencies still belong in the lockfile even when npm does
    // not install them on this OS/CPU. Optional peers may legitimately be absent.
    for (const section of ['dependencies', 'optionalDependencies']) {
      for (const [depName, spec] of Object.entries(entry[section] || {})) {
        if (!hasResolvedDependency(lock.packages, ownerKey, depName)) {
          issues.push(
            `Missing resolved ${section} entry for "${depName}" (${spec}), required by "${ownerKey}"`
          );
        }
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
