import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CDP_DYNAMIC_PORT_FLAGS =
  '--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1';

export interface CdpProvisionResult {
  ok: boolean;
  action: 'enable' | 'disable';
  updatedTargets: string[];
  requiresRestart: boolean;
  message: string;
}

export function patchArgvJsonContent(raw: string, enable: boolean): { content: string; changed: boolean } {
  const hasPortProp = /"remote-debugging-port"\s*:\s*"[^"]*"/i.test(raw);
  if (enable) {
    if (hasPortProp) {
      return { content: raw, changed: false };
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '{}') {
      return {
        content: '{\n  "remote-debugging-port": "0"\n}\n',
        changed: true,
      };
    }
    const lastBrace = raw.lastIndexOf('}');
    if (lastBrace === -1) {
      return {
        content: '{\n  "remote-debugging-port": "0"\n}\n',
        changed: true,
      };
    }
    const before = raw.slice(0, lastBrace).trimEnd();
    const needsComma = before.length > 0 && !before.endsWith('{') && !before.endsWith(',');
    const insertion = `${needsComma ? ',' : ''}\n  "remote-debugging-port": "0"\n`;
    return {
      content: `${before}${insertion}${raw.slice(lastBrace)}`,
      changed: true,
    };
  }

  if (!hasPortProp) {
    return { content: raw, changed: false };
  }
  const stripped = raw
    .replace(/,\s*\r?\n\s*"remote-debugging-port"\s*:\s*"[^"]*"/gi, '')
    .replace(/\r?\n?\s*"remote-debugging-port"\s*:\s*"[^"]*"\s*,?/gi, '');
  return { content: stripped, changed: stripped !== raw };
}

export function patchLaunchArguments(existingArgs: string, enable: boolean): { args: string; changed: boolean } {
  const cleaned = existingArgs
    .replace(/(?:^|\s)--remote-debugging-port=\S+/gi, '')
    .replace(/(?:^|\s)--remote-allow-origins=http:\/\/127\.0\.0\.1/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!enable) {
    return { args: cleaned, changed: cleaned !== existingArgs.trim() };
  }

  const next = cleaned ? `${cleaned} ${CDP_DYNAMIC_PORT_FLAGS}` : CDP_DYNAMIC_PORT_FLAGS;
  return { args: next, changed: next !== existingArgs.trim() };
}

async function provisionWindowsShortcuts(
  enable: boolean,
  home: string,
  appData: string,
): Promise<string[]> {
  const dirs = [
    join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(home, 'Desktop'),
    join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
  ].filter((d) => existsSync(d));

  if (dirs.length === 0) return [];

  const dirsJson = JSON.stringify(dirs);
  const psScript = `
$ErrorActionPreference = 'Stop'
$dirs = ${JSON.stringify(dirsJson)} | ConvertFrom-Json
$enable = ${enable ? '$true' : '$false'}
$ws = New-Object -ComObject WScript.Shell
$updated = @()
foreach ($d in $dirs) {
  if (-not (Test-Path $d)) { continue }
  Get-ChildItem -Path $d -Recurse -Filter '*Antigravity*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $sc = $ws.CreateShortcut($_.FullName)
      if ($sc.TargetPath -notmatch '(?i)\\\\Antigravity\\.exe$') { return }
      $orig = [string]$sc.Arguments
      $cleaned = ($orig -replace '(?i)(?:^|\\s)--remote-debugging-port=\\S+', '' -replace '(?i)(?:^|\\s)--remote-allow-origins=http://127\\.0\\.0\\.1', '' -replace '\\s+', ' ').Trim()
      if ($enable) {
        $next = if ($cleaned) { "$cleaned --remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1" } else { "--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1" }
      } else {
        $next = $cleaned
      }
      if ($next -ne $orig.Trim()) {
        $sc.Arguments = $next
        $sc.Save()
        $updated += $_.FullName
      }
    } catch {}
  }
}
$updated | ConvertTo-Json -Compress
`;

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { timeout: 15000, windowsHide: true },
  );
  const trimmed = stdout.trim();
  if (!trimmed || trimmed === 'null') return [];
  const parsed = JSON.parse(trimmed) as string | string[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

export async function provisionCdpLaunch(opts: {
  enable: boolean;
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
}): Promise<CdpProvisionResult> {
  const action = opts.enable ? 'enable' : 'disable';
  const platform = opts.platform ?? process.platform;
  const home = opts.homeDir ?? homedir();
  const appData = opts.appDataDir ?? process.env.APPDATA ?? join(home, 'AppData', 'Roaming');
  const updatedTargets: string[] = [];

  if (platform === 'win32') {
    const shortcuts = await provisionWindowsShortcuts(opts.enable, home, appData);
    updatedTargets.push(...shortcuts);
  }

  // Also update ~/.antigravity-ide/argv.json if that directory exists
  const ideDir = join(home, '.antigravity-ide');
  if (existsSync(ideDir)) {
    const argvPath = join(ideDir, 'argv.json');
    let raw = '{}';
    try {
      raw = await readFile(argvPath, 'utf8');
    } catch {
      raw = '{}';
    }
    const patched = patchArgvJsonContent(raw, opts.enable);
    if (patched.changed) {
      await writeFile(argvPath, patched.content, 'utf8');
      updatedTargets.push(argvPath);
    }
  }

  if (platform === 'linux') {
    const desktopPath = join(home, '.local', 'share', 'applications', 'antigravity.desktop');
    if (existsSync(desktopPath)) {
      const raw = await readFile(desktopPath, 'utf8');
      const updated = raw.replace(/^(Exec=)(.+)$/m, (_m, prefix: string, cmd: string) => {
        const patched = patchLaunchArguments(cmd, opts.enable);
        return `${prefix}${patched.args}`;
      });
      if (updated !== raw) {
        await writeFile(desktopPath, updated, 'utf8');
        updatedTargets.push(desktopPath);
      }
    }
  }

  const message =
    updatedTargets.length > 0
      ? opts.enable
        ? `已更新 ${updatedTargets.length} 個啟動項目，請重新啟動 Antigravity 以自動啟用頂部工具列按鈕。`
        : `已從 ${updatedTargets.length} 個啟動項目移除 CDP 參數，重新啟動 Antigravity 後生效。`
      : opts.enable
        ? '找不到可自動更新的 Antigravity 啟動捷徑（或已設定完成）；請以啟動指令重啟 Antigravity。'
        : '所有啟動捷徑已為預設狀態，無須變更。';

  return {
    ok: true,
    action,
    updatedTargets,
    requiresRestart: updatedTargets.length > 0,
    message,
  };
}
