import { Download, Search, Star, Store } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  addMcp,
  installPlugin,
  installSkill,
  searchMarketplace,
} from '../api';
import type { Messages } from '../i18n';
import type {
  MarketplaceCategory,
  MarketplaceItem,
  ResourceScope,
} from '../types';

interface MarketplaceTabProps {
  selectedProject: string | null;
  installedPluginNames: Set<string>;
  installedSkillNames: Set<string>;
  installedMcpNames: Set<string>;
  t: Messages;
  onInstalled: () => Promise<void>;
  onNotify: (msg: string, error?: boolean) => void;
}

export function MarketplaceTab({
  selectedProject,
  installedPluginNames,
  installedSkillNames,
  installedMcpNames,
  t,
  onInstalled,
  onNotify,
}: MarketplaceTabProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<MarketplaceCategory>('all');
  const [registryUrl, setRegistryUrl] = useState('');
  const [items, setItems] = useState<MarketplaceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installScope, setInstallScope] = useState<ResourceScope>(
    selectedProject ? 'project' : 'global',
  );
  const [directSource, setDirectSource] = useState('');
  const [directKind, setDirectKind] = useState<'plugin' | 'skill'>('plugin');

  useEffect(() => {
    if (!selectedProject && installScope === 'project') {
      setInstallScope('global');
    }
  }, [selectedProject, installScope]);

  const runSearch = useCallback(
    async (q: string, cat: MarketplaceCategory, reg: string) => {
      setLoading(true);
      try {
        const res = await searchMarketplace({
          query: q,
          category: cat,
          registryUrl: reg.trim() || undefined,
        });
        setItems(res.items);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Marketplace search failed', true);
      } finally {
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    void runSearch('', 'all', '');
  }, [runSearch]);

  const isItemInstalled = (item: MarketplaceItem) => {
    if (item.kind === 'plugin') return installedPluginNames.has(item.name);
    if (item.kind === 'skill') return installedSkillNames.has(item.name);
    return installedMcpNames.has(item.name);
  };

  const handleInstallItem = async (item: MarketplaceItem) => {
    setBusyId(item.id);
    try {
      const targetScope: ResourceScope =
        installScope === 'project' && selectedProject ? 'project' : 'global';
      if (item.kind === 'plugin') {
        await installPlugin({
          source: item.source,
          scope: targetScope,
          project: selectedProject,
          name: item.name,
        });
      } else if (item.kind === 'skill') {
        await installSkill({
          source: item.source,
          scope: targetScope,
          project: selectedProject,
          name: item.name,
        });
      } else {
        await addMcp({
          name: item.name,
          transport: item.mcpTransport ?? 'stdio',
          command: item.mcpCommand,
          args: item.mcpArgs,
          url: item.mcpUrl,
          scope: targetScope,
          project: selectedProject,
        });
      }
      await onInstalled();
      onNotify(`${t.toastInstalled}: ${item.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Install failed', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleDirectInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = directSource.trim();
    if (!trimmed) return;
    setBusyId('direct');
    try {
      const targetScope: ResourceScope =
        installScope === 'project' && selectedProject ? 'project' : 'global';
      if (directKind === 'plugin') {
        await installPlugin({
          source: trimmed,
          scope: targetScope,
          project: selectedProject,
        });
      } else {
        await installSkill({
          source: trimmed,
          scope: targetScope,
          project: selectedProject,
        });
      }
      setDirectSource('');
      await onInstalled();
      onNotify(`${t.toastInstalled}: ${trimmed}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Install failed', true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid">
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Store size={14} aria-hidden="true" />
            <h3 className="card-title">{t.marketplaceTitle}</h3>
          </div>
          <div className="segmented-mini" role="group" aria-label={t.globalScope}>
            <button
              type="button"
              className={`pill-btn ${installScope === 'global' ? 'active' : ''}`}
              onClick={() => setInstallScope('global')}
            >
              {t.originGlobal}
            </button>
            <button
              type="button"
              className={`pill-btn ${installScope === 'project' ? 'active' : ''}`}
              disabled={!selectedProject}
              onClick={() => setInstallScope('project')}
            >
              {t.originProject}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, category, registryUrl);
          }}
          style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
        >
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder={t.marketplaceSearchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
            <Search size={12} aria-hidden="true" /> {t.searchBtn}
          </button>
        </form>

        <div className="filter-pills" style={{ marginBottom: 0 }}>
          {(['all', 'plugin', 'skill', 'mcp'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pill-btn ${category === cat ? 'active' : ''}`}
              onClick={() => {
                setCategory(cat);
                void runSearch(query, cat, registryUrl);
              }}
            >
              {cat === 'all'
                ? t.filterAll
                : cat === 'plugin'
                  ? t.tabPlugins
                  : cat === 'skill'
                    ? t.tabSkills
                    : t.tabMcps}
            </button>
          ))}
        </div>

        <form onSubmit={handleDirectInstall} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <select
            className="input"
            style={{ width: 92 }}
            value={directKind}
            onChange={(e) => setDirectKind(e.target.value as 'plugin' | 'skill')}
          >
            <option value="plugin">Plugin</option>
            <option value="skill">Skill</option>
          </select>
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder={t.directInstallPlaceholder}
            value={directSource}
            onChange={(e) => setDirectSource(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm"
            disabled={busyId === 'direct' || !directSource.trim()}
          >
            <Download size={12} aria-hidden="true" /> {t.installBtn}
          </button>
        </form>

        <input
          className="input"
          placeholder={t.registryUrlPlaceholder}
          value={registryUrl}
          onChange={(e) => setRegistryUrl(e.target.value)}
        />
      </div>

      {loading ? (
        <div className="empty">{t.loading}</div>
      ) : items.length === 0 ? (
        <div className="empty">{t.noMarketplaceItems}</div>
      ) : (
        items.map((item) => {
          const installed = isItemInstalled(item);
          return (
            <div key={item.id} className="card">
              <div className="card-header">
                <div style={{ minWidth: 0 }}>
                  <h3 className="card-title">{item.title}</h3>
                  <div className="card-meta">{item.source}</div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${installed ? '' : 'btn-primary'}`}
                  disabled={busyId === item.id}
                  onClick={() => handleInstallItem(item)}
                >
                  <Download size={12} aria-hidden="true" />
                  {busyId === item.id
                    ? '...'
                    : installed
                      ? t.reinstallBtn
                      : t.installBtn}
                </button>
              </div>

              <div className="card-desc">{item.description}</div>

              <div className="badge-row">
                <span className="badge accent">{item.kind.toUpperCase()}</span>
                {installed && <span className="badge success">{t.installed}</span>}
                {typeof item.stars === 'number' && (
                  <span className="badge">
                    <Star size={10} /> {item.stars}
                  </span>
                )}
                {item.tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
