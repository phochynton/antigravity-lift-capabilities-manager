import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

function listTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Architecture Invariants', () => {
  it('enforces pure domain boundary: src/core/ never imports web/, sidecars/, react, or sidecar_sdk', () => {
    const coreFiles = listTsFiles(join(ROOT, 'src', 'core'));
    expect(coreFiles.length).toBeGreaterThan(0);
    const forbidden = /from\s+['"](?:[^'"]*(?:\/web\/|\/sidecars\/)|react|sidecar_sdk)['"]/;
    for (const file of coreFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `Boundary violation in ${file}`).not.toMatch(forbidden);
    }
  });

  it('enforces single-source MCP tool naming across hooks/runtime.ts and core/mcp-proxy.ts', () => {
    const hookSrc = readFileSync(join(ROOT, 'src', 'hooks', 'runtime.ts'), 'utf8');
    const proxySrc = readFileSync(join(ROOT, 'src', 'core', 'mcp-proxy.ts'), 'utf8');
    expect(hookSrc).toMatch(/from\s+['"][^'"]*tool-naming\.js['"]/);
    expect(proxySrc).toMatch(/from\s+['"][^'"]*tool-naming\.js['"]/);
  });

  it('enforces 1:1 ROUTES parity between sidecars/panel/main.mjs and sidecars/panel/src/backend.ts', () => {
    const mainSrc = readFileSync(join(ROOT, 'sidecars', 'panel', 'main.mjs'), 'utf8');
    const backendSrc = readFileSync(join(ROOT, 'sidecars', 'panel', 'src', 'backend.ts'), 'utf8');
    const mainRoutes = [...mainSrc.matchAll(/path:\s*'(\/api\/[^']+)'/g)].map((m) => m[1]).sort();
    const backendRoutes = [...backendSrc.matchAll(/case\s+'(\/api\/[^']+)':/g)].map((m) => m[1]).sort();
    expect(mainRoutes).toEqual(backendRoutes);
  });

  it('enforces /opt/antigravity/ read-only isolation in source code', () => {
    const files = [
      ...listTsFiles(join(ROOT, 'src')),
      ...listTsFiles(join(ROOT, 'sidecars', 'panel', 'src')),
    ];
    const writeToOpt = /(?:writeFile|rename|unlink|rm|mkdir|cp)(?:Sync)?\s*\([^)]*\/opt\/antigravity/i;
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `Forbidden write to /opt/antigravity in ${file}`).not.toMatch(writeToOpt);
    }
  });

  it('verifies required built artifacts exist, are non-empty, and mcp/switcher.html is CSP self-contained', () => {
    const requiredArtifacts = [
      'sidecars/panel/index.html',
      'sidecars/panel/backend.mjs',
      'hooks/cli.mjs',
      'mcp/lift_server.mjs',
      'mcp/switcher.html',
    ];
    for (const rel of requiredArtifacts) {
      const full = join(ROOT, rel);
      expect(existsSync(full), `Missing built artifact: ${rel}`).toBe(true);
      expect(statSync(full).size, `Empty built artifact: ${rel}`).toBeGreaterThan(0);
    }

    const switcherHtml = readFileSync(join(ROOT, 'mcp', 'switcher.html'), 'utf8');
    expect(switcherHtml).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(switcherHtml).not.toMatch(/<link\b[^>]*\brel=["']stylesheet["']/i);
  });
});
