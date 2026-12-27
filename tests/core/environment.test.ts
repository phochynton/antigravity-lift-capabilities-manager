import { describe, it, expect } from 'vitest';
import {
  detectRuntimeEnvironment,
  validateConversationId,
  parseConversationIdInfo,
  parseWorkspaceUri,
} from '../../src/core/environment.js';
import { resolveRootConversationId } from '../../src/hooks/runtime.js';

describe('validateConversationId & parseConversationIdInfo', () => {
  it('accepts valid standard conversation IDs up to 128 chars', () => {
    expect(validateConversationId('a')).toBe('a');
    expect(validateConversationId('conv-123_ABC')).toBe('conv-123_ABC');
    const maxStandard = 'a'.repeat(128);
    expect(validateConversationId(maxStandard)).toBe(maxStandard);
  });

  it('accepts valid Remote Control rc~ conversation IDs', () => {
    expect(validateConversationId('rc~iphone~sess-42')).toBe('rc~iphone~sess-42');
    expect(validateConversationId('rc~phone1~sess_99')).toBe('rc~phone1~sess_99');
    const maxRc = `rc~${'d'.repeat(64)}~${'s'.repeat(120)}`;
    expect(validateConversationId(maxRc)).toBe(maxRc);
  });

  it('rejects traversal, slashes, invalid rc~ formats, whitespace, non-strings, and overlong IDs', () => {
    const invalidInputs: unknown[] = [
      '../etc',
      'a/b',
      'a\\b',
      'rc~bad/dev~id',
      'rc~~id',
      'rc~dev~',
      'rc~dev~id~extra',
      '-bad',
      '_bad',
      '',
      '   ',
      'conv 1',
      ' conv1',
      'conv1\n',
      'a'.repeat(129),
      `rc~${'d'.repeat(65)}~id`,
      `rc~dev~${'s'.repeat(121)}`,
      null,
      undefined,
      123,
      {},
      ['conv-1'],
    ];

    for (const input of invalidInputs) {
      expect(validateConversationId(input), `expected null for ${JSON.stringify(input)}`).toBeNull();
    }
  });

  it('parses Remote Control and standard conversation ID info', () => {
    expect(parseConversationIdInfo('rc~iphone~sess-42')).toEqual({
      raw: 'rc~iphone~sess-42',
      isRemoteControl: true,
      device: 'iphone',
      sessionId: 'sess-42',
    });

    expect(parseConversationIdInfo('conv-42')).toEqual({
      raw: 'conv-42',
      isRemoteControl: false,
    });

    expect(parseConversationIdInfo('../etc')).toBeNull();
    expect(parseConversationIdInfo(undefined)).toBeNull();
  });
});

describe('detectRuntimeEnvironment', () => {
  it('detects local environment cleanly', () => {
    expect(detectRuntimeEnvironment({}, 'linux')).toEqual({
      isRemoteSsh: false,
      isWsl: false,
      cdpProvisionSupported: true,
      cdpProbeSupported: true,
    });
  });

  it('detects Remote SSH via SSH_* and ANTIGRAVITY_REMOTE_SSH', () => {
    for (const env of [
      { SSH_CONNECTION: '1.2.3.4 5678 1.2.3.5 22' },
      { SSH_CLIENT: '1.2.3.4 5678 22' },
      { SSH_TTY: '/dev/pts/0' },
      { ANTIGRAVITY_REMOTE_SSH: '1' },
    ]) {
      expect(detectRuntimeEnvironment(env, 'linux')).toEqual({
        isRemoteSsh: true,
        isWsl: false,
        cdpProvisionSupported: false,
        cdpProbeSupported: false,
      });
    }

    expect(detectRuntimeEnvironment({ ANTIGRAVITY_REMOTE_SSH: '0' }, 'linux').isRemoteSsh).toBe(false);
  });

  it('detects Remote SSH when VSCODE_IPC_HOOK_CLI is paired with REMOTE_CONTAINERS or SSH_*', () => {
    expect(
      detectRuntimeEnvironment({ VSCODE_IPC_HOOK_CLI: '/tmp/vscode-ipc.sock' }, 'linux').isRemoteSsh,
    ).toBe(false);

    expect(
      detectRuntimeEnvironment(
        { VSCODE_IPC_HOOK_CLI: '/tmp/vscode-ipc.sock', REMOTE_CONTAINERS: 'true' },
        'linux',
      ),
    ).toEqual({
      isRemoteSsh: true,
      isWsl: false,
      cdpProvisionSupported: false,
      cdpProbeSupported: false,
    });

    expect(
      detectRuntimeEnvironment(
        { VSCODE_IPC_HOOK_CLI: '/tmp/vscode-ipc.sock', SSH_AUTH_SOCK: '/tmp/ssh.sock' },
        'linux',
      ),
    ).toEqual({
      isRemoteSsh: true,
      isWsl: false,
      cdpProvisionSupported: false,
      cdpProbeSupported: false,
    });
  });

  it('detects WSL via WSL_DISTRO_NAME or WSL_INTEROP and allows probe but not provision', () => {
    expect(detectRuntimeEnvironment({ WSL_DISTRO_NAME: 'Ubuntu' }, 'linux')).toEqual({
      isRemoteSsh: false,
      isWsl: true,
      cdpProvisionSupported: false,
      cdpProbeSupported: true,
    });

    expect(detectRuntimeEnvironment({ WSL_INTEROP: '/run/WSL/12_interop' }, 'linux')).toEqual({
      isRemoteSsh: false,
      isWsl: true,
      cdpProvisionSupported: false,
      cdpProbeSupported: true,
    });
  });

  it('disables both CDP provision and probe when Remote SSH and WSL are both active', () => {
    expect(
      detectRuntimeEnvironment({ SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22', WSL_DISTRO_NAME: 'Ubuntu' }, 'linux'),
    ).toEqual({
      isRemoteSsh: true,
      isWsl: true,
      cdpProvisionSupported: false,
      cdpProbeSupported: false,
    });
  });
});

describe('parseWorkspaceUri', () => {
  it('parses Windows and POSIX file:// URIs', () => {
    expect(parseWorkspaceUri('file:///C:/foo')).toEqual({
      raw: 'file:///C:/foo',
      scheme: 'file',
      localPath: 'C:/foo',
    });

    expect(parseWorkspaceUri('file:///C:/Users/my%20user/repo')).toEqual({
      raw: 'file:///C:/Users/my%20user/repo',
      scheme: 'file',
      localPath: 'C:/Users/my user/repo',
    });

    expect(parseWorkspaceUri('file:///home/dev')).toEqual({
      raw: 'file:///home/dev',
      scheme: 'file',
      localPath: '/home/dev',
    });
  });

  it('parses vscode-remote:// ssh-remote and wsl URIs preserving authority case', () => {
    expect(parseWorkspaceUri('vscode-remote://ssh-remote+host/home/dev/app')).toEqual({
      raw: 'vscode-remote://ssh-remote+host/home/dev/app',
      scheme: 'vscode-remote',
      remoteAuthority: 'ssh-remote+host',
      localPath: '/home/dev/app',
    });

    expect(parseWorkspaceUri('vscode-remote://wsl+Ubuntu/home/dev')).toEqual({
      raw: 'vscode-remote://wsl+Ubuntu/home/dev',
      scheme: 'vscode-remote',
      remoteAuthority: 'wsl+Ubuntu',
      localPath: '/home/dev',
    });
  });

  it('parses antigravity:// URIs and plain local paths', () => {
    expect(parseWorkspaceUri('antigravity://workspace/foo')).toEqual({
      raw: 'antigravity://workspace/foo',
      scheme: 'antigravity',
    });

    expect(parseWorkspaceUri('/home/dev/app')).toEqual({
      raw: '/home/dev/app',
      scheme: 'file',
      localPath: '/home/dev/app',
    });

    expect(parseWorkspaceUri('C:\\Users\\dev\\app')).toEqual({
      raw: 'C:\\Users\\dev\\app',
      scheme: 'file',
      localPath: 'C:\\Users\\dev\\app',
    });
  });
});

describe('resolveRootConversationId integration', () => {
  it('preserves validated rc~ IDs intact', () => {
    expect(
      resolveRootConversationId({ rootConversationId: 'rc~phone1~sess_99', cwd: '/repo/a' }, {}),
    ).toBe('rc~phone1~sess_99');

    expect(
      resolveRootConversationId({ cwd: '/repo/a' }, { ANTIGRAVITY_CONVERSATION_ID: 'rc~phone1~sess_99' }),
    ).toBe('rc~phone1~sess_99');
  });

  it('ignores traversal and malformed IDs and falls back cleanly', () => {
    expect(
      resolveRootConversationId(
        { rootConversationId: '../evil', conversationId: 'safe-conv-1', cwd: '/repo/a' },
        {},
      ),
    ).toBe('safe-conv-1');

    expect(
      resolveRootConversationId(
        { rootConversationId: '../evil', conversationId: 'a/b', cwd: '/repo/a' },
        { ANTIGRAVITY_CONVERSATION_ID: 'rc~bad/dev~id' },
      ),
    ).toMatch(/^unscoped:[0-9a-f]{12}$/);
  });
});
