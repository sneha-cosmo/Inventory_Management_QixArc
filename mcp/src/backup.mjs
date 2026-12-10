import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import * as z from 'zod/v4';
import { MAX_SNAPSHOT_BYTES, parseSnapshot } from '../../src/persistence/snapshot.ts';
import { DEFAULT_BUSINESS_TIMEZONE } from '../../src/rules/clock.ts';

const messages = {
  invalidPath: 'Configure an absolute path to one regular InvPredict backup file.',
  unreadable: 'The configured backup file could not be read.',
  tooLarge: 'The backup exceeds the 25 MiB size limit.',
  changed: 'The backup changed while being read. Restart with a completed export.',
  malformed: 'Invalid or malformed InvPredict backup. Select a complete JSON export.',
  unsupported: 'This backup uses an unsupported schema version.',
};

export class BackupError extends Error {
  /** @param {keyof typeof messages} code */
  constructor(code) {
    super(messages[code]);
    this.code = code;
  }
}

/** @param {string} text */
function checkNesting(text) {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const character of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{' || character === '[') {
      if (++depth > 64) throw new BackupError('malformed');
    } else if (character === '}' || character === ']') {
      depth--;
    }
  }
}

/** @param {string} path */
async function readBackup(path) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) ||
      (process.platform === 'win32' && !/^[A-Za-z]:[\\/][^:]*$/.test(path))) {
    throw new BackupError('invalidPath');
  }
  let file;
  try {
    const entry = await lstat(path);
    if (!entry.isFile()) throw new BackupError('invalidPath');
    if (entry.size > MAX_SNAPSHOT_BYTES) throw new BackupError('tooLarge');

    const extraFlags = process.platform === 'win32'
      ? 0
      : (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    file = await open(path, constants.O_RDONLY | extraFlags);
    const before = await file.stat();
    if (!before.isFile()) throw new BackupError('invalidPath');
    if (before.dev !== entry.dev || before.ino !== entry.ino) throw new BackupError('changed');
    if (before.size > MAX_SNAPSHOT_BYTES) throw new BackupError('tooLarge');

    const chunks = [];
    let total = 0;
    while (true) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_SNAPSHOT_BYTES - total + 1));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > MAX_SNAPSHOT_BYTES) throw new BackupError('tooLarge');
      chunks.push(buffer.subarray(0, bytesRead));
    }
    const after = await file.stat();
    if (total !== before.size || after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      throw new BackupError('changed');
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total));
    } catch {
      throw new BackupError('malformed');
    }
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('unreadable');
  } finally {
    if (file) await file.close();
  }
}

const instant = z.iso.datetime({ offset: true });

/** @param {unknown} setting */
function businessTimezone(setting) {
  if (typeof setting !== 'string' || setting.length > 120) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: setting }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** @param {string} path */
export async function loadBackup(path) {
  const text = await readBackup(path);
  checkNesting(text);
  const result = parseSnapshot(text);
  if (result.valid === false) {
    const unsupported = result.errors.some(message => message.startsWith('Backup uses newer schemaVersion '));
    throw new BackupError(unsupported ? 'unsupported' : 'malformed');
  }

  const { createdAt, revision, schemaVersion, data } = result.snapshot;
  if (!Number.isSafeInteger(revision)) throw new BackupError('malformed');
  const timestamp = instant.safeParse(createdAt);
  const timezone = businessTimezone(data.notificationSettings.businessTimezone);
  return {
    data,
    source: {
      createdAt: timestamp.success && Number.isFinite(Date.parse(timestamp.data)) ? timestamp.data : null,
      revision,
      schemaVersion,
      timezone: timezone ?? DEFAULT_BUSINESS_TIMEZONE,
      timezoneFallback: timezone === null,
    },
  };
}

export const sourceSchema = z.object({
  createdAt: z.string().nullable(),
  revision: z.number().int(),
  schemaVersion: z.number().int(),
  timezone: z.string(),
  evaluatedAt: z.string(),
  ageHours: z.number().nullable(),
  staleAfterHours: z.number(),
  freshness: z.enum(['fresh', 'stale', 'unknown']),
  warnings: z.array(z.string()),
});

/**
 * @param {Awaited<ReturnType<typeof loadBackup>>['source']} source
 * @param {Date} now
 * @param {number} staleAfterHours
 */
export function describeSource(source, now, staleAfterHours) {
  const age = source.createdAt === null ? null : (now.getTime() - Date.parse(source.createdAt)) / 3_600_000;
  const reliableAge = age !== null && age >= 0 ? age : null;
  const freshness = reliableAge === null ? 'unknown' : reliableAge >= staleAfterHours ? 'stale' : 'fresh';
  const warnings = [];
  if (source.timezoneFallback) warnings.push('Backup timezone is missing or invalid. Using Asia/Kolkata.');
  if (freshness === 'stale') warnings.push('Backup is outdated. Export a newer backup before making time-sensitive decisions.');
  if (source.createdAt === null) warnings.push('Backup creation timestamp is invalid. Freshness is unknown.');
  if (age !== null && age < 0) warnings.push('Backup creation timestamp is in the future. Freshness is unknown.');
  return {
    createdAt: source.createdAt,
    revision: source.revision,
    schemaVersion: source.schemaVersion,
    timezone: source.timezone,
    ageHours: reliableAge,
    freshness,
    staleAfterHours,
    evaluatedAt: now.toISOString(),
    warnings,
  };
}
