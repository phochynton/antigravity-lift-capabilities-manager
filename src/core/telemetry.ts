import { existsSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { parseConversationIdInfo, validateConversationId } from './environment.js';
import { estimateTokens } from './budget.js';

export interface ConversationTelemetry {
  conversationId: string;
  source: 'sqlite' | 'transcript' | 'unavailable';
  estimated: boolean;
  currentContextTokens: number | null;
  cumulativeTokens: number | null;
  cacheHitRate: number | null;
  turnCount: number;
}

export interface ReadConversationTelemetryOptions {
  conversationId: string;
  geminiHome: string;
  appDataDir?: string;
  maxTranscriptBytes?: number;
  disableSqlite?: boolean;
}

const DEFAULT_MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;
const RC_HEAD_PROBE_BYTES = 16 * 1024;

const METADATA_ID_KEYS = [
  'conversationId',
  'rootConversationId',
  'remoteControlId',
  'conversation_id',
  'remote_control_id',
] as const;

const METADATA_ID_KEYS_LOWER = new Set(METADATA_ID_KEYS.map((k) => k.toLowerCase()));

interface TurnUsage {
  totalInput: number;
  cached: number | null;
  output: number;
}

interface SqliteStatement {
  all: (...params: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
}

interface SqliteModule {
  DatabaseSync?: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase;
}

function asNonNegativeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordMatchesExactRcId(obj: unknown, expectedRawId: string): boolean {
  if (!isRecord(obj)) return false;

  for (const key of METADATA_ID_KEYS) {
    if (obj[key] === expectedRawId) {
      return true;
    }
  }

  for (const nestedKey of ['metadata', 'meta']) {
    const nested = obj[nestedKey];
    if (isRecord(nested)) {
      for (const key of METADATA_ID_KEYS) {
        if (nested[key] === expectedRawId) {
          return true;
        }
      }
    }
  }

  return false;
}

function extractTurnKey(record: Record<string, unknown>, fallbackIndex: number): string {
  for (const key of ['stepId', 'step_id', 'turnId', 'turn_id']) {
    const val = record[key];
    if (typeof val === 'string' && val.length > 0) return `${key}:${val}`;
    if (typeof val === 'number' && Number.isFinite(val)) return `${key}:${val}`;
  }
  return `line:${fallbackIndex}`;
}

function extractUsageFromObject(raw: Record<string, unknown>): TurnUsage | null {
  const candidates: Array<Record<string, unknown>> = [];
  for (const nestedKey of ['usage', 'usageMetadata', 'tokenUsage', 'usage_json', 'token_usage']) {
    const nested = raw[nestedKey];
    if (isRecord(nested)) {
      candidates.push(nested);
    } else if (typeof nested === 'string' && nested.trim().startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(nested);
        if (isRecord(parsed)) {
          candidates.push(parsed);
        }
      } catch {
        // Ignore malformed JSON string
      }
    }
  }
  candidates.push(raw);

  for (const u of candidates) {
    const cached =
      asNonNegativeNumber(u.cachedInputTokens) ??
      asNonNegativeNumber(u.cached_input_tokens) ??
      asNonNegativeNumber(u.cacheReadInputTokens) ??
      asNonNegativeNumber(u.cache_read_input_tokens) ??
      asNonNegativeNumber(u.cachedTokens) ??
      asNonNegativeNumber(u.cached_tokens);

    const inclusiveInput =
      asNonNegativeNumber(u.inputTokens) ??
      asNonNegativeNumber(u.input_tokens) ??
      asNonNegativeNumber(u.promptTokens) ??
      asNonNegativeNumber(u.prompt_tokens);

    const uncached =
      asNonNegativeNumber(u.uncachedInputTokens) ??
      asNonNegativeNumber(u.uncached_input_tokens);

    const output =
      asNonNegativeNumber(u.outputTokens) ??
      asNonNegativeNumber(u.output_tokens) ??
      asNonNegativeNumber(u.completionTokens) ??
      asNonNegativeNumber(u.completion_tokens) ??
      0;

    let totalInput: number | null = null;
    if (inclusiveInput !== null) {
      totalInput = inclusiveInput;
    } else if (uncached !== null) {
      totalInput = uncached + (cached ?? 0);
    } else if (cached !== null) {
      totalInput = cached;
    }

    if (totalInput !== null) {
      return {
        totalInput,
        cached,
        output,
      };
    }
  }

  return null;
}

function computeTelemetryFromUsageMap(
  conversationId: string,
  source: 'sqlite' | 'transcript',
  turns: Map<string, TurnUsage>,
): ConversationTelemetry | null {
  if (turns.size === 0) return null;

  let currentContextTokens = 0;
  let cumulativeTokens = 0;
  let cachedSum = 0;
  let cachedInputDenominator = 0;
  let hasCacheInfo = false;

  for (const turn of turns.values()) {
    currentContextTokens = turn.totalInput;
    cumulativeTokens += turn.totalInput + turn.output;
    if (turn.cached !== null) {
      hasCacheInfo = true;
      cachedSum += turn.cached;
      cachedInputDenominator += turn.totalInput;
    }
  }

  const cacheHitRate =
    hasCacheInfo &&
    cachedInputDenominator > 0 &&
    cachedSum >= 0 &&
    cachedSum <= cachedInputDenominator
      ? cachedSum / cachedInputDenominator
      : null;

  return {
    conversationId,
    source,
    estimated: false,
    currentContextTokens,
    cumulativeTokens,
    cacheHitRate,
    turnCount: turns.size,
  };
}

function extractTextForEstimation(record: Record<string, unknown>): string {
  const parts: string[] = [];

  const collect = (val: unknown): void => {
    if (typeof val === 'string') {
      if (val.trim().length > 0) parts.push(val);
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        collect(item);
      }
      return;
    }
    if (isRecord(val)) {
      for (const key of ['content', 'text', 'message', 'prompt', 'response', 'parts']) {
        if (key in val) {
          collect(val[key]);
        }
      }
    }
  };

  for (const key of ['content', 'text', 'message', 'prompt', 'response', 'parts']) {
    if (key in record) {
      collect(record[key]);
    }
  }

  return parts.join('\n');
}

async function readExactSlice(
  fh: FileHandle,
  offset: number,
  length: number,
): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  let totalRead = 0;
  while (totalRead < length) {
    const { bytesRead } = await fh.read(buf, totalRead, length - totalRead, offset + totalRead);
    if (bytesRead === 0) break;
    totalRead += bytesRead;
  }
  return totalRead === length ? buf : buf.subarray(0, totalRead);
}

async function readTranscriptCandidate(
  conversationId: string,
  filePath: string,
  maxBytes: number,
  requireRcMatch: boolean,
): Promise<ConversationTelemetry | null> {
  if (!existsSync(filePath)) return null;

  let fh: FileHandle | undefined;
  try {
    fh = await open(filePath, 'r');
    const st = await fh.stat();
    if (st.size === 0) return null;

    const limit = Math.max(1, maxBytes);
    const startOffset = st.size > limit ? st.size - limit : 0;
    const bytesToRead = st.size - startOffset;

    const tailBuf = await readExactSlice(fh, startOffset, bytesToRead);
    const tailText = tailBuf.toString('utf8');
    const lines = tailText.split(/\r?\n/);

    // Drop potentially truncated first line when reading from a non-zero offset
    if (startOffset > 0 && lines.length > 0) {
      lines.shift();
    }

    const parsedRecords: Array<Record<string, unknown>> = [];
    let rcMatched = !requireRcMatch;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) {
          parsedRecords.push(parsed);
          if (!rcMatched && recordMatchesExactRcId(parsed, conversationId)) {
            rcMatched = true;
          }
        }
      } catch {
        // Skip malformed lines cleanly
      }
    }

    // If tail read skipped the head of a large file, probe the head for rc~ ownership metadata
    if (!rcMatched && startOffset > 0) {
      const headLen = Math.min(RC_HEAD_PROBE_BYTES, st.size);
      const headBuf = await readExactSlice(fh, 0, headLen);
      const headLines = headBuf.toString('utf8').split(/\r?\n/);
      if (headLen < st.size && headLines.length > 0) {
        headLines.pop();
      }
      for (const line of headLines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (recordMatchesExactRcId(parsed, conversationId)) {
            rcMatched = true;
            break;
          }
        } catch {
          // Ignore malformed line
        }
      }
    }

    if (!rcMatched) {
      return null;
    }

    const usageByTurn = new Map<string, TurnUsage>();
    const textByTurn = new Map<string, string>();

    for (let i = 0; i < parsedRecords.length; i++) {
      const rec = parsedRecords[i]!;
      const key = extractTurnKey(rec, i);
      const usage = extractUsageFromObject(rec);
      if (usage) {
        usageByTurn.delete(key);
        usageByTurn.set(key, usage);
      } else {
        const text = extractTextForEstimation(rec);
        if (text.length > 0) {
          textByTurn.delete(key);
          textByTurn.set(key, text);
        }
      }
    }

    if (usageByTurn.size > 0) {
      return computeTelemetryFromUsageMap(conversationId, 'transcript', usageByTurn);
    }

    if (textByTurn.size > 0) {
      let totalEstimated = 0;
      for (const text of textByTurn.values()) {
        totalEstimated += estimateTokens(text);
      }
      if (totalEstimated > 0) {
        return {
          conversationId,
          source: 'transcript',
          estimated: true,
          currentContextTokens: totalEstimated,
          cumulativeTokens: totalEstimated,
          cacheHitRate: null,
          turnCount: textByTurn.size,
        };
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    if (fh) {
      try {
        await fh.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

function escapeSqlIdent(ident: string): string {
  return ident.replace(/"/g, '""');
}

async function readSqliteCandidate(
  conversationId: string,
  dbPath: string,
  requireRcMatch: boolean,
): Promise<ConversationTelemetry | null> {
  if (!existsSync(dbPath)) return null;

  let sqliteMod: SqliteModule;
  try {
    sqliteMod = (await import('node:sqlite')) as unknown as SqliteModule;
  } catch {
    return null;
  }

  if (typeof sqliteMod.DatabaseSync !== 'function') {
    return null;
  }

  let db: SqliteDatabase | undefined;
  try {
    // Strictly read-only: NEVER open Antigravity conversation DBs in read-write mode
    db = new sqliteMod.DatabaseSync(dbPath, { readOnly: true });

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name)
      .filter((name): name is string => typeof name === 'string' && name.length > 0);

    if (tables.length === 0) return null;

    if (requireRcMatch) {
      let rcMatched = false;
      for (const table of tables) {
        const safeTable = escapeSqlIdent(table);
        const cols = db
          .prepare(`PRAGMA table_info("${safeTable}")`)
          .all()
          .map((c) => c.name)
          .filter((name): name is string => typeof name === 'string');

        const idCols = cols.filter((c) => METADATA_ID_KEYS_LOWER.has(c.toLowerCase()));
        for (const col of idCols) {
          const safeCol = escapeSqlIdent(col);
          const rows = db
            .prepare(`SELECT 1 AS hit FROM "${safeTable}" WHERE "${safeCol}" = ? LIMIT 1`)
            .all(conversationId);
          if (rows.length > 0) {
            rcMatched = true;
            break;
          }
        }
        if (rcMatched) break;

        const jsonCols = cols.filter((c) =>
          ['metadata', 'meta', 'data', 'payload'].includes(c.toLowerCase()),
        );
        for (const col of jsonCols) {
          const safeCol = escapeSqlIdent(col);
          const rows = db
            .prepare(`SELECT "${safeCol}" AS val FROM "${safeTable}" LIMIT 500`)
            .all();
          for (const row of rows) {
            if (typeof row.val === 'string' && row.val.includes(conversationId)) {
              try {
                const parsed: unknown = JSON.parse(row.val);
                if (recordMatchesExactRcId(parsed, conversationId)) {
                  rcMatched = true;
                  break;
                }
              } catch {
                // Ignore non-JSON
              }
            }
          }
          if (rcMatched) break;
        }
        if (rcMatched) break;
      }

      if (!rcMatched) {
        return null;
      }
    }

    const usageColHint = new Set([
      'input_tokens',
      'inputtokens',
      'prompt_tokens',
      'prompttokens',
      'uncached_input_tokens',
      'uncachedinputtokens',
      'cached_input_tokens',
      'cachedinputtokens',
      'cache_read_input_tokens',
      'cachereadinputtokens',
      'cached_tokens',
      'cachedtokens',
      'output_tokens',
      'outputtokens',
      'completion_tokens',
      'completiontokens',
      'usage',
      'usage_json',
      'usagemetadata',
      'token_usage',
      'tokenusage',
    ]);

    for (const table of tables) {
      const safeTable = escapeSqlIdent(table);
      const cols = db
        .prepare(`PRAGMA table_info("${safeTable}")`)
        .all()
        .map((c) => c.name)
        .filter((name): name is string => typeof name === 'string');

      const hasUsageCol = cols.some((c) => usageColHint.has(c.toLowerCase()));
      if (!hasUsageCol) continue;

      const rows = db.prepare(`SELECT * FROM "${safeTable}"`).all();
      const usageByTurn = new Map<string, TurnUsage>();

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const usage = extractUsageFromObject(row);
        if (!usage) continue;
        const key = extractTurnKey(row, i);
        usageByTurn.delete(key);
        usageByTurn.set(key, usage);
      }

      if (usageByTurn.size > 0) {
        return computeTelemetryFromUsageMap(conversationId, 'sqlite', usageByTurn);
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

export async function readConversationTelemetry(
  opts: ReadConversationTelemetryOptions,
): Promise<ConversationTelemetry> {
  const validId = validateConversationId(opts.conversationId);
  const info = parseConversationIdInfo(validId);
  if (!info) {
    throw new Error(`Invalid conversationId: ${String(opts.conversationId)}`);
  }

  const maxTranscriptBytes = opts.maxTranscriptBytes ?? DEFAULT_MAX_TRANSCRIPT_BYTES;

  // 1. Try SQLite (strictly read-only) when appDataDir is provided and not disabled
  if (!opts.disableSqlite && opts.appDataDir) {
    const exactDbPath = join(opts.appDataDir, 'conversations', `${info.raw}.db`);
    const exactSqlite = await readSqliteCandidate(info.raw, exactDbPath, false);
    if (exactSqlite) return exactSqlite;

    if (info.isRemoteControl && info.sessionId) {
      const fallbackDbPath = join(opts.appDataDir, 'conversations', `${info.sessionId}.db`);
      const fallbackSqlite = await readSqliteCandidate(info.raw, fallbackDbPath, true);
      if (fallbackSqlite) return fallbackSqlite;
    }
  }

  // 2. Fallback to bounded tail-read of transcript.jsonl
  const exactTranscriptPath = join(
    opts.geminiHome,
    'antigravity',
    'brain',
    info.raw,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const exactTranscript = await readTranscriptCandidate(
    info.raw,
    exactTranscriptPath,
    maxTranscriptBytes,
    false,
  );
  if (exactTranscript) return exactTranscript;

  if (info.isRemoteControl && info.sessionId) {
    const fallbackTranscriptPath = join(
      opts.geminiHome,
      'antigravity',
      'brain',
      info.sessionId,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    const fallbackTranscript = await readTranscriptCandidate(
      info.raw,
      fallbackTranscriptPath,
      maxTranscriptBytes,
      true,
    );
    if (fallbackTranscript) return fallbackTranscript;
  }

  return {
    conversationId: info.raw,
    source: 'unavailable',
    estimated: false,
    currentContextTokens: null,
    cumulativeTokens: null,
    cacheHitRate: null,
    turnCount: 0,
  };
}
