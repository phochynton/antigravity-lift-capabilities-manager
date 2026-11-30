export type MarketplaceCategory = 'all' | 'plugin' | 'skill' | 'mcp';

export interface MarketplaceItem {
  id: string;
  kind: 'plugin' | 'skill' | 'mcp';
  name: string;
  title: string;
  description: string;
  source: string;
  tags: string[];
  stars?: number;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpUrl?: string;
  mcpTransport?: 'stdio' | 'sse' | 'http' | 'streamable-http';
}

export const CURATED_MARKETPLACE: MarketplaceItem[] = [
  {
    id: 'plugin:superpowers',
    kind: 'plugin',
    name: 'superpowers',
    title: 'Superpowers',
    description: 'Core agentic workflow skills: brainstorming, planning, TDD, systematic debugging, and code review.',
    source: 'obra/superpowers',
    tags: ['workflow', 'skills', 'tdd', 'debugging'],
  },
  {
    id: 'plugin:agy-paint-studio',
    kind: 'plugin',
    name: 'agy-paint-studio',
    title: 'Antigravity Paint Studio',
    description: 'Multi-layer drawing, PSD editing, and Gemini image refinement UI extension in the auxiliary pane.',
    source: 'danicat/agy-paint-studio',
    tags: ['ui-extension', 'drawing', 'psd', 'gemini'],
  },
  {
    id: 'plugin:agy-game-studio',
    kind: 'plugin',
    name: 'agy-game-studio',
    title: 'Antigravity Game Studio',
    description: 'Live 2D WebAssembly playtest & DVR timeline debugger UI extension for Go games.',
    source: 'danicat/agy-game-studio',
    tags: ['ui-extension', 'gamedev', 'wasm'],
  },
  {
    id: 'mcp:context7',
    kind: 'mcp',
    name: 'context7',
    title: 'Context7 MCP',
    description: 'Up-to-date library documentation and code examples directly in context.',
    source: '@upstash/context7-mcp',
    tags: ['mcp', 'docs', 'stdio'],
    mcpTransport: 'stdio',
    mcpCommand: 'npx',
    mcpArgs: ['-y', '@upstash/context7-mcp'],
  },
  {
    id: 'mcp:filesystem',
    kind: 'mcp',
    name: 'filesystem',
    title: 'Filesystem MCP',
    description: 'Official MCP server for structured filesystem read/write operations.',
    source: '@modelcontextprotocol/server-filesystem',
    tags: ['mcp', 'files', 'stdio'],
    mcpTransport: 'stdio',
    mcpCommand: 'npx',
    mcpArgs: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
  },
  {
    id: 'mcp:playwright',
    kind: 'mcp',
    name: 'playwright',
    title: 'Playwright MCP',
    description: 'Browser automation and end-to-end UI inspection MCP server.',
    source: '@playwright/mcp',
    tags: ['mcp', 'browser', 'testing'],
    mcpTransport: 'stdio',
    mcpCommand: 'npx',
    mcpArgs: ['-y', '@playwright/mcp@latest'],
  },
  {
    id: 'mcp:sequential-thinking',
    kind: 'mcp',
    name: 'sequential-thinking',
    title: 'Sequential Thinking MCP',
    description: 'Dynamic structured problem-solving and multi-step reasoning MCP.',
    source: '@modelcontextprotocol/server-sequential-thinking',
    tags: ['mcp', 'reasoning'],
    mcpTransport: 'stdio',
    mcpCommand: 'npx',
    mcpArgs: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
  },
];

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'antigravity-lift',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchMarketplace(opts: {
  query?: string;
  category?: MarketplaceCategory;
  registryUrl?: string;
}): Promise<{ items: MarketplaceItem[]; githubCount: number }> {
  const q = (opts.query ?? '').trim().toLowerCase();
  const category = opts.category ?? 'all';

  let catalog: MarketplaceItem[] = [...CURATED_MARKETPLACE];

  if (opts.registryUrl && /^https?:\/\//i.test(opts.registryUrl.trim())) {
    const custom = await fetchJsonWithTimeout(opts.registryUrl.trim());
    if (Array.isArray(custom)) {
      const valid = custom.filter(
        (item): item is MarketplaceItem =>
          Boolean(item && typeof item === 'object' && typeof (item as MarketplaceItem).name === 'string' && typeof (item as MarketplaceItem).source === 'string'),
      );
      catalog = [...valid, ...catalog];
    }
  }

  const filteredCurated = catalog.filter((item) => {
    if (category !== 'all' && item.kind !== category) return false;
    if (!q) return true;
    const hay = `${item.name} ${item.title} ${item.description} ${item.source} ${item.tags.join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  let githubItems: MarketplaceItem[] = [];
  if (q.length >= 2) {
    const topicHint =
      category === 'mcp'
        ? 'mcp-server'
        : category === 'skill'
          ? 'agent-skills'
          : 'antigravity';
    const searchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} ${topicHint}`)}&sort=stars&per_page=8`;
    const gh = (await fetchJsonWithTimeout(searchUrl)) as {
      items?: Array<{
        full_name: string;
        name: string;
        description: string | null;
        stargazers_count: number;
        topics?: string[];
      }>;
    } | null;

    if (Array.isArray(gh?.items)) {
      const existingSources = new Set(filteredCurated.map((i) => i.source.toLowerCase()));
      githubItems = gh.items
        .filter((repo) => !existingSources.has(repo.full_name.toLowerCase()))
        .map((repo) => ({
          id: `gh:${repo.full_name}`,
          kind: category === 'skill' ? 'skill' : 'plugin',
          name: repo.name,
          title: repo.full_name,
          description: repo.description || 'GitHub repository',
          source: repo.full_name,
          tags: ['github', ...(repo.topics?.slice(0, 3) ?? [])],
          stars: repo.stargazers_count,
        }));
    }
  }

  return {
    items: [...filteredCurated, ...githubItems],
    githubCount: githubItems.length,
  };
}

export function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export type DispatchFn = (
  pathname: string,
  payload?: Record<string, unknown>,
) => Promise<{ status: number; body: unknown }>;

export async function executeLiftCommand(opts: {
  command: string;
  project: string | null;
  dispatch: DispatchFn;
}): Promise<{ ok: boolean; output: string; refresh: boolean }> {
  const tokens = tokenizeCommand(opts.command.trim());
  if (tokens.length === 0) {
    return { ok: false, output: 'Empty command. Type "help" for available commands.', refresh: false };
  }

  const head = tokens[0].toLowerCase();
  const sub = tokens[1]?.toLowerCase() ?? '';
  const project = opts.project ?? 'global';

  if (head === 'help' || head === '?') {
    return {
      ok: true,
      refresh: false,
      output: [
        'Available Lift commands:',
        '  status',
        '  list [skills|plugins|mcps]',
        '  skill enable <name> | skill disable <name>',
        '  skill mode <name> <auto|manual>',
        '  plugin install <owner/repo|url|path> [name]',
        '  plugin enable <name> | plugin disable <name> | plugin remove <name>',
        '  mcp add <name> <commandOrUrl> [args...]',
        '  mcp enable <name> | mcp disable <name> | mcp remove <name>',
        '  bundle export | bundle sync',
      ].join('\n'),
    };
  }

  const getResources = async () => {
    const res = await opts.dispatch('/api/resources', { project });
    if (res.status >= 400) {
      throw new Error((res.body as { error?: string })?.error ?? 'Failed to load resources');
    }
    return res.body as {
      skills: Array<{ name: string; scope: string; path: string; enabled: boolean; invocationMode: string; writable: boolean }>;
      plugins: Array<{ name: string; path: string; enabled?: boolean; writable?: boolean; skills: string[] }>;
      mcps: Array<{ name: string; enabled: boolean; configPath?: string; transport: string; command?: string; url?: string }>;
    };
  };

  if (head === 'status') {
    const r = await getResources();
    const enabledSkills = r.skills.filter((s) => s.enabled).length;
    const enabledPlugins = r.plugins.filter((p) => p.enabled !== false).length;
    const enabledMcps = r.mcps.filter((m) => m.enabled).length;
    return {
      ok: true,
      refresh: false,
      output: [
        `Scope: ${project}`,
        `Skills: ${enabledSkills}/${r.skills.length} enabled`,
        `Plugins: ${enabledPlugins}/${r.plugins.length} enabled`,
        `MCPs: ${enabledMcps}/${r.mcps.length} enabled`,
      ].join('\n'),
    };
  }

  if (head === 'list') {
    const r = await getResources();
    if (!sub || sub === 'skills') {
      const lines = r.skills.map(
        (s) => `${s.enabled ? '[ON ]' : '[OFF]'} ${s.name} (${s.scope}, ${s.invocationMode})`,
      );
      return { ok: true, refresh: false, output: lines.join('\n') || 'No skills found.' };
    }
    if (sub === 'plugins') {
      const lines = r.plugins.map(
        (p) => `${p.enabled !== false ? '[ON ]' : '[OFF]'} ${p.name} (${p.path})`,
      );
      return { ok: true, refresh: false, output: lines.join('\n') || 'No plugins found.' };
    }
    if (sub === 'mcps') {
      const lines = r.mcps.map(
        (m) => `${m.enabled ? '[ON ]' : '[OFF]'} ${m.name} (${m.transport})`,
      );
      return { ok: true, refresh: false, output: lines.join('\n') || 'No MCP servers found.' };
    }
    return { ok: false, output: `Unknown list target "${sub}". Use skills, plugins, or mcps.`, refresh: false };
  }

  if (head === 'skill') {
    const name = tokens[2];
    if (!name) return { ok: false, output: 'Usage: skill <enable|disable|mode> <name>', refresh: false };
    const r = await getResources();
    const found = r.skills.find((s) => s.name === name);
    if (!found) return { ok: false, output: `Skill "${name}" not found.`, refresh: false };

    if (sub === 'enable' || sub === 'disable') {
      const res = await opts.dispatch('/api/skills/toggle', {
        name: found.name,
        scope: found.scope,
        project: opts.project,
        enable: sub === 'enable',
        path: found.path,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Skill "${name}" ${sub}d.` };
    }

    if (sub === 'mode') {
      const mode = tokens[3] === 'manual' ? 'manual' : tokens[3] === 'auto' ? 'auto' : null;
      if (!mode) return { ok: false, output: 'Usage: skill mode <name> <auto|manual>', refresh: false };
      const res = await opts.dispatch('/api/skills/invocation-mode', {
        path: found.path,
        mode,
        writable: found.writable,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Skill "${name}" mode set to ${mode}.` };
    }
  }

  if (head === 'plugin') {
    const arg = tokens[2];
    if (!arg) return { ok: false, output: 'Usage: plugin <install|enable|disable|remove> <target>', refresh: false };

    if (sub === 'install') {
      const res = await opts.dispatch('/api/plugins/install', {
        source: arg,
        name: tokens[3],
        scope: opts.project ? 'project' : 'global',
        project: opts.project,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Install failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Installed plugin from "${arg}".` };
    }

    const r = await getResources();
    const found = r.plugins.find((p) => p.name === arg);
    if (!found) return { ok: false, output: `Plugin "${arg}" not found.`, refresh: false };

    if (sub === 'enable' || sub === 'disable') {
      const res = await opts.dispatch('/api/plugins/toggle', {
        name: found.name,
        path: found.path,
        enable: sub === 'enable',
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Toggle failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Plugin "${arg}" ${sub}d.` };
    }

    if (sub === 'remove' || sub === 'delete' || sub === 'rm') {
      const res = await opts.dispatch('/api/plugins/remove', {
        name: found.name,
        path: found.path,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Remove failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Removed plugin "${arg}".` };
    }
  }

  if (head === 'mcp') {
    const name = tokens[2];
    if (!name) return { ok: false, output: 'Usage: mcp <add|enable|disable|remove> <name>', refresh: false };

    if (sub === 'add') {
      const target = tokens[3];
      if (!target) return { ok: false, output: 'Usage: mcp add <name> <commandOrUrl> [args...]', refresh: false };
      const isUrl = /^https?:\/\//i.test(target);
      const res = await opts.dispatch('/api/mcps/add', {
        name,
        transport: isUrl ? (target.endsWith('/sse') ? 'sse' : 'http') : 'stdio',
        command: isUrl ? undefined : target,
        args: isUrl ? undefined : tokens.slice(4),
        url: isUrl ? target : undefined,
        scope: opts.project ? 'project' : 'global',
        project: opts.project,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Add MCP failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Added MCP "${name}".` };
    }

    const r = await getResources();
    const found = r.mcps.find((m) => m.name === name);
    if (!found) return { ok: false, output: `MCP "${name}" not found.`, refresh: false };

    if (sub === 'enable' || sub === 'disable') {
      const res = await opts.dispatch('/api/mcps/toggle', {
        name: found.name,
        enable: sub === 'enable',
        configPath: found.configPath,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Toggle MCP failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `MCP "${name}" ${sub}d.` };
    }

    if (sub === 'remove' || sub === 'delete' || sub === 'rm') {
      const res = await opts.dispatch('/api/mcps/remove', {
        name: found.name,
        configPath: found.configPath,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Remove MCP failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Removed MCP "${name}".` };
    }
  }

  if (head === 'bundle') {
    if (!opts.project || opts.project === 'global') {
      return { ok: false, output: 'Select a project first to run bundle commands.', refresh: false };
    }
    if (sub === 'export') {
      const res = await opts.dispatch('/api/bundle/export', { project: opts.project });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Export failed', refresh: false };
      }
      return { ok: true, refresh: true, output: `Exported .antigravity/bundle.json for ${opts.project}` };
    }
    if (sub === 'sync') {
      const res = await opts.dispatch('/api/bundle/sync', {
        project: opts.project,
        additive: true,
        allowMissingEnv: true,
      });
      if (res.status >= 400) {
        return { ok: false, output: (res.body as { error?: string })?.error ?? 'Sync failed', refresh: false };
      }
      return {
        ok: true,
        refresh: true,
        output: JSON.stringify((res.body as { report?: unknown })?.report ?? res.body, null, 2),
      };
    }
  }

  return { ok: false, output: `Unknown command "${opts.command}". Type "help" for usage.`, refresh: false };
}
