import { describe, it, expect } from 'vitest';
import { scanContentForSecrets } from '../scripts/check-bundle-secrets.mjs';

describe('Bundle Secret Hygiene Checker (scripts/check-bundle-secrets.mjs)', () => {
  it('flags GEMINI, AIza, and api_key style strings', () => {
    const samples = [
      'const key = process.env.GEMINI_API_KEY;',
      'const provider = "GEMINI";',
      'const token = "AIzaSyDummyKey1234567890";',
      '{"api_key":"secret"}',
      'const apiKey = "abc";'
    ];

    for (const sample of samples) {
      const findings = scanContentForSecrets(sample, 'dist/assets/index.js');
      expect(findings.length).toBeGreaterThan(0);
    }
  });

  it('passes clean application bundle code', () => {
    const clean = 'export function calculateGst(amount, rate) { return (amount * rate) / 100; }';
    expect(scanContentForSecrets(clean, 'dist/assets/index.js')).toEqual([]);
  });
});
