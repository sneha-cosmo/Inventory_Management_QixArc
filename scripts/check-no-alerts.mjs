#!/usr/bin/env node

/**
 * Audit script to prevent browser alert() calls in application code.
 * All user feedback must go through the shared toast bus (src/utils/toastBus.ts).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');

const ALERT_CALL_REGEX = /(?:^|[^\w$.])(?:(?:window|globalThis|self)\s*\.\s*)?alert\s*\(/;

export function isIgnoredPath(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.endsWith('.test.ts') || normalized.endsWith('.test.tsx')) {
    return true;
  }
  return false;
}

export function checkContentForAlerts(content, filePath = '') {
  if (filePath && isIgnoredPath(filePath)) {
    return [];
  }
  const violations = [];
  const lines = content.split('\n');
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      return;
    }
    if (ALERT_CALL_REGEX.test(line)) {
      violations.push({
        line: index + 1,
        code: trimmed
      });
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

export function runAlertAudit(targetDir = srcDir) {
  const files = scanDir(targetDir);
  const violations = [];

  for (const file of files) {
    const relativePath = path.relative(rootDir, file).replace(/\\/g, '/');
    if (isIgnoredPath(relativePath)) continue;

    const content = fs.readFileSync(file, 'utf-8');
    const fileViolations = checkContentForAlerts(content, relativePath);
    for (const v of fileViolations) {
      violations.push({
        file: relativePath,
        line: v.line,
        code: v.code
      });
    }
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const violations = runAlertAudit(srcDir);

  if (violations.length > 0) {
    console.error('\n❌ BROWSER alert() CALLS FOUND IN APPLICATION CODE:');
    console.error('Use the shared toast system (notify from src/utils/toastBus.ts) instead.\n');
    violations.forEach(v => {
      console.error(`  ${v.file}:${v.line} -> ${v.code}`);
    });
    console.error(`\nTotal violations: ${violations.length}\n`);
    process.exit(1);
  } else {
    console.log('✅ Alert audit passed: Zero alert() calls found in src/.');
    process.exit(0);
  }
}
