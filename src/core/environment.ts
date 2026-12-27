export interface RuntimeEnvironment {
  isRemoteSsh: boolean;
  isWsl: boolean;
  cdpProvisionSupported: boolean;
  cdpProbeSupported: boolean;
}

export interface ConversationIdInfo {
  raw: string;
  isRemoteControl: boolean;
  device?: string;
  sessionId?: string;
}

export interface ParsedWorkspaceUri {
  raw: string;
  localPath?: string;
  remoteAuthority?: string;
  scheme: string;
}

export const STANDARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const REMOTE_CONTROL_ID_RE = /^rc~([A-Za-z0-9_-]{1,64})~([A-Za-z0-9_-]{1,120})$/;

const URI_WITH_SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(.*)$/;

function hasNonEmptyEnv(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeUriPath(rawPath: string): string {
  let decoded = safeDecode(rawPath);
  if (/^\/[A-Za-z]:/.test(decoded)) {
    decoded = decoded.slice(1);
  }
  return decoded;
}

/**
 * Detect Remote SSH / WSL2 runtime conditions and resulting CDP support.
 */
export function detectRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  _platform: NodeJS.Platform = process.platform,
): RuntimeEnvironment {
  const hasSshDirect =
    hasNonEmptyEnv(env.SSH_CONNECTION) ||
    hasNonEmptyEnv(env.SSH_CLIENT) ||
    hasNonEmptyEnv(env.SSH_TTY) ||
    env.ANTIGRAVITY_REMOTE_SSH === '1';

  const hasRemoteContainers =
    hasNonEmptyEnv(env.REMOTE_CONTAINERS) &&
    env.REMOTE_CONTAINERS !== '0' &&
    env.REMOTE_CONTAINERS !== 'false';

  const hasAnySshVar = Object.entries(env).some(
    ([key, val]) => key.startsWith('SSH_') && hasNonEmptyEnv(val),
  );

  const hasVscodeIpcPaired =
    hasNonEmptyEnv(env.VSCODE_IPC_HOOK_CLI) && (hasRemoteContainers || hasAnySshVar);

  const isRemoteSsh = hasSshDirect || hasVscodeIpcPaired;
  const isWsl = hasNonEmptyEnv(env.WSL_DISTRO_NAME) || hasNonEmptyEnv(env.WSL_INTEROP);

  return {
    isRemoteSsh,
    isWsl,
    cdpProvisionSupported: !isRemoteSsh && !isWsl,
    cdpProbeSupported: !isRemoteSsh,
  };
}

/**
 * Strict allowlist validator for standard and Remote Control (`rc~`) conversation IDs.
 */
export function validateConversationId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  if (STANDARD_ID_RE.test(id) || REMOTE_CONTROL_ID_RE.test(id)) {
    return id;
  }
  return null;
}

/**
 * Parse a validated conversation ID into standard or Remote Control metadata.
 */
export function parseConversationIdInfo(id: unknown): ConversationIdInfo | null {
  const valid = validateConversationId(id);
  if (!valid) return null;

  const rcMatch = REMOTE_CONTROL_ID_RE.exec(valid);
  if (rcMatch) {
    return {
      raw: valid,
      isRemoteControl: true,
      device: rcMatch[1],
      sessionId: rcMatch[2],
    };
  }

  return {
    raw: valid,
    isRemoteControl: false,
  };
}

/**
 * Parse `file://`, `vscode-remote://`, `antigravity://`, or plain local workspace paths.
 */
export function parseWorkspaceUri(uri: string): ParsedWorkspaceUri {
  const trimmed = uri.trim();
  if (!trimmed) {
    return { raw: uri, scheme: '' };
  }

  const match = URI_WITH_SCHEME_RE.exec(trimmed);
  if (!match) {
    return {
      raw: uri,
      scheme: 'file',
      localPath: trimmed,
    };
  }

  const scheme = match[1].toLowerCase();
  const rawAuthority = match[2];
  const rawPath = (match[3] ?? '').split(/[?#]/)[0] ?? '';

  if (scheme === 'file') {
    let localPath = normalizeUriPath(rawPath);
    if (rawAuthority && rawAuthority.toLowerCase() !== 'localhost') {
      localPath = `//${safeDecode(rawAuthority)}${localPath}`;
    }
    return {
      raw: uri,
      scheme,
      ...(localPath ? { localPath } : {}),
    };
  }

  if (scheme === 'vscode-remote') {
    const remoteAuthority = safeDecode(rawAuthority);
    const localPath = normalizeUriPath(rawPath);
    return {
      raw: uri,
      scheme,
      ...(remoteAuthority ? { remoteAuthority } : {}),
      ...(localPath ? { localPath } : {}),
    };
  }

  return {
    raw: uri,
    scheme,
  };
}
