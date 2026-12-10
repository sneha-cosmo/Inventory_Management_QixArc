import { describe, it, expect } from 'vitest';
import {
  checkContentForAlerts,
  runAlertAudit
} from '../scripts/check-no-alerts.mjs';

describe('No-Alerts Audit Checker Tests', () => {
  const sampleViolations = [
    "alert('x')",
    " alert ('x')",
    "window.alert('x')",
    "window.alert ('x')",
    "globalThis.alert('blocked')",
    "if (!ok) alert('missing')"
  ];

  for (const sample of sampleViolations) {
    it(`flags violation for sample: "${sample}"`, () => {
      const violations = checkContentForAlerts(sample, 'src/components/Sample.tsx');
      expect(violations.length).toBeGreaterThan(0);
    });
  }

  it('ignores non-alert identifiers, property calls on other objects, comments, and test files', () => {
    const safeSamples = [
      "const alertCount = 5;",
      "showAlert('hello');",
      "toast.alert('ok');",
      "// alert('commented out')",
      "const label = 'Reorder Alert';"
    ];
    for (const sample of safeSamples) {
      expect(checkContentForAlerts(sample, 'src/components/Sample.tsx')).toEqual([]);
    }
    expect(checkContentForAlerts("alert('x')", 'src/rules/__tests__/sample.test.ts')).toEqual([]);
  });

  it('passes the full src/ audit with zero alert() calls remaining', () => {
    expect(runAlertAudit()).toEqual([]);
  });
});
