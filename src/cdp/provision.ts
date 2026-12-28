import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CDP_DYNAMIC_PORT_FLAGS =
  '--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1';

export type ExecCommandFn = (
  file: string,
  args: string[],
  opts: { timeout?: number; windowsHide?: boolean; env?: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;

export interface CdpProvisionResult {
  ok: boolean;
  action: 'enable' | 'disable';
  updatedTargets: string[];
  requiresRestart: boolean;
  message: string;
  warning?: string;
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
    .replace(/(?:^|\s)--remote-allow-origins=\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!enable) {
    return { args: cleaned, changed: cleaned !== existingArgs.trim() };
  }

  const next = cleaned ? `${cleaned} ${CDP_DYNAMIC_PORT_FLAGS}` : CDP_DYNAMIC_PORT_FLAGS;
  return { args: next, changed: next !== existingArgs.trim() };
}

export function buildWindowsProvisionPowerShell(): string {
  return [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$enable = ($env:LIFT_CDP_ENABLE -eq \'1\')',
    '$candidateDirs = New-Object System.Collections.Generic.List[string]',
    'if ($env:LIFT_CDP_DIRS_JSON) {',
    '  try {',
    '    $fromEnv = $env:LIFT_CDP_DIRS_JSON | ConvertFrom-Json',
    '    foreach ($item in @($fromEnv)) {',
    '      if ($item) { [void]$candidateDirs.Add([string]$item) }',
    '    }',
    '  } catch {}',
    '}',
    'foreach ($special in @(\'Desktop\', \'Programs\', \'StartMenu\')) {',
    '  try {',
    '    $sp = [Environment]::GetFolderPath($special)',
    '    if ($sp) { [void]$candidateDirs.Add($sp) }',
    '  } catch {}',
    '}',
    'foreach ($od in @($env:OneDrive, $env:OneDriveConsumer)) {',
    '  if ($od) {',
    '    [void]$candidateDirs.Add((Join-Path $od \'Desktop\'))',
    '  }',
    '}',
    '$seen = New-Object \'System.Collections.Generic.HashSet[string]\' ([System.StringComparer]::OrdinalIgnoreCase)',
    '$ws = New-Object -ComObject WScript.Shell',
    '$updated = New-Object System.Collections.Generic.List[string]',
    '$flags = \'--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1\'',
    'foreach ($d in $candidateDirs) {',
    '  if (-not $d -or -not $seen.Add($d)) { continue }',
    '  if (-not (Test-Path -LiteralPath $d)) { continue }',
    '  $files = @()',
    '  try {',
    '    $files = @(Get-ChildItem -LiteralPath $d -Recurse -Filter \'*Antigravity*.lnk\' -ErrorAction SilentlyContinue)',
    '  } catch {}',
    '  foreach ($f in $files) {',
    '    try {',
    '      $sc = $ws.CreateShortcut($f.FullName)',
    '      if ($sc.TargetPath -notmatch \'(?i)[\\\\/]Antigravity(\\.exe)?$\') { continue }',
    '      $orig = [string]$sc.Arguments',
    '      $cleaned = ($orig -replace \'(?i)(?:^|\\s)--remote-debugging-port=\\S+\', \'\' -replace \'(?i)(?:^|\\s)--remote-allow-origins=\\S+\', \'\' -replace \'\\s+\', \' \').Trim()',
    '      if ($enable) {',
    '        $next = if ($cleaned) { $cleaned + \' \' + $flags } else { $flags }',
    '      } else {',
    '        $next = $cleaned',
    '      }',
    '      if ($next -ne $orig.Trim()) {',
    '        $sc.Arguments = $next',
    '        $sc.Save()',
    '        [void]$updated.Add($f.FullName)',
    '      }',
    '    } catch {}',
    '  }',
    '}',
    'ConvertTo-Json -InputObject @($updated.ToArray()) -Compress',
  ].join('\n');
}

function resolveWindowsPowerShellExecutable(): string {
  if (process.platform === 'win32') {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const fullPath = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (existsSync(fullPath)) {
      return fullPath;
    }
  }
  return 'powershell.exe';
}

const defaultExecCommand: ExecCommandFn = async (file, args, opts) => {
  const { stdout, stderr } = await execFileAsync(file, args, {
    timeout: opts.timeout ?? 15000,
    windowsHide: opts.windowsHide ?? true,
    env: opts.env,
    encoding: 'utf8',
  });
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
};

async function provisionWindowsShortcuts(
  enable: boolean,
  home: string,
  appData: string,
  execCmd: ExecCommandFn,
): Promise<string[]> {
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const dirs = [
    join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(localAppData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(home, 'Desktop'),
    join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
  ].filter((d) => existsSync(d));

  const psScript = buildWindowsProvisionPowerShell();
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const psExe = resolveWindowsPowerShellExecutable();

  const { stdout } = await execCmd(
    psExe,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      timeout: 15000,
      windowsHide: true,
      env: {
        ...process.env,
        LIFT_CDP_DIRS_JSON: JSON.stringify(dirs),
        LIFT_CDP_ENABLE: enable ? '1' : '0',
      },
    },
  );
  const trimmed = stdout.trim();
  if (!trimmed || trimmed === 'null') return [];
  const parsed = JSON.parse(trimmed) as string | string[];
  return Array.isArray(parsed) ? parsed.filter(Boolean) : parsed ? [parsed] : [];
}

export async function provisionCdpLaunch(opts: {
  enable: boolean;
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
  execCommand?: ExecCommandFn;
}): Promise<CdpProvisionResult> {
  const action = opts.enable ? 'enable' : 'disable';
  const platform = opts.platform ?? process.platform;
  const home = opts.homeDir ?? homedir();
  const appData = opts.appDataDir ?? process.env.APPDATA ?? join(home, 'AppData', 'Roaming');
  const execCmd = opts.execCommand ?? defaultExecCommand;
  const updatedTargets: string[] = [];
  const errors: string[] = [];

  if (platform === 'win32') {
    try {
      const shortcuts = await provisionWindowsShortcuts(opts.enable, home, appData, execCmd);
      updatedTargets.push(...shortcuts);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // Also update ~/.antigravity/argv.json and ~/.antigravity-ide/argv.json if those directories exist
  for (const dirName of ['.antigravity', '.antigravity-ide']) {
    const ideDir = join(home, dirName);
    if (!existsSync(ideDir)) continue;
    const argvPath = join(ideDir, 'argv.json');
    try {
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
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (platform === 'linux') {
    const desktopCandidates = [
      join(home, '.local', 'share', 'applications', 'antigravity.desktop'),
      join(home, '.local', 'share', 'applications', 'antigravity-ide.desktop'),
    ];
    for (const desktopPath of desktopCandidates) {
      if (!existsSync(desktopPath)) continue;
      try {
        const raw = await readFile(desktopPath, 'utf8');
        const updated = raw.replace(/^(Exec=)(.+)$/m, (_m, prefix: string, cmd: string) => {
          const patched = patchLaunchArguments(cmd, opts.enable);
          return `${prefix}${patched.args}`;
        });
        if (updated !== raw) {
          await writeFile(desktopPath, updated, 'utf8');
          updatedTargets.push(desktopPath);
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (updatedTargets.length === 0 && errors.length > 0) {
    const errSummary = errors[0];
    return {
      ok: false,
      action,
      updatedTargets,
      requiresRestart: false,
      warning: errSummary,
      message: `自動設定啟動捷徑失敗（${errSummary}）。請改用下方手動啟動指令重啟 Antigravity。`,
    };
  }

  const message =
    updatedTargets.length > 0
      ? opts.enable
        ? `已更新 ${updatedTargets.length} 個啟動項目，請完全關閉所有 Antigravity 視窗（含背景行程）後重新啟動，以自動啟用頂部工具列按鈕。`
        : `已從 ${updatedTargets.length} 個啟動項目移除 CDP 參數，重新啟動 Antigravity 後生效。`
      : opts.enable
        ? '找不到可自動更新的 Antigravity 啟動捷徑（或已設定完成）；請完全關閉並以下方啟動指令重啟 Antigravity。'
        : '所有啟動捷徑已為預設狀態，無須變更。';

  return {
    ok: true,
    action,
    updatedTargets,
    requiresRestart: updatedTargets.length > 0,
    message,
    ...(errors.length > 0 ? { warning: errors[0] } : {}),
  };
}
