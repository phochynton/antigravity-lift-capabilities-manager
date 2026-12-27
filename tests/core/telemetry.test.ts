import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConversationTelemetry } from '../../src/core/telemetry.js';

function writeTranscript(geminiHome: string, id: string, lines: string[]): string {
  const dir = join(geminiHome, 'antigravity', 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, 'transcript.jsonl');
  writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
  return filePath;
}

describe('readConversationTelemetry', () => {
  let rootDir: string;
  let geminiHome: string;
  let appDataDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'lift-telemetry-'));
    geminiHome = join(rootDir, 'gemini');
    appDataDir = join(rootDir, 'appdata');
    mkdirSync(geminiHome, { recursive: true });
    mkdirSync(appDataDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('1. throws Invalid conversationId for invalid or traversal IDs', async () => {
    for (const badId of ['../evil', 'a/b', 'a\\b', '', '   ', 'rc~bad/dev~sess1']) {
      await expect(
        readConversationTelemetry({
          conversationId: badId,
          geminiHome,
          appDataDir,
        }),
      ).rejects.toThrow(/Invalid conversationId/);
    }
  });

  it('2. parses inclusive cache usage fixture from transcript.jsonl', async () => {
    writeTranscript(geminiHome, 'conv-inclusive', [
      JSON.stringify({
        stepId: '1',
        usage: {
          inputTokens: 1000,
          cachedInputTokens: 600,
          outputTokens: 200,
        },
      }),
    ]);

    const res = await readConversationTelemetry({
      conversationId: 'conv-inclusive',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(res).toEqual({
      conversationId: 'conv-inclusive',
      source: 'transcript',
      estimated: false,
      currentContextTokens: 1000,
      cumulativeTokens: 1200,
      cacheHitRate: 0.6,
      turnCount: 1,
    });
  });

  it('3. parses separate uncached + cached usage fixture from transcript.jsonl', async () => {
    writeTranscript(geminiHome, 'conv-separate', [
      JSON.stringify({
        stepId: '1',
        usage: {
          uncachedInputTokens: 400,
          cachedInputTokens: 600,
          outputTokens: 100,
        },
      }),
    ]);

    const res = await readConversationTelemetry({
      conversationId: 'conv-separate',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(res).toEqual({
      conversationId: 'conv-separate',
      source: 'transcript',
      estimated: false,
      currentContextTokens: 1000,
      cumulativeTokens: 1100,
      cacheHitRate: 0.6,
      turnCount: 1,
    });
  });

  it('4. deduplicates repeated stepId and turnId entries keeping latest values', async () => {
    writeTranscript(geminiHome, 'conv-dedup', [
      JSON.stringify({
        stepId: 'step-1',
        usage: { inputTokens: 500, cachedInputTokens: 100, outputTokens: 50 },
      }),
      JSON.stringify({
        stepId: 'step-1',
        usage: { inputTokens: 1000, cachedInputTokens: 600, outputTokens: 200 },
      }),
      JSON.stringify({
        turnId: 'turn-2',
        usage: { inputTokens: 1400, cachedInputTokens: 700, outputTokens: 100 },
      }),
      JSON.stringify({
        turnId: 'turn-2',
        usage: { inputTokens: 1500, cachedInputTokens: 900, outputTokens: 300 },
      }),
    ]);

    const res = await readConversationTelemetry({
      conversationId: 'conv-dedup',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(res.source).toBe('transcript');
    expect(res.estimated).toBe(false);
    expect(res.turnCount).toBe(2);
    expect(res.currentContextTokens).toBe(1500);
    // (1000 + 200) + (1500 + 300) = 3000
    expect(res.cumulativeTokens).toBe(3000);
    // (600 + 900) / (1000 + 1500) = 0.6
    expect(res.cacheHitRate).toBeCloseTo(0.6, 5);
  });

  it('5. estimates tokens for text-only transcript without usage fields', async () => {
    writeTranscript(geminiHome, 'conv-text-only', [
      JSON.stringify({
        stepId: '1',
        role: 'user',
        content: 'Please explain how Antigravity capability routing works in detail.',
      }),
      JSON.stringify({
        stepId: '2',
        role: 'assistant',
        content: 'Antigravity routes capabilities dynamically based on scoped configuration.',
      }),
    ]);

    const res = await readConversationTelemetry({
      conversationId: 'conv-text-only',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(res.conversationId).toBe('conv-text-only');
    expect(res.source).toBe('transcript');
    expect(res.estimated).toBe(true);
    expect(res.currentContextTokens).toBeGreaterThan(0);
    expect(res.cumulativeTokens).toBeGreaterThan(0);
    expect(res.cacheHitRate).toBeNull();
    expect(res.turnCount).toBe(2);
  });

  it('6. uses bounded tail-read for large (>2 MB) transcripts and drops partial first line', async () => {
    const padding = 'x'.repeat(2000);
    const lines: string[] = [];
    // Create > 2.2 MB of earlier turns that should be skipped by bounded tail read
    for (let i = 0; i < 1150; i++) {
      lines.push(
        JSON.stringify({
          stepId: `old-${i}`,
          text: padding,
          usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 },
        }),
      );
    }
    // Add final turn at the end
    lines.push(
      JSON.stringify({
        stepId: 'final-turn',
        usage: { inputTokens: 4000, cachedInputTokens: 2000, outputTokens: 500 },
      }),
    );

    writeTranscript(geminiHome, 'conv-large', lines);

    // Default maxTranscriptBytes is 2 MB; also test with a smaller explicit cap to force mid-line cut
    const resDefault = await readConversationTelemetry({
      conversationId: 'conv-large',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(resDefault.source).toBe('transcript');
    expect(resDefault.estimated).toBe(false);
    expect(resDefault.currentContextTokens).toBe(4000);
    expect(resDefault.turnCount).toBeLessThan(1151);

    const resSmallWindow = await readConversationTelemetry({
      conversationId: 'conv-large',
      geminiHome,
      appDataDir,
      maxTranscriptBytes: 4096,
      disableSqlite: true,
    });

    expect(resSmallWindow.source).toBe('transcript');
    expect(resSmallWindow.estimated).toBe(false);
    expect(resSmallWindow.currentContextTokens).toBe(4000);
    expect(resSmallWindow.turnCount).toBeLessThan(5);
  });

  it('7. enforces cross-device rc~ collision guard on sessionId fallback', async () => {
    writeTranscript(geminiHome, 'sess1', [
      JSON.stringify({
        remoteControlId: 'rc~phoneA~sess1',
        stepId: '1',
        usage: { inputTokens: 800, cachedInputTokens: 400, outputTokens: 100 },
      }),
    ]);

    const resA = await readConversationTelemetry({
      conversationId: 'rc~phoneA~sess1',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(resA).toEqual({
      conversationId: 'rc~phoneA~sess1',
      source: 'transcript',
      estimated: false,
      currentContextTokens: 800,
      cumulativeTokens: 900,
      cacheHitRate: 0.5,
      turnCount: 1,
    });

    const resB = await readConversationTelemetry({
      conversationId: 'rc~phoneB~sess1',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });

    expect(resB).toEqual({
      conversationId: 'rc~phoneB~sess1',
      source: 'unavailable',
      estimated: false,
      currentContextTokens: null,
      cumulativeTokens: null,
      cacheHitRate: null,
      turnCount: 0,
    });
  });

  it('8. degrades cleanly on disableSqlite, corrupt DB, or unknown schema without throwing', async () => {
    const convDir = join(appDataDir, 'conversations');
    mkdirSync(convDir, { recursive: true });

    // 8a. Corrupt DB file with transcript fallback
    writeFileSync(join(convDir, 'conv-corrupt.db'), 'NOT A VALID SQLITE FILE!!!', 'utf8');
    writeTranscript(geminiHome, 'conv-corrupt', [
      JSON.stringify({
        stepId: '1',
        usage: { inputTokens: 500, cachedInputTokens: 250, outputTokens: 50 },
      }),
    ]);

    const resCorrupt = await readConversationTelemetry({
      conversationId: 'conv-corrupt',
      geminiHome,
      appDataDir,
    });
    expect(resCorrupt.source).toBe('transcript');
    expect(resCorrupt.currentContextTokens).toBe(500);

    // 8b. Corrupt DB file with NO transcript -> unavailable
    writeFileSync(join(convDir, 'conv-corrupt-only.db'), 'GARBAGE BYTES', 'utf8');
    const resCorruptOnly = await readConversationTelemetry({
      conversationId: 'conv-corrupt-only',
      geminiHome,
      appDataDir,
    });
    expect(resCorruptOnly).toEqual({
      conversationId: 'conv-corrupt-only',
      source: 'unavailable',
      estimated: false,
      currentContextTokens: null,
      cumulativeTokens: null,
      cacheHitRate: null,
      turnCount: 0,
    });

    // 8c. Valid SQLite DB with unknown schema (if node:sqlite is available) -> degrades cleanly
    let sqliteAvailable = false;
    try {
      const sqlite = await import('node:sqlite');
      if (sqlite && typeof sqlite.DatabaseSync === 'function') {
        sqliteAvailable = true;
        const unknownDbPath = join(convDir, 'conv-unknown-schema.db');
        const db = new sqlite.DatabaseSync(unknownDbPath);
        try {
          db.exec('CREATE TABLE random_stuff (foo TEXT, bar INTEGER);');
          db.exec("INSERT INTO random_stuff VALUES ('hello', 42);");
        } finally {
          db.close();
        }
      }
    } catch {
      // Node 22.0-22.12 without node:sqlite — still passes cleanly
    }

    if (sqliteAvailable) {
      const resUnknown = await readConversationTelemetry({
        conversationId: 'conv-unknown-schema',
        geminiHome,
        appDataDir,
      });
      expect(resUnknown.source).toBe('unavailable');
      expect(resUnknown.turnCount).toBe(0);
    }

    // 8d. disableSqlite: true with no transcript -> unavailable
    const resDisabled = await readConversationTelemetry({
      conversationId: 'conv-missing',
      geminiHome,
      appDataDir,
      disableSqlite: true,
    });
    expect(resDisabled.source).toBe('unavailable');
  });

  it('9. reads valid SQLite usage strictly read-only and enforces rc~ guard on DB fallback when node:sqlite is available', async () => {
    let DatabaseSyncCtor: (new (path: string) => { exec: (sql: string) => void; close: () => void }) | undefined;
    try {
      const sqlite = await import('node:sqlite');
      if (sqlite && typeof sqlite.DatabaseSync === 'function') {
        DatabaseSyncCtor = sqlite.DatabaseSync;
      }
    } catch {
      return;
    }
    if (!DatabaseSyncCtor) return;

    const convDir = join(appDataDir, 'conversations');
    mkdirSync(convDir, { recursive: true });

    // Valid SQLite DB with deduplicated steps
    const dbPath = join(convDir, 'conv-sqlite.db');
    const db = new DatabaseSyncCtor(dbPath);
    try {
      db.exec(`
        CREATE TABLE turns (
          step_id TEXT,
          input_tokens INTEGER,
          cached_input_tokens INTEGER,
          output_tokens INTEGER
        );
        INSERT INTO turns VALUES ('s1', 500, 100, 50);
        INSERT INTO turns VALUES ('s1', 1000, 600, 200);
      `);
    } finally {
      db.close();
    }

    const res = await readConversationTelemetry({
      conversationId: 'conv-sqlite',
      geminiHome,
      appDataDir,
    });
    expect(res).toEqual({
      conversationId: 'conv-sqlite',
      source: 'sqlite',
      estimated: false,
      currentContextTokens: 1000,
      cumulativeTokens: 1200,
      cacheHitRate: 0.6,
      turnCount: 1,
    });

    // Cross-device rc~ collision guard on SQLite sessionId fallback
    const rcDbPath = join(convDir, 'sess2.db');
    const rcDb = new DatabaseSyncCtor(rcDbPath);
    try {
      rcDb.exec(`
        CREATE TABLE turns (
          remote_control_id TEXT,
          step_id TEXT,
          input_tokens INTEGER,
          cached_input_tokens INTEGER,
          output_tokens INTEGER
        );
        INSERT INTO turns VALUES ('rc~phoneA~sess2', 's1', 1200, 600, 150);
      `);
    } finally {
      rcDb.close();
    }

    const resA = await readConversationTelemetry({
      conversationId: 'rc~phoneA~sess2',
      geminiHome,
      appDataDir,
    });
    expect(resA.source).toBe('sqlite');
    expect(resA.currentContextTokens).toBe(1200);

    const resB = await readConversationTelemetry({
      conversationId: 'rc~phoneB~sess2',
      geminiHome,
      appDataDir,
    });
    expect(resB.source).toBe('unavailable');
    expect(resB.turnCount).toBe(0);
  });
});
