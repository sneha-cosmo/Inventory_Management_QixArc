#!/usr/bin/env node
/**
 * Bundle Secret Hygiene Check
 *
 * Scans built files in dist/ and fails with a non-zero exit code if any file
 * contains secret/key-leakage indicators:
 *   1. "GEMINI" (case-sensitive or GEMINI_API_KEY)
 *   2. "AIza" (Google API key prefix)
 *   3. "api_key" / "apiKey" / "API_KEY" style strings
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECRET_PATTERNS = [
  {
    name: 'GEMINI reference',
    regex: /\bGEMINI(?:_[A-Z0-9_]+)?\b/g
  },
  {
    name: 'Google AIza key prefix',
    regex: /AIza[0-9A-Za-z_-]{0,40}/g
  },
  {
    name: 'api_key style string',
    regex: /["'`]?api[_-]?key["'`]?\s*[:=]?/gi
  }
];

export function scanContentForSecrets(content, filePath = '<input>') {
  const findings = [];
  for (const rule of SECRET_PATTERNS) {
    rule.regex.lastIndex = 0;
    let match;
    while ((match = rule.regex.exec(content)) !== null) {
      const start = Math.max(0, match.index - 24);
      const end = Math.min(content.length, match.index + match[0].length + 24);
      const snippet = content.slice(start, end).replace(/\s+/g, ' ');
      findings.push({
        file: filePath,
        rule: rule.name,
        match: match[0],
        snippet
      });
    }
  }
  return findings;
}

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

export function scanDistDirectory(distDir = path.resolve(process.cwd(), 'dist')) {
  if (!fs.existsSync(distDir)) {
    return {
      ok: false,
      error: `dist directory not found at ${distDir}. Run "npm run build" first.`,
      filesScanned: 0,
      findings: []
    };
  }

  const files = walkFiles(distDir);
  const findings = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    findings.push(...scanContentForSecrets(content, rel));
  }

  return {
    ok: findings.length === 0,
    filesScanned: files.length,
    findings
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = scanDistDirectory();
  if (result.error) {
    console.error(`❌ Bundle secret check failed: ${result.error}`);
    process.exit(1);
  }
  if (!result.ok) {
    console.error(
      `❌ Bundle secret check failed: Found ${result.findings.length} prohibited secret pattern(s) in dist/:\n`
    );
    for (const f of result.findings.slice(0, 30)) {
      console.error(`  - ${f.file} [${f.rule}]: "${f.match}" (...${f.snippet}...)`);
    }
    process.exit(1);
  }
  console.log(
    `✅ Bundle secret check passed: Scanned ${result.filesScanned} file(s) in dist/ (checked patterns: GEMINI, AIza, api_key).`
  );
}
