import { AlertTriangle, Play, Terminal, UploadCloud } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dropInstallFiles, installPlugin, runLiftCommand } from '../api';
import type { Messages } from '../i18n';
import type { ResourceScope } from '../types';

interface CommandsTabProps {
  selectedProject: string | null;
  t: Messages;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, error?: boolean) => void;
}

interface CommandLogEntry {
  id: number;
  command: string;
  ok: boolean;
  output: string;
}

const RUNNER_PRESETS = [
  'status',
  'list skills',
  'list plugins',
  'list mcps',
  'help',
];

function parsePluginInstallCommand(input: string): { source: string; name?: string } | null {
  const prefixMatch = /^(?:\/?lift\s+)?plugin\s+install\s+(.+)$/i.exec(input.trim());
  if (!prefixMatch) return null;
  const rest = prefixMatch[1].trim();
  const tokens: string[] = [];
  const tokenRe = /"([^"]+)"|'([^']+)'|([^\s"']+)/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  while ((match = tokenRe.exec(rest)) !== null) {
    if (rest.slice(lastIndex, match.index).trim().length > 0) {
      return null;
    }
    tokens.push(match[1] ?? match[2] ?? match[3]);
    lastIndex = tokenRe.lastIndex;
  }
  if (rest.slice(lastIndex).trim().length > 0) {
    return null;
  }
  if (tokens.length < 1 || tokens.length > 2) {
    return null;
  }
  return { source: tokens[0], name: tokens[1] };
}

export function CommandsTab({
  selectedProject,
  t,
  onRefresh,
  onNotify,
}: CommandsTabProps) {
  const [runnerInput, setRunnerInput] = useState('');
  const [runningCmd, setRunningCmd] = useState(false);
  const [logs, setLogs] = useState<CommandLogEntry[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [pendingLargeDrop, setPendingLargeDrop] = useState<{
    files: Array<{ name: string; content: string; sizeBytes: number }>;
    largeFiles: Array<{ name: string; sizeBytes: number; estimatedTokens: number }>;
  } | null>(null);
  const [pendingHookInstall, setPendingHookInstall] = useState<{
    command: string;
    source: string;
    name?: string;
    scope: ResourceScope;
    project: string | null;
    hookFiles: string[];
  } | null>(null);
  const autoHelpRanRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleDropFiles = useCallback(
    async (fileList: FileList | null, confirmLargeFile = false, preloaded?: Array<{ name: string; content: string; sizeBytes: number }>) => {
      const filesToSend =
        preloaded ??
        (fileList
          ? await Promise.all(
              Array.from(fileList).map(async (f) => ({
                name: f.name,
                content: await f.text(),
                sizeBytes: f.size,
              })),
            )
          : []);
      if (filesToSend.length === 0) return;

      setDropping(true);
      try {
        const res = await dropInstallFiles({
          files: filesToSend,
          scope: selectedProject ? 'project' : 'global',
          project: selectedProject,
          confirmLargeFile,
        });
        if (res.needsConfirm && res.largeFiles) {
          setPendingLargeDrop({ files: filesToSend, largeFiles: res.largeFiles });
          return;
        }
        setPendingLargeDrop(null);
        if (res.ok && res.installed) {
          const summary = res.installed.map((i) => `${i.kind}:${i.name}`).join(', ');
          onNotify(summary);
          setLogs((prev) => [
            { id: Date.now(), command: `drop-install (${summary})`, ok: true, output: `Installed: ${summary}` },
            ...prev.slice(0, 19),
          ]);
          await onRefresh();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Drop install failed';
        onNotify(msg, true);
      } finally {
        setDropping(false);
      }
    },
    [onNotify, onRefresh, selectedProject],
  );

  const executePluginInstall = useCallback(
    async (opts: {
      command: string;
      source: string;
      name?: string;
      scope: ResourceScope;
      project: string | null;
      allowPluginHooks: boolean;
    }) => {
      setRunningCmd(true);
      try {
        const res = await installPlugin({
          source: opts.source,
          name: opts.name,
          scope: opts.scope,
          project: opts.project,
          allowPluginHooks: opts.allowPluginHooks,
        });
        if (res.needsConfirmHooks === true) {
          setPendingHookInstall({
            command: opts.command,
            source: opts.source,
            name: opts.name,
            scope: opts.scope,
            project: opts.project,
            hookFiles: Array.isArray(res.hookFiles) ? res.hookFiles : [],
          });
          setLogs((prev) => [
            {
              id: Date.now(),
              command: opts.command,
              ok: false,
              output: `此 Plugin 包含可執行 Hooks（${(res.hookFiles ?? []).join(', ') || 'hooks'}），請確認後再安裝。`,
            },
            ...prev.slice(0, 19),
          ]);
          return;
        }
        setPendingHookInstall(null);
        setRunnerInput('');
        setLogs((prev) => [
          {
            id: Date.now(),
            command: opts.command,
            ok: true,
            output: `Installed plugin from "${opts.source}".`,
          },
          ...prev.slice(0, 19),
        ]);
        onNotify(t.toastInstalled);
        await onRefresh();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Plugin install failed';
        setPendingHookInstall(null);
        setLogs((prev) => [
          { id: Date.now(), command: opts.command, ok: false, output: msg },
          ...prev.slice(0, 19),
        ]);
        onNotify(msg, true);
      } finally {
        setRunningCmd(false);
      }
    },
    [onNotify, onRefresh, t.toastInstalled],
  );

  const handleRunCommand = useCallback(
    async (cmd: string) => {
      const trimmed = cmd.trim();
      if (!trimmed) return;

      const parsedPluginInstall = parsePluginInstallCommand(trimmed);
      if (parsedPluginInstall) {
        await executePluginInstall({
          command: trimmed,
          source: parsedPluginInstall.source,
          name: parsedPluginInstall.name,
          scope: selectedProject ? 'project' : 'global',
          project: selectedProject,
          allowPluginHooks: false,
        });
        return;
      }

      setRunningCmd(true);
      try {
        const res = await runLiftCommand({
          command: trimmed,
          project: selectedProject,
        });
        setLogs((prev) => [
          { id: Date.now(), command: trimmed, ok: res.ok, output: res.output },
          ...prev.slice(0, 19),
        ]);
        if (res.ok) {
          setRunnerInput('');
          if (res.refresh) {
            await onRefresh();
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Command execution failed';
        setLogs((prev) => [
          { id: Date.now(), command: trimmed, ok: false, output: msg },
          ...prev.slice(0, 19),
        ]);
      } finally {
        setRunningCmd(false);
      }
    },
    [executePluginInstall, onRefresh, selectedProject],
  );

  useEffect(() => {
    if (autoHelpRanRef.current) return;
    autoHelpRanRef.current = true;
    void handleRunCommand('help');
  }, [handleRunCommand]);

  return (
    <div className="grid">
      <div
        className="card"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void handleDropFiles(e.dataTransfer.files);
        }}
        style={{
          borderStyle: 'dashed',
          borderColor: dragOver ? 'var(--lift-accent)' : 'var(--lift-border)',
          background: dragOver ? 'var(--lift-bg-hover)' : undefined,
          cursor: 'pointer',
          textAlign: 'center',
        }}
        onClick={() => fileInputRef.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".md,.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleDropFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '8px 4px' }}>
          <UploadCloud size={20} aria-hidden="true" style={{ color: 'var(--lift-accent)' }} />
          <div style={{ fontWeight: 600, fontSize: 13 }}>{t.dropZoneTitle}</div>
          <div className="card-desc" style={{ margin: 0 }}>{t.dropZoneHint}</div>
        </div>

        {pendingLargeDrop && (
          <div
            className="global-warn-box"
            style={{ textAlign: 'left', marginTop: 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="global-warn-text">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>
                {t.dropLargeFileWarning} (
                {pendingLargeDrop.largeFiles
                  .map((f) => `${f.name}: ${Math.round(f.sizeBytes / 1024)} KB / ~${f.estimatedTokens} tokens`)
                  .join(', ')}
                )
              </span>
            </div>
            <div className="global-warn-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPendingLargeDrop(null)}
              >
                {t.cancelBtn}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={dropping}
                onClick={() => void handleDropFiles(null, true, pendingLargeDrop.files)}
              >
                {t.dropConfirmInstallBtn}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
            <h3 className="card-title">{t.quickRunnerTitle}</h3>
          </div>
          <span className="badge accent">
            {selectedProject ? t.originProject : t.originGlobal}
          </span>
        </div>

        <div className="card-desc">{t.quickRunnerDesc}</div>

        <div className="filter-pills" style={{ marginBottom: 0 }}>
          {RUNNER_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="pill-btn"
              disabled={runningCmd}
              onClick={() => handleRunCommand(preset)}
            >
              {preset}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunCommand(runnerInput);
          }}
          style={{ display: 'flex', gap: 6 }}
        >
          <input
            className="input"
            style={{ flex: 1, fontFamily: 'monospace' }}
            placeholder={t.runnerInputPlaceholder}
            value={runnerInput}
            onChange={(e) => setRunnerInput(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={runningCmd || !runnerInput.trim()}
          >
            <Play size={12} aria-hidden="true" /> {t.runBtn}
          </button>
        </form>

        {pendingHookInstall && (
          <div className="global-warn-box" style={{ marginTop: 4 }}>
            <div className="global-warn-text">
              <AlertTriangle size={13} aria-hidden="true" />
              <div>
                <div style={{ fontWeight: 600 }}>
                  此 Plugin 含有可執行 Hooks（{pendingHookInstall.source}），安裝前請確認：
                </div>
                {pendingHookInstall.hookFiles.length > 0 && (
                  <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontFamily: 'var(--lift-font-mono)', fontSize: 11.5 }}>
                    {pendingHookInstall.hookFiles.map((file) => (
                      <li key={file}>{file}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <div className="global-warn-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={runningCmd}
                onClick={() => setPendingHookInstall(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={runningCmd}
                onClick={() =>
                  void executePluginInstall({
                    command: pendingHookInstall.command,
                    source: pendingHookInstall.source,
                    name: pendingHookInstall.name,
                    scope: pendingHookInstall.scope,
                    project: pendingHookInstall.project,
                    allowPluginHooks: true,
                  })
                }
              >
                確認安裝（含 Hooks）
              </button>
            </div>
          </div>
        )}

        {logs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
            {logs.map((entry) => (
              <div
                key={entry.id}
                style={{
                  background: 'var(--lift-bg)',
                  border: `1px solid ${entry.ok ? 'var(--lift-border)' : 'var(--lift-danger)'}`,
                  borderRadius: 6,
                  padding: '6px 8px',
                  fontFamily: 'var(--lift-font-mono)',
                  fontSize: 12.5,
                }}
              >
                <div style={{ color: 'var(--lift-accent)', marginBottom: 4 }}>
                  $ {entry.command}
                </div>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: entry.ok ? 'var(--lift-text)' : 'var(--lift-danger)',
                  }}
                >
                  {entry.output}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
