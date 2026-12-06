import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { checkLockfileSync, runLockfileCheck } from '../scripts/check-lockfile.mjs';

describe('Lockfile sync checker (scripts/check-lockfile.mjs)', () => {
  it('flags missing dependencies, spec mismatches, and stale lockfile entries', () => {
    const pkg = {
      name: 'demo-app',
      version: '1.0.0',
      dependencies: { react: '^18.3.1' },
      devDependencies: { eslint: '^10.14.0', vitest: '^5.0.5' }
    };

    const brokenLock = {
      lockfileVersion: 3,
      packages: {
        '': {
          name: 'demo-app',
          version: '1.0.0',
          dependencies: { react: '^18.0.0' },
          devDependencies: { vitest: '^5.0.5', oldPkg: '^1.0.0' }
        },
        'node_modules/react': { version: '18.0.0' },
        'node_modules/vitest': { version: '5.0.5' }
      }
    };

    const issues = checkLockfileSync(pkg, brokenLock);
    expect(issues.some(i => i.includes('react'))).toBe(true);
    expect(issues.some(i => i.includes('eslint'))).toBe(true);
    expect(issues.some(i => i.includes('oldPkg'))).toBe(true);
  });

  it('passes when package.json and package-lock.json in the workspace are in sync', () => {
    const result = runLockfileCheck(process.cwd());
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('rejects missing optional binaries for another platform even when direct dependencies match', () => {
    const pkg = { dependencies: { bundler: '^1.0.0' } };
    const lock = {
      packages: {
        '': pkg,
        'node_modules/bundler': {
          version: '1.0.0',
          optionalDependencies: { '@native/linux-x64': '1.0.0', '@native/win32-x64': '1.0.0' }
        },
        'node_modules/@native/linux-x64': { version: '1.0.0', os: ['linux'], cpu: ['x64'] }
      }
    };

    expect(checkLockfileSync(pkg, lock)).toEqual([
      expect.stringContaining('"@native/win32-x64"'),
    ]);
  });

  it('accepts dependencies resolved locally, from an ancestor, and from the root', () => {
    const pkg = { dependencies: { bundler: '^1.0.0' } };
    const lock = {
      packages: {
        '': pkg,
        'node_modules/bundler': {
          version: '1.0.0',
          dependencies: { '@scope/compiler': '^1.0.0' }
        },
        'node_modules/bundler/node_modules/@scope/compiler': {
          version: '1.0.0',
          dependencies: { shared: '^1.0.0' },
          optionalDependencies: { '@native/linux-x64': '1.0.0', '@native/win32-x64': '1.0.0' },
          peerDependencies: { 'optional-integration': '^1.0.0' },
          peerDependenciesMeta: { 'optional-integration': { optional: true } }
        },
        'node_modules/shared': { version: '1.0.0' },
        'node_modules/bundler/node_modules/@native/linux-x64': { version: '1.0.0' },
        'node_modules/bundler/node_modules/@scope/compiler/node_modules/@native/win32-x64': {
          version: '1.0.0'
        }
      }
    };

    expect(checkLockfileSync(pkg, lock)).toEqual([]);
  });

  it('does not resolve a missing optional dependency from an unrelated sibling package', () => {
    const pkg = { dependencies: { bundler: '^1.0.0', other: '^1.0.0' } };
    const lock = {
      packages: {
        '': pkg,
        'node_modules/bundler': {
          version: '1.0.0',
          optionalDependencies: { '@native/win32-x64': '1.0.0' }
        },
        'node_modules/other': { version: '1.0.0' },
        'node_modules/other/node_modules/@native/win32-x64': { version: '1.0.0' }
      }
    };

    expect(checkLockfileSync(pkg, lock)).toEqual([
      expect.stringContaining('"@native/win32-x64"'),
    ]);
  });

  it('reports the owner of a missing transitive dependency', () => {
    const pkg = { dependencies: { bundler: '^1.0.0' } };
    const lock = {
      packages: {
        '': pkg,
        'node_modules/bundler': { version: '1.0.0', dependencies: { compiler: '^2.0.0' } }
      }
    };

    const issues = checkLockfileSync(pkg, lock);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('node_modules/bundler');
    expect(issues[0]).toContain('"compiler"');
  });

  it('detects a removed native package in the actual project lockfile without consulting node_modules', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.resolve('package-lock.json'), 'utf8'));
    const nativePackage = 'node_modules/@tailwindcss/oxide-linux-x64-gnu';
    expect(lock.packages[nativePackage]).toBeDefined();
    delete lock.packages[nativePackage];

    expect(checkLockfileSync(pkg, lock)).toContainEqual(
      expect.stringContaining('"@tailwindcss/oxide-linux-x64-gnu"')
    );
  });
});
