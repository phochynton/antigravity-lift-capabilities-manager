import { MessageSquare, Play, Send, Terminal } from 'lucide-react';
import { useState } from 'react';
import {
  isAgentBridgeAvailable,
  runLiftCommand,
  sendToAgentChat,
} from '../api';
import type { Messages } from '../i18n';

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

const AGENT_PRESETS = [
  '/lift',
  '/using-superpowers',
  '/brainstorming',
  '/plan',
  '/systematic-debugging',
];

const RUNNER_PRESETS = [
  'status',
  'list skills',
  'list plugins',
  'list mcps',
  'help',
];

export function CommandsTab({
  selectedProject,
  t,
  onRefresh,
  onNotify,
}: CommandsTabProps) {
  const [agentPrompt, setAgentPrompt] = useState('');
  const [sendingAgent, setSendingAgent] = useState(false);

  const [runnerInput, setRunnerInput] = useState('');
  const [runningCmd, setRunningCmd] = useState(false);
  const [logs, setLogs] = useState<CommandLogEntry[]>([]);

  const agentBridgeReady = isAgentBridgeAvailable();

  const handleSendAgent = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSendingAgent(true);
    try {
      await sendToAgentChat(trimmed);
      setAgentPrompt('');
      onNotify(t.toastSentToChat);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send to Agent chat', true);
    } finally {
      setSendingAgent(false);
    }
  };

  const handleRunCommand = async (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return;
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
  };

  return (
    <div className="grid">
      {/* A. Send Command / Prompt to Agent Chat */}
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <MessageSquare size={14} aria-hidden="true" />
            <h3 className="card-title">{t.sendToAgentTitle}</h3>
          </div>
          <span className={`badge ${agentBridgeReady ? 'success' : 'warning'}`}>
            {agentBridgeReady ? t.bridgeReady : t.sidePaneOnly}
          </span>
        </div>

        <div className="card-desc">{t.sendToAgentDesc}</div>

        <div className="filter-pills" style={{ marginBottom: 0 }}>
          {AGENT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="pill-btn"
              disabled={sendingAgent}
              onClick={() => handleSendAgent(preset)}
            >
              {preset}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendAgent(agentPrompt);
          }}
          style={{ display: 'flex', gap: 6 }}
        >
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder={t.agentPromptPlaceholder}
            value={agentPrompt}
            onChange={(e) => setAgentPrompt(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={sendingAgent || !agentPrompt.trim()}
          >
            <Send size={12} aria-hidden="true" /> {t.sendBtn}
          </button>
        </form>
      </div>

      {/* B. Built-in Quick Command Runner */}
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={14} aria-hidden="true" />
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

        {logs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
            {logs.map((entry) => (
              <div
                key={entry.id}
                style={{
                  background: 'var(--bg)',
                  border: `1px solid ${entry.ok ? 'var(--border)' : 'var(--danger)'}`,
                  borderRadius: 6,
                  padding: '6px 8px',
                  fontFamily: 'monospace',
                  fontSize: 11,
                }}
              >
                <div style={{ color: 'var(--accent)', marginBottom: 4 }}>
                  $ {entry.command}
                </div>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: entry.ok ? 'var(--text)' : 'var(--danger)',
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
