import { describe, it, expect } from 'vitest';
import {
  checkContentForLiteralDates,
  ALLOWED_FILES,
  runDateAudit
} from '../scripts/check-no-literal-dates.mjs';
import fs from 'fs';

describe('Date Audit Checker Tests', () => {
  const sampleViolations = [
    '2026-05',
    'May 2026 (Live)',
    'October 2026 (Active)',
    'new Date(2026, 4, 26)',
    '26/05/2026',
    '26-05-2026',
    'Dec 2025',
    'Q3 FY 2026-27',
    'Date.UTC(2026,4,26)',
    "startsWith('2026')",
    'new Date()',
    'Date.now()',
    'const year = 2026;',
    'const fiscalYear = 2026;'
  ];

  for (const sample of sampleViolations) {
    it(`flags violation for sample: "${sample}"`, () => {
      const violations = checkContentForLiteralDates(sample, 'src/components/Sample.tsx');
      expect(violations.length).toBeGreaterThan(0);
    });
  }

  it('allows allowlisted files and clock.ts to pass while flagging non-allowlisted files', () => {
    expect(ALLOWED_FILES['src/rules/clock.ts']).toBeTypeOf('string');

    for (const filePath of Object.keys(ALLOWED_FILES)) {
      expect(ALLOWED_FILES[filePath].trim().length).toBeGreaterThan(0);
      expect(fs.existsSync(filePath)).toBe(true);
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(checkContentForLiteralDates(content, filePath)).toEqual([]);
    }

    // Even if clock.ts uses new Date() / Date.now() / Date.UTC(), it is allowlisted
    const clockContent = fs.readFileSync('src/rules/clock.ts', 'utf-8');
    expect(checkContentForLiteralDates(clockContent, 'src/rules/clock.ts')).toEqual([]);
    // The same clock.ts content in a non-allowlisted file MUST be flagged
    expect(checkContentForLiteralDates(clockContent, 'src/components/FakeClock.tsx').length).toBeGreaterThan(0);

    // Full repo src/ audit passes with zero violations
    expect(runDateAudit()).toEqual([]);
  });
});
