import { describe, it, expect } from 'vitest';
import { importWithRetry } from '../src/utils/lazyWithRetry';

describe('importWithRetry', () => {
  it('returns immediately when the first import succeeds', async () => {
    let attempts = 0;
    const result = await importWithRetry(async () => {
      attempts += 1;
      return { ok: true };
    }, 2, 1);
    expect(result).toEqual({ ok: true });
    expect(attempts).toBe(1);
  });

  it('retries transient dynamic import failures and resolves when a retry succeeds', async () => {
    let attempts = 0;
    const result = await importWithRetry(async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new TypeError('Failed to fetch dynamically imported module');
      }
      return { loaded: true };
    }, 2, 1);
    expect(result).toEqual({ loaded: true });
    expect(attempts).toBe(3);
  });

  it('rethrows the last error after exhausting retries', async () => {
    let attempts = 0;
    await expect(
      importWithRetry(async () => {
        attempts += 1;
        throw new TypeError(`Fetch failure #${attempts}`);
      }, 2, 1)
    ).rejects.toThrow('Fetch failure #3');
    expect(attempts).toBe(3);
  });
});
