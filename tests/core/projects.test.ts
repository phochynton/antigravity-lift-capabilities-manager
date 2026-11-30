import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectProjectConfig, scanLocalProjects } from '../../src/core/projects.js';
import { registerProject } from '../../src/core/state.js';

describe('Project Scanner & Global Inheritance', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-proj-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks projects without .agents/.gemini/.antigravity dirs as inheriting global', async () => {
    const plainRepo = makeTempDir('lift-plain-');
    mkdirSync(join(plainRepo, '.git'), { recursive: true });

    const info = await inspectProjectConfig(plainRepo, 'workspace');
    expect(info.hasProjectConfig).toBe(false);
    expect(info.inheritsGlobal).toBe(true);
    expect(info.detectedDirs).toEqual([]);

    const configuredRepo = makeTempDir('lift-configured-');
    mkdirSync(join(configuredRepo, '.agents', 'skills'), { recursive: true });

    const configuredInfo = await inspectProjectConfig(configuredRepo, 'workspace');
    expect(configuredInfo.hasProjectConfig).toBe(true);
    expect(configuredInfo.inheritsGlobal).toBe(false);
    expect(configuredInfo.detectedDirs).toContain('.agents');
  });

  it('auto-scans local roots, merges workspaces & registry, and skips node_modules', async () => {
    const scanRoot = makeTempDir('lift-scanroot-');
    const liftHome = makeTempDir('lift-home-');
    const wsDir = makeTempDir('lift-ws-');
    const regDir = makeTempDir('lift-reg-');

    mkdirSync(join(scanRoot, 'app-one', '.git'), { recursive: true });
    mkdirSync(join(scanRoot, 'org', 'app-two', '.agents'), { recursive: true });
    mkdirSync(join(scanRoot, 'node_modules', 'pkg', '.git'), { recursive: true });
    await registerProject(liftHome, regDir);

    const projects = await scanLocalProjects({
      workspaceFolders: [wsDir],
      scanRoots: [scanRoot],
      liftHome,
      maxDepth: 2,
    });

    const paths = projects.map((p) => p.path);
    expect(paths).toContain(wsDir);
    expect(paths).toContain(regDir);
    expect(paths).toContain(join(scanRoot, 'app-one'));
    expect(paths).toContain(join(scanRoot, 'org', 'app-two'));
    expect(paths).not.toContain(join(scanRoot, 'node_modules', 'pkg'));
    expect(projects[0].source).toBe('workspace');
  });
});
