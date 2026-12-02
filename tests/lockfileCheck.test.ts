import { describe, it, expect } from 'vitest';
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
});
