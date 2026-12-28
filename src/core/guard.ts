import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export interface SafePathOptions {
  allowPluginHooks?: boolean;
  pluginTargetRoot?: string;
  liftPluginRoot?: string;
}

export class PluginHooksConfirmationError extends Error {
  readonly code = 'NEEDS_CONFIRM_HOOKS' as const;
  readonly hookFiles: string[];

  constructor(hookFiles: string[], message?: string) {
    super(
      message ??
        `Plugin contains hook files requiring explicit confirmation: ${hookFiles.join(', ')}`,
    );
    this.name = 'PluginHooksConfirmationError';
    this.hookFiles = hookFiles;
  }
}

export function isPluginHooksConfirmationError(
  err: unknown,
): err is PluginHooksConfirmationError {
  return (
    err instanceof PluginHooksConfirmationError ||
    (typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: unknown }).code === 'NEEDS_CONFIRM_HOOKS' &&
      'hookFiles' in err &&
      Array.isArray((err as { hookFiles?: unknown }).hookFiles))
  );
}

const SENSITIVE_EXACT_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.git',
  '.npmrc',
  '.netrc',
  '.pypirc',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'authorized_keys',
]);

function isAlwaysSensitiveSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  if (SENSITIVE_EXACT_SEGMENTS.has(lower)) {
    return true;
  }
  if (lower === '.env' || lower.startsWith('.env.')) {
    return true;
  }
  return false;
}

function isHookSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return lower === 'hooks' || lower === 'hooks.json';
}

function normalizeForCompare(p: string): string {
  let normalized = resolve(p);
  if (normalized.length > 1 && (normalized.endsWith('/') || normalized.endsWith('\\'))) {
    // Preserve Windows drive root like C:\
    if (!/^[A-Za-z]:[\\/]$/.test(normalized)) {
      normalized = normalized.slice(0, -1);
    }
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isPathInside(target: string, root: string): boolean {
  const t = normalizeForCompare(target);
  const r = normalizeForCompare(root);
  if (t === r) return true;
  const prefix = r.endsWith(sep) ? r : `${r}${sep}`;
  return t.startsWith(prefix);
}

function isStrictlyInside(target: string, root: string): boolean {
  const t = normalizeForCompare(target);
  const r = normalizeForCompare(root);
  if (t === r) return false;
  const prefix = r.endsWith(sep) ? r : `${r}${sep}`;
  return t.startsWith(prefix);
}

function isUnderOptAntigravity(p: string): boolean {
  const forward = p.replace(/\\/g, '/').toLowerCase();
  return (
    forward === '/opt/antigravity' ||
    forward.startsWith('/opt/antigravity/') ||
    /^[a-z]:\/opt\/antigravity(\/|$)/.test(forward)
  );
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function canonicalizeNearestAncestor(inputPath: string): string {
  const resolved = resolve(inputPath);
  const tail: string[] = [];
  let current = resolved;

  while (true) {
    try {
      lstatSync(current);
      let realCurrent: string;
      try {
        realCurrent = realpathSync(current);
      } catch (err) {
        if (isEnoent(err)) {
          throw new Error(`Refusing broken symlink in path: ${current}`);
        }
        throw err;
      }
      return tail.length > 0 ? join(realCurrent, ...tail.reverse()) : realCurrent;
    } catch (err) {
      if (!isEnoent(err)) {
        throw err;
      }
      const parent = dirname(current);
      if (parent === current) {
        return resolved;
      }
      tail.push(basename(current));
      current = parent;
    }
  }
}

function splitSegments(relPath: string): string[] {
  return relPath.split(/[\\/]+/).filter((s) => s.length > 0 && s !== '.');
}

export function assertSafeTargetPath(
  targetPath: string,
  allowedRoots: string[],
  opts?: SafePathOptions,
): string {
  if (!allowedRoots || allowedRoots.length === 0) {
    throw new Error('allowedRoots must contain at least one root directory');
  }

  const resolvedTarget = resolve(targetPath);
  if (isUnderOptAntigravity(targetPath) || isUnderOptAntigravity(resolvedTarget)) {
    throw new Error(`Refusing write to read-only Antigravity path: ${targetPath}`);
  }

  const canonicalTarget = canonicalizeNearestAncestor(resolvedTarget);
  if (isUnderOptAntigravity(canonicalTarget)) {
    throw new Error(`Refusing write to read-only Antigravity path: ${targetPath}`);
  }

  const canonicalRoots = allowedRoots.map((r) => canonicalizeNearestAncestor(r));
  let matchedRoot: string | null = null;
  for (const root of canonicalRoots) {
    if (isPathInside(canonicalTarget, root)) {
      if (!matchedRoot || root.length > matchedRoot.length) {
        matchedRoot = root;
      }
    }
  }

  if (!matchedRoot) {
    throw new Error(`Target path escapes allowed roots: ${targetPath}`);
  }

  const relFromRoot = relative(matchedRoot, canonicalTarget);
  const segments = splitSegments(relFromRoot);

  let hasHook = false;
  for (const seg of segments) {
    if (isAlwaysSensitiveSegment(seg)) {
      throw new Error(`Refusing sensitive path segment "${seg}" in ${targetPath}`);
    }
    if (isHookSegment(seg)) {
      hasHook = true;
    }
  }

  if (hasHook) {
    const relPosix = segments.join('/');
    if (!opts?.allowPluginHooks) {
      throw new PluginHooksConfirmationError([relPosix]);
    }
    if (!opts.pluginTargetRoot) {
      throw new Error(
        `Plugin hooks require pluginTargetRoot to be specified: ${targetPath}`,
      );
    }
    const canonicalPluginRoot = canonicalizeNearestAncestor(opts.pluginTargetRoot);
    if (isUnderOptAntigravity(canonicalPluginRoot)) {
      throw new Error(
        `Refusing plugin hooks under read-only Antigravity path: ${targetPath}`,
      );
    }
    const forwardTarget = canonicalTarget.replace(/\\/g, '/').toLowerCase();
    if (/\/\.gemini\/config\/(hooks\.json|hooks(\/|$))/.test(forwardTarget)) {
      throw new Error(
        `Refusing plugin hooks directly inside host .gemini/config/: ${targetPath}`,
      );
    }
    if (!isStrictlyInside(canonicalTarget, canonicalPluginRoot)) {
      throw new Error(
        `Plugin hooks are only permitted strictly inside pluginTargetRoot: ${targetPath}`,
      );
    }
  }

  return canonicalTarget;
}

export function assertSafeWriteDestination(
  targetPath: string,
  allowedRoots: string[],
  opts?: SafePathOptions,
): string {
  const resolvedTarget = resolve(targetPath);
  try {
    const st = lstatSync(resolvedTarget);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to write to symlink destination: ${targetPath}`);
    }
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }

  return assertSafeTargetPath(resolvedTarget, allowedRoots, opts);
}

export function assertSafeDirectoryTree(
  srcDir: string,
  destRoot: string,
  allowedRoots: string[],
  opts?: SafePathOptions,
): { hookFiles: string[] } {
  assertSafeWriteDestination(destRoot, allowedRoots, opts);

  const resolvedSrc = resolve(srcDir);
  let realSrcRoot: string;
  try {
    realSrcRoot = realpathSync(resolvedSrc);
  } catch {
    throw new Error(`Source directory does not exist: ${srcDir}`);
  }
  if (!statSync(realSrcRoot).isDirectory()) {
    throw new Error(`Source path is not a directory: ${srcDir}`);
  }

  const hookFilesSet = new Set<string>();
  const ancestors = new Set<string>([normalizeForCompare(realSrcRoot)]);

  const walk = (currentDir: string, inheritedHook = false): void => {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = join(currentDir, entry.name);
      const relNative = relative(realSrcRoot, entryPath);
      const relPosix = relNative.split(sep).join('/');
      const segments = splitSegments(relNative);

      for (const seg of segments) {
        if (isAlwaysSensitiveSegment(seg)) {
          throw new Error(`Refusing sensitive path segment "${seg}" in ${relPosix}`);
        }
      }

      const lst = lstatSync(entryPath);
      let isDir = lst.isDirectory();
      let realEntryPath = entryPath;
      let realSegments = segments;
      let realRelPosix = relPosix;

      if (lst.isSymbolicLink()) {
        let realTarget: string;
        try {
          realTarget = realpathSync(entryPath);
        } catch {
          throw new Error(`Refusing broken symlink in source tree: ${relPosix}`);
        }
        if (!isPathInside(realTarget, realSrcRoot)) {
          throw new Error(`Refusing escaping symlink in source tree: ${relPosix}`);
        }
        realEntryPath = realTarget;
        const realRelNative = relative(realSrcRoot, realTarget);
        realRelPosix = realRelNative.split(sep).join('/');
        realSegments = splitSegments(realRelNative);
        for (const seg of realSegments) {
          if (isAlwaysSensitiveSegment(seg)) {
            throw new Error(`Refusing sensitive path segment "${seg}" in ${relPosix}`);
          }
        }
        const targetStat = statSync(realTarget);
        isDir = targetStat.isDirectory();
      }

      const entryHasHook =
        inheritedHook ||
        segments.some((seg) => isHookSegment(seg)) ||
        realSegments.some((seg) => isHookSegment(seg));

      if (isDir) {
        const realDir = realpathSync(realEntryPath);
        const key = normalizeForCompare(realDir);
        if (!ancestors.has(key)) {
          ancestors.add(key);
          try {
            walk(entryPath, entryHasHook);
          } finally {
            ancestors.delete(key);
          }
        }
      } else {
        if (entryHasHook) {
          hookFilesSet.add(realRelPosix || relPosix);
        } else {
          assertSafeTargetPath(join(destRoot, relNative), allowedRoots, opts);
        }
      }
    }
  };

  walk(realSrcRoot);
  const hookFiles = Array.from(hookFilesSet).sort();

  if (hookFiles.length > 0) {
    if (!opts?.allowPluginHooks) {
      throw new PluginHooksConfirmationError(hookFiles);
    }
    if (!opts.pluginTargetRoot) {
      throw new Error('Plugin hooks require pluginTargetRoot to be specified');
    }
    for (const hf of hookFiles) {
      assertSafeTargetPath(join(destRoot, hf), allowedRoots, opts);
    }
  }

  return { hookFiles };
}
