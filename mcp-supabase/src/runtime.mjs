import { constants, closeSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { errorMessages } from './database.mjs';
import { tools } from './tools.mjs';

export const serverInfo = { name: 'invpredict-supabase', version: '1.0.0' };
export const diagnosticsUri = 'invpredict://mcp/diagnostics';
const toolNames = new Set(tools.map(tool => tool.name));
const MAX_JOURNAL_BYTES = 256 * 1024;
const REVISION_THRESHOLD = MAX_JOURNAL_BYTES / 2;
const noFollow = constants.O_NOFOLLOW ?? 0;

export function runtimeDirectory() {
  const directory = process.env.INVPREDICT_MCP_RUNTIME_DIR || join(homedir(), '.invpredict-mcp');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

function diagnosticEvent({ time, tool, outcome, code }) {
  if (typeof time !== 'string' || !Number.isFinite(Date.parse(time)) || !toolNames.has(tool)) return null;
  if (outcome === 'success') return { time, tool, outcome };
  if (outcome !== 'error' || !Object.hasOwn(errorMessages, code)) return null;
  return { time, tool, outcome, code };
}

export function recordTool(tool, code) {
  const event = diagnosticEvent({ time: new Date().toISOString(), tool, outcome: code ? 'error' : 'success', code });
  if (!event) return;
  try {
    const file = openSync(join(runtimeDirectory(), 'activity.ndjson'),
      constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | noFollow, 0o600);
    try {
      const status = fstatSync(file);
      if (status.isFile() && status.size < MAX_JOURNAL_BYTES) writeSync(file, JSON.stringify(event) + '\n');
    } finally {
      closeSync(file);
    }
  } catch {
    // Diagnostic storage failure must not change a read operation's outcome.
  }
}

function readEvents(path) {
  const file = openSync(path, constants.O_RDONLY | noFollow);
  try {
    const status = fstatSync(file);
    if (!status.isFile() || status.size > MAX_JOURNAL_BYTES + 32_768) return null;
    return {
      size: status.size,
      events: readFileSync(file, 'utf8').split('\n').flatMap(line => {
        try {
          const event = diagnosticEvent(JSON.parse(line));
          return event ? [event] : [];
        } catch {
          return [];
        }
      }),
    };
  } finally {
    closeSync(file);
  }
}

export function recentTools(directory) {
  const active = join(directory, 'activity.ndjson');
  const previous = join(directory, 'activity.previous.ndjson');
  try {
    const journal = readEvents(active);
    if (!journal) return { journal: 'unavailable', activity: [] };
    let earlier = [];
    if (journal.events.length < 40) {
      try { earlier = readEvents(previous)?.events ?? []; } catch { /* No previous journal. */ }
    }
    if (journal.size >= REVISION_THRESHOLD) {
      try { renameSync(active, previous); } catch { /* A writer may still have the file open. */ }
    }
    const since = Date.now() - 24 * 60 * 60 * 1_000;
    const activity = [...earlier, ...journal.events].filter(event => Date.parse(event.time) >= since)
      .sort((a, b) => b.time.localeCompare(a.time)).slice(0, 40);
    return { journal: 'available', activity };
  } catch (error) {
    if (error.code === 'ENOENT') {
      try {
        const activity = (readEvents(previous)?.events ?? []).filter(event => Date.now() - Date.parse(event.time) <= 86_400_000)
          .reverse().slice(0, 40);
        return { journal: 'available', activity };
      } catch (previousError) {
        if (previousError.code === 'ENOENT') return { journal: 'empty', activity: [] };
      }
    }
    return { journal: 'unavailable', activity: [] };
  }
}
