#!/usr/bin/env node

/**
 * Audit script to prevent hardcoded literal dates in application code.
 * All temporal logic must rely on central injectable Clock (src/rules/clock.ts).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');

export const ALLOWED_FILES = {
  'src/rules/clock.ts': 'Defines the central injectable clock and date formatting functions.',
  'src/rules/gstRates.ts': 'Statutory effective date for GST slab schedule (22 Sep 2025).'
};

const PATTERNS = [
  { name: 'YYYY-MM or YYYY-MM-DD', regex: /20\d{2}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?/ },
  { name: 'DD/MM/YYYY or DD-MM-YYYY', regex: /(?:0[1-9]|[12]\d|3[01])[\/\-](?:0[1-9]|1[0-2])[\/\-]20\d{2}/ },
  { name: 'Month Name followed by Year', regex: /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}/i },
  { name: 'Quarter/FY label with Year', regex: /(?:Q[1-4]\s*(?:FY)?\s*20\d{2}|FY\s*20\d{2}|20\d{2}\s*-\s*20\d{2})/i },
  { name: 'Bare year in string methods/comparisons', regex: /(?:startsWith|includes|===|==|!==|!=)\s*\(?\s*['"]20\d{2}['"]|['"]20\d{2}['"]\s*(?:===|==|!==|!=)/ },
  {
    name: 'Numeric year (2000-2099) in date logic',
    regex: /(?:(?:new\s+Date|Date\.(?:UTC|parse)|Clock\.\w+|get(?:UTC)?FullYear|set(?:UTC)?FullYear|getDaysInMonth|[a-z_$]*year\b|\bfy\b|\bquarter\b|\bmonth\b|\bdate\b)[^;\n]*\b20\d{2}\b|\b20\d{2}\b[^;\n]*(?:get(?:UTC)?FullYear|set(?:UTC)?FullYear|getDaysInMonth|[a-z_$]*year\b|\bfy\b|\bquarter\b|\bmonth\b|\bdate\b))/i
  },
  { name: 'new Date() / Date.now() / new Date(...) / Date.UTC()', regex: /(?:new\s+Date\s*\(|Date\.(?:now|UTC)\s*\()/ }
];

export function isAllowlistedPath(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  if (ALLOWED_FILES[normalized]) return true;
  if (normalized.endsWith('.test.ts') || normalized.endsWith('.test.tsx')) {
    return true;
  }
  return false;
}

export function checkContentForLiteralDates(content, filePath = '') {
  if (filePath && isAllowlistedPath(filePath)) {
    return [];
  }
  const violations = [];
  const lines = content.split('\n');
  lines.forEach((line, index) => {
    for (const pattern of PATTERNS) {
      if (pattern.regex.test(line)) {
        violations.push({
          line: index + 1,
          code: line.trim(),
          pattern: pattern.name
        });
        break;
      }
    }
  });
  return violations;
}

function scanDir(dir, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== '.git') {
        scanDir(fullPath, fileList);
      }
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') || entry.name.endsWith('.js'))) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

export function runDateAudit(targetDir = srcDir) {
  const files = scanDir(targetDir);
  const violations = [];

  for (const file of files) {
    const relativePath = path.relative(rootDir, file).replace(/\\/g, '/');
    if (isAllowlistedPath(relativePath)) continue;

    const content = fs.readFileSync(file, 'utf-8');
    const fileViolations = checkContentForLiteralDates(content, relativePath);
    for (const v of fileViolations) {
      violations.push({
        file: relativePath,
        line: v.line,
        code: v.code,
        pattern: v.pattern
      });
    }
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const violations = runDateAudit(srcDir);

  if (violations.length > 0) {
    console.error('\n❌ LITERAL DATES FOUND IN APPLICATION CODE:');
    console.error('All temporal operations must use central Clock (src/rules/clock.ts).\n');
    violations.forEach(v => {
      console.error(`  ${v.file}:${v.line} [${v.pattern}] -> ${v.code}`);
    });
    console.error(`\nTotal violations: ${violations.length}\n`);
    process.exit(1);
  } else {
    const patternNames = PATTERNS.map(p => p.name).join(', ');
    console.log(`✅ Date audit passed: Zero literal dates found in src/ outside allowlisted files (Checked patterns: ${patternNames}).`);
    process.exit(0);
  }
}
