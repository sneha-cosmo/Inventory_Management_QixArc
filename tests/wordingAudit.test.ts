import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { LOCALES } from '../src/locales';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('GST, E-Invoice & Accounting Wording Honesty Audit', () => {
  it('defines honest GST, Tally, and E-Invoice simulation disclaimers in both English and Tamil', () => {
    expect(LOCALES.en.gstr1Structure).toBe('GSTR-1 STRUCTURE');
    expect(LOCALES.ta.gstr1Structure).toBeTruthy();
    expect(LOCALES.ta.gstr1Structure).not.toBe(LOCALES.en.gstr1Structure);

    expect(LOCALES.en.notCertifiedNotice).toBe(
      'Self-calculation tool - not certified for official filing'
    );
    expect(LOCALES.ta.notCertifiedNotice).toBeTruthy();
    expect(LOCALES.ta.notCertifiedNotice).not.toBe(LOCALES.en.notCertifiedNotice);

    expect(LOCALES.en.tallyXmlExportSimulated).toBe('TALLY XML EXPORT (SIMULATED)');
    expect(LOCALES.ta.tallyXmlExportSimulated).toBeTruthy();

    expect(LOCALES.en.einvoiceSimulatedBadge).toBe('SIMULATED IRN (LOCAL SHA-256)');
    expect(LOCALES.ta.einvoiceSimulatedBadge).toBeTruthy();
    expect(LOCALES.ta.einvoiceSimulatedBadge).not.toBe(LOCALES.en.einvoiceSimulatedBadge);

    expect(LOCALES.en.einvoiceNotSignedLabel).toBe('SIMULATED — NOT NIC SIGNED');
    expect(LOCALES.ta.einvoiceNotSignedLabel).toBeTruthy();
    expect(LOCALES.ta.einvoiceNotSignedLabel).not.toBe(LOCALES.en.einvoiceNotSignedLabel);
  });

  it('contains no compliance, IRP signature, or live-gateway overclaim phrases in src/', () => {
    const srcFiles = collectSourceFiles(path.resolve(process.cwd(), 'src'));
    const bannedPhrases = [
      'GSTR-1 COMPLIANT',
      'ODBC GATEWAY ACTIVE',
      'Download Official GSTN JSON',
      'Validated for GSTN portal',
      'Tax & Audit Compliant',
      'GAAP & Ind AS 2 Compliant',
      'IRP and GST-compliant computer generated invoice',
      'cryptographically signed at the NIC portal',
      'IRP SIGNED',
      'E-Invoice / IRN Active',
      'GSTR portal block',
      'TallyPrime gateway',
      'Tally Gateway live log-trace',
      'pushed to regional API',
      'SHA256_VERIFIED',
      'GOVERNMENT OF INDIA / STATE TAX DEPARTMENT'
    ];

    const violations: string[] = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      for (const phrase of bannedPhrases) {
        if (content.includes(phrase)) {
          violations.push(`${path.relative(process.cwd(), file)}: contains "${phrase}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
