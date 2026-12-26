#!/usr/bin/env node
import {
  handlePreInvocation,
  handlePreToolUse,
  handleSessionStart,
  type HookPayload,
} from './runtime.js';

async function readStdin(): Promise<string> {
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += String(chunk);
  }
  return raw;
}

async function main(): Promise<void> {
  const event = process.argv[2] || '';
  const raw = await readStdin();
  let payload: HookPayload;
  try {
    payload = JSON.parse(raw) as HookPayload;
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  const opts = {
    resolveProjectId: (p: HookPayload) => p.workspacePaths?.[0] || p.cwd || process.cwd(),
    listInventory: () => ({ skills: [], plugins: [], mcps: [] }),
  };

  let out: Record<string, unknown> = {};
  if (event === 'SessionStart') {
    out = handleSessionStart(payload, opts);
  } else if (event === 'PreInvocation') {
    out = handlePreInvocation(payload, opts);
  } else if (event === 'PreToolUse') {
    out = handlePreToolUse(payload, opts);
  }

  process.stdout.write(`${JSON.stringify(out)}\n`);
}

main().catch(() => {
  process.stdout.write('{}\n');
  process.exit(0);
});
