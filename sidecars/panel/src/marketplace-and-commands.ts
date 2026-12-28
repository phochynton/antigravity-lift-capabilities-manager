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

export interface CommandCallerContext {
  source: 'sidecar' | 'serve' | 'cli';
  trustedConversationId?: string;
}

interface ResourcesSnapshot {
  skills: Array<{
    name: string;
    scope: string;
    path: string;
    enabled: boolean;
    invocationMode: string;
    writable: boolean;
    origin?: string;
    pluginName?: string;
  }>;
  plugins: Array<{
    name: string;
    path: string;
    enabled?: boolean;
    writable?: boolean;
    skills: string[];
  }>;
  mcps: Array<{
    name: string;
    scope?: string;
    enabled: boolean;
    configPath?: string;
    transport: string;
    command?: string;
    url?: string;
  }>;
  bundle?: {
    skills: Array<{ name: string; scope: string; source: string }>;
    plugins: Array<{ name: string; required?: boolean }>;
    mcps: Array<{ name: string; scope?: string }>;
  } | null;
  budget?: {
    totalTokens: number;
    windowTokens: number;
    windowPercent: number;
    breakdown?: Array<{ kind: string; name: string; scope: string; tokens: number }>;
    overview?: {
      maxTokens: number;
      nonBuiltinSkills: { count: number; standbyTokens: number };
      associatedSkills: { count: number; standbyTokens: number };
      systemBuiltinSkills: { count: number; standbyTokens: number };
      activeMcps: { count: number; standbyTokens: number };
      totalItems: number;
      totalStandbyTokens: number;
      usagePercent: number;
    };
  };
}

export async function executeLiftCommand(opts: {
  command: string;
  project: string | null;
  dispatch: DispatchFn;
  caller?: CommandCallerContext;
}): Promise<{ ok: boolean; output: string; refresh: boolean }> {
  let tokens = tokenizeCommand(opts.command.trim());
  if (tokens.length === 0) {
    return { ok: false, output: 'Empty command. Type "help" for available commands.', refresh: false };
  }

  // Strip optional leading "lift" or "/lift" prefix
  if (tokens[0].toLowerCase() === 'lift' || tokens[0].toLowerCase() === '/lift') {
    tokens = tokens.slice(1);
    if (tokens.length === 0) {
      tokens = ['help'];
    }
  }

  const head = tokens[0].toLowerCase();
  const sub = tokens[1]?.toLowerCase() ?? '';
  const project = opts.project ?? 'global';
  const caller = opts.caller;

  if (head === 'help' || head === '?') {
    return {
      ok: true,
      refresh: false,
      output: [
        'Available Lift commands:',
        '  lift budget',
        '  lift skills',
        '  lift skill <name> <auto|manual|on|off> [--global|--project]',
        '  lift mcp <name> <on|off> [--global|--project]',
        '  lift sync [--apply] [--additive] [--project <path>]',
        '  status',
        '  list [skills|plugins|mcps]',
        '  skill enable <name> | skill disable <name> | skill mode <name> <auto|manual>',
        '  plugin install <owner/repo|url|path> [name]',
        '  plugin enable <name> | plugin disable <name> | plugin remove <name>',
        '  mcp add <name> <commandOrUrl> [args...]',
        '  mcp enable <name> | mcp disable <name> | mcp remove <name>',
        '  bundle export | bundle sync',
      ].join('\n'),
    };
  }

  const getResources = async (targetProject = project): Promise<ResourcesSnapshot> => {
    const res = await opts.dispatch('/api/resources', { project: targetProject });
    if (res.status >= 400) {
      throw new Error((res.body as { error?: string })?.error ?? 'Failed to load resources');
    }
    return res.body as ResourcesSnapshot;
  };

  if (head === 'budget') {
    const r = await getResources();
    const budget = r.budget;
    const overview = budget?.overview;
    const maxTokens = overview?.maxTokens ?? budget?.windowTokens ?? 20_000;
    const totalStandby = overview?.totalStandbyTokens ?? budget?.totalTokens ?? 0;
    const usagePct = overview?.usagePercent ?? budget?.windowPercent ?? 0;

    const lines: string[] = [
      `### Context Budget (${project})`,
      '',
      `**Static Standby:** ~${totalStandby} / ${maxTokens} tokens (${usagePct}%)`,
    ];

    if (overview) {
      lines.push(
        '',
        '| Category | Items | Standby (tokens) |',
        '| --- | ---: | ---: |',
        `| Non-builtin Skills | ${overview.nonBuiltinSkills.count} | ~${overview.nonBuiltinSkills.standbyTokens} |`,
        `| Associated Skills | ${overview.associatedSkills.count} | ~${overview.associatedSkills.standbyTokens} |`,
        `| System Builtin Skills | ${overview.systemBuiltinSkills.count} | ~${overview.systemBuiltinSkills.standbyTokens} |`,
        `| Active MCPs | ${overview.activeMcps.count} | ~${overview.activeMcps.standbyTokens} |`,
        `| **Total** | **${overview.totalItems}** | **~${overview.totalStandbyTokens}** |`,
      );
    }

    const trustedConv = caller?.trustedConversationId?.trim();
    if (trustedConv) {
      const telRes = await opts.dispatch('/api/telemetry/conversation', {
        conversationId: trustedConv,
      });
      const tel = telRes.body as {
        ok?: boolean;
        source?: string;
        estimated?: boolean;
        currentContextTokens?: number | null;
        cumulativeTokens?: number | null;
        cacheHitRate?: number | null;
        turnCount?: number;
      };
      if (telRes.status < 400 && tel?.source && tel.source !== 'unavailable') {
        const cacheStr =
          typeof tel.cacheHitRate === 'number'
            ? `${Math.round(tel.cacheHitRate * 1000) / 10}%`
            : 'n/a';
        lines.push(
          '',
          `### Live Conversation Telemetry (\`${trustedConv}\`)`,
          `- **Source:** ${tel.source}${tel.estimated ? ' (estimated)' : ''}`,
          `- **Current Context:** ${tel.currentContextTokens ?? 'n/a'} tokens`,
          `- **Cumulative Tokens:** ${tel.cumulativeTokens ?? 'n/a'} tokens`,
          `- **Cache Hit Rate:** ${cacheStr}`,
          `- **Turns:** ${tel.turnCount ?? 0}`,
        );
      } else {
        lines.push('', `**Live Conversation Telemetry:** unavailable for \`${trustedConv}\`.`);
      }
    } else {
      lines.push('', '**Live Conversation Telemetry:** unavailable (no host-verified conversationId).');
    }

    return { ok: true, refresh: false, output: lines.join('\n') };
  }

  if (head === 'skills') {
    const r = await getResources();
    const enabledCount = r.skills.filter((s) => s.enabled).length;
    const lines: string[] = [
      `### Skills (${enabledCount}/${r.skills.length} enabled — scope: ${project})`,
    ];
    if (r.skills.length === 0) {
      lines.push('', '_No skills found._');
    } else {
      lines.push('', '| Skill | Status | Mode | Scope |', '| --- | --- | --- | --- |');
      for (const s of r.skills) {
        lines.push(
          `| \`${s.name}\` | ${s.enabled ? 'ON' : 'OFF'} | ${s.invocationMode} | ${s.scope} |`,
        );
      }
    }
    return { ok: true, refresh: false, output: lines.join('\n') };
  }

  const runSync = async (syncArgs: string[]): Promise<{ ok: boolean; output: string; refresh: boolean }> => {
    let apply = false;
    let dryRun = false;
    let additive = false;
    let allowMissingEnv = true;
    let flagProject: string | null = null;

    for (let i = 0; i < syncArgs.length; i += 1) {
      const tok = syncArgs[i];
      if (tok === '--apply') {
        apply = true;
      } else if (tok === '--dry-run') {
        dryRun = true;
      } else if (tok === '--additive') {
        additive = true;
      } else if (tok === '--allow-missing-env') {
        allowMissingEnv = true;
      } else if (tok === '--strict-env') {
        allowMissingEnv = false;
      } else if ((tok === '--project' || tok === '-p') && syncArgs[i + 1]) {
        flagProject = syncArgs[i + 1];
        i += 1;
      }
    }

    const targetProject =
      flagProject && flagProject !== 'global'
        ? flagProject
        : opts.project && opts.project !== 'global'
          ? opts.project
          : null;

    if (!targetProject) {
      return {
        ok: false,
        refresh: false,
        output:
          'Refused: `lift sync` requires an explicit project (`--project <path>`). Never silently mutates Global.',
      };
    }

    if (!apply || dryRun) {
      const r = await getResources(targetProject);
      const bundle = r.bundle;
      if (!bundle) {
        return {
          ok: false,
          refresh: false,
          output: `Dry-run failed: no .antigravity/bundle.json found in ${targetProject}`,
        };
      }

      const activeSkills = new Set(r.skills.filter((s) => s.enabled).map((s) => `${s.scope}:${s.name}`));
      const declaredProjectSkills = new Set(
        bundle.skills.filter((s) => s.scope === 'project').map((s) => s.name),
      );
      const skillsToInstall = bundle.skills
        .filter((s) => !activeSkills.has(`${s.scope}:${s.name}`))
        .map((s) => s.name);
      const skillsToStash = additive
        ? []
        : r.skills
            .filter((s) => s.enabled && s.scope === 'project' && !declaredProjectSkills.has(s.name))
            .map((s) => s.name);

      const installedPlugins = new Set(r.plugins.map((p) => p.name));
      const missingPlugins = bundle.plugins
        .filter((p) => p.required !== false && !installedPlugins.has(p.name))
        .map((p) => p.name);

      const activeMcps = new Set(r.mcps.filter((m) => m.enabled).map((m) => m.name));
      const declaredMcps = new Set(bundle.mcps.map((m) => m.name));
      const mcpsToInstall = bundle.mcps
        .filter((m) => !activeMcps.has(m.name))
        .map((m) => m.name);
      const mcpsToStash = additive
        ? []
        : r.mcps
            .filter((m) => m.enabled && m.scope === 'project' && !declaredMcps.has(m.name))
            .map((m) => m.name);

      const previewLines = [
        `### Sync Dry-Run Preview (${targetProject})`,
        `- **Mode:** ${additive ? 'additive' : 'strict'} (dry-run — zero files modified)`,
        `- **Skills to install (${skillsToInstall.length}):** ${skillsToInstall.join(', ') || 'none'}`,
        `- **Skills to stash (${skillsToStash.length}):** ${skillsToStash.join(', ') || 'none'}`,
        `- **Missing required plugins (${missingPlugins.length}):** ${missingPlugins.join(', ') || 'none'}`,
        `- **MCPs to install (${mcpsToInstall.length}):** ${mcpsToInstall.join(', ') || 'none'}`,
        `- **MCPs to stash (${mcpsToStash.length}):** ${mcpsToStash.join(', ') || 'none'}`,
        '',
        'Re-run with `--apply` to execute sync.',
      ];

      return { ok: true, refresh: false, output: previewLines.join('\n') };
    }

    const res = await opts.dispatch('/api/bundle/sync', {
      project: targetProject,
      additive,
      allowMissingEnv,
    });
    if (res.status >= 400) {
      return {
        ok: false,
        refresh: false,
        output: (res.body as { error?: string })?.error ?? 'Sync failed',
      };
    }
    const body = res.body as { ok?: boolean; report?: unknown };
    return {
      ok: body.ok !== false,
      refresh: true,
      output: JSON.stringify(body.report ?? body, null, 2),
    };
  };

  if (head === 'sync') {
    return runSync(tokens.slice(1));
  }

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
    const isLegacyAction = sub === 'enable' || sub === 'disable' || sub === 'mode';
    const nextAction = tokens[2]?.toLowerCase() ?? '';
    const isShorthandAction =
      !isLegacyAction &&
      (nextAction === 'auto' || nextAction === 'manual' || nextAction === 'on' || nextAction === 'off');

    if (isShorthandAction) {
      const skillName = tokens[1];
      const flags = tokens.slice(3);
      const hasGlobal = flags.includes('--global');
      const hasProject = flags.includes('--project');

      if (caller?.source === 'cli') {
        if ((hasGlobal && hasProject) || (!hasGlobal && !hasProject)) {
          return {
            ok: false,
            refresh: false,
            output:
              'Refused: CLI `lift skill` requires an explicit scope flag (`--global` or `--project`). No changes were made.',
          };
        }
        const targetScope = hasGlobal ? 'global' : 'project';
        const r = await getResources();
        const found = r.skills.find((s) => s.name === skillName && s.scope === targetScope);
        if (!found) {
          return {
            ok: false,
            refresh: false,
            output: `Skill "${skillName}" not found in ${targetScope} scope.`,
          };
        }
        if (nextAction === 'on' || nextAction === 'off') {
          const res = await opts.dispatch('/api/skills/toggle', {
            name: found.name,
            scope: found.scope,
            project: targetScope === 'project' ? opts.project : null,
            enable: nextAction === 'on',
            path: found.path,
          });
          if (res.status >= 400) {
            return { ok: false, output: (res.body as { error?: string })?.error ?? 'Failed', refresh: false };
          }
          return { ok: true, refresh: true, output: `Skill "${skillName}" (${targetScope}) turned ${nextAction}.` };
        }
        const res = await opts.dispatch('/api/skills/invocation-mode', {
          path: found.path,
          mode: nextAction,
          writable: found.writable,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Failed', refresh: false };
        }
        return { ok: true, refresh: true, output: `Skill "${skillName}" (${targetScope}) mode set to ${nextAction}.` };
      }

      // Non-CLI (sidecar / serve / unknown): FAIL CLOSED unless host-verified conversationId is present
      if (hasGlobal || hasProject) {
        return {
          ok: false,
          refresh: false,
          output:
            'Refused: disk scope flags (`--global` / `--project`) are not allowed from chat/panel `/lift` commands. Use per-conversation overrides or the `lift` CLI.',
        };
      }

      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating skill "${skillName}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`,
        };
      }

      const policyValue =
        nextAction === 'off' ? 'off' : nextAction === 'manual' ? 'manual' : 'auto';
      const res = await opts.dispatch('/api/switcher/toggle', {
        projectId: project,
        targetMode: 'conversation',
        kind: 'skill',
        id: skillName,
        value: policyValue,
      });
      if (res.status >= 400) {
        return {
          ok: false,
          refresh: false,
          output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed',
        };
      }
      return {
        ok: true,
        refresh: true,
        output: `Per-conversation override applied: skill "${skillName}" -> ${policyValue} (conversation ${trustedConv}; disk/global config untouched).`,
      };
    }

    const name = tokens[2];
    if (!name) {
      return {
        ok: false,
        output: 'Usage: lift skill <name> <auto|manual|on|off> [--global|--project]',
        refresh: false,
      };
    }

    if (caller?.source !== 'cli') {
      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating skill "${name}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`,
        };
      }
      if (sub === 'enable' || sub === 'disable') {
        const value = sub === 'enable' ? 'auto' : 'off';
        const res = await opts.dispatch('/api/switcher/toggle', {
          projectId: project,
          targetMode: 'conversation',
          kind: 'skill',
          id: name,
          value,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed', refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: skill "${name}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`,
        };
      }
      if (sub === 'mode') {
        const mode = tokens[3] === 'manual' ? 'manual' : tokens[3] === 'auto' ? 'auto' : null;
        if (!mode) return { ok: false, output: 'Usage: skill mode <name> <auto|manual>', refresh: false };
        const res = await opts.dispatch('/api/switcher/toggle', {
          projectId: project,
          targetMode: 'conversation',
          kind: 'skill',
          id: name,
          value: mode,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed', refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: skill "${name}" -> ${mode} (conversation ${trustedConv}; disk/global config untouched).`,
        };
      }
      return { ok: false, refresh: false, output: `Refused: unsupported skill action "${sub}".` };
    }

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

    if (caller?.source !== 'cli') {
      if (sub === 'enable' || sub === 'disable') {
        const trustedConv = caller?.trustedConversationId?.trim();
        if (!trustedConv) {
          return {
            ok: false,
            refresh: false,
            output: `Refused: mutating plugin "${arg}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope. No changes were made.`,
          };
        }
        const value = sub === 'enable' ? 'on' : 'off';
        const res = await opts.dispatch('/api/switcher/toggle', {
          projectId: project,
          targetMode: 'conversation',
          kind: 'plugin',
          id: arg,
          value,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed', refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: plugin "${arg}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`,
        };
      }
      return {
        ok: false,
        refresh: false,
        output: `Refused: plugin "${sub}" modifies disk config and is not allowed from chat/panel \`/lift\` commands. Use the \`lift\` CLI.`,
      };
    }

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
    const isLegacyAction =
      sub === 'add' ||
      sub === 'enable' ||
      sub === 'disable' ||
      sub === 'remove' ||
      sub === 'delete' ||
      sub === 'rm';
    const nextAction = tokens[2]?.toLowerCase() ?? '';
    const isShorthandAction = !isLegacyAction && (nextAction === 'on' || nextAction === 'off');

    if (isShorthandAction) {
      const mcpName = tokens[1];
      const flags = tokens.slice(3);
      const hasGlobal = flags.includes('--global');
      const hasProject = flags.includes('--project');

      if (caller?.source === 'cli') {
        if ((hasGlobal && hasProject) || (!hasGlobal && !hasProject)) {
          return {
            ok: false,
            refresh: false,
            output:
              'Refused: CLI `lift mcp` requires an explicit scope flag (`--global` or `--project`). No changes were made.',
          };
        }
        const targetScope = hasGlobal ? 'global' : 'project';
        const r = await getResources();
        const found = r.mcps.find((m) => m.name === mcpName && (m.scope ?? 'global') === targetScope);
        if (!found) {
          return {
            ok: false,
            refresh: false,
            output: `MCP "${mcpName}" not found in ${targetScope} scope.`,
          };
        }
        const res = await opts.dispatch('/api/mcps/toggle', {
          name: found.name,
          enable: nextAction === 'on',
          configPath: found.configPath,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Toggle MCP failed', refresh: false };
        }
        return { ok: true, refresh: true, output: `MCP "${mcpName}" (${targetScope}) turned ${nextAction}.` };
      }

      if (hasGlobal || hasProject) {
        return {
          ok: false,
          refresh: false,
          output:
            'Refused: disk scope flags (`--global` / `--project`) are not allowed from chat/panel `/lift` commands. Use per-conversation overrides or the `lift` CLI.',
        };
      }

      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating MCP "${mcpName}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`,
        };
      }

      const res = await opts.dispatch('/api/switcher/toggle', {
        projectId: project,
        targetMode: 'conversation',
        kind: 'mcp',
        id: mcpName,
        value: nextAction,
      });
      if (res.status >= 400) {
        return {
          ok: false,
          refresh: false,
          output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed',
        };
      }
      return {
        ok: true,
        refresh: true,
        output: `Per-conversation override applied: MCP "${mcpName}" -> ${nextAction} (conversation ${trustedConv}; disk/global config untouched).`,
      };
    }

    const name = tokens[2];
    if (!name) {
      return {
        ok: false,
        output: 'Usage: lift mcp <name> <on|off> [--global|--project]',
        refresh: false,
      };
    }

    if (caller?.source !== 'cli') {
      if (sub === 'enable' || sub === 'disable') {
        const trustedConv = caller?.trustedConversationId?.trim();
        if (!trustedConv) {
          return {
            ok: false,
            refresh: false,
            output: `Refused: mutating MCP "${name}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`,
          };
        }
        const value = sub === 'enable' ? 'on' : 'off';
        const res = await opts.dispatch('/api/switcher/toggle', {
          projectId: project,
          targetMode: 'conversation',
          kind: 'mcp',
          id: name,
          value,
        });
        if (res.status >= 400) {
          return { ok: false, output: (res.body as { error?: string })?.error ?? 'Per-conversation override failed', refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: MCP "${name}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`,
        };
      }
      return {
        ok: false,
        refresh: false,
        output: `Refused: mcp "${sub}" modifies disk config and is not allowed from chat/panel \`/lift\` commands. Use the \`lift\` CLI.`,
      };
    }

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
    if (sub === 'sync') {
      return runSync(tokens.slice(2));
    }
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
  }

  return { ok: false, output: `Unknown command "${opts.command}". Type "help" for usage.`, refresh: false };
}
