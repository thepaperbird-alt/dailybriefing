import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { MainCategory, SourceConfig } from '../shared/types.ts';
import { formatRelativeTime } from '../lib/formatters.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSourcesChanged: () => void;
  onRefreshAll: () => Promise<void>;
  isRefreshing: boolean;
}

const SECTION_LABELS: Record<string, string> = {
  design: 'Design',
  'films-tv': 'Films & TV',
  games: 'Xbox Game Pass',
  ai: 'Artificial Intelligence (AI)',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  onSourcesChanged,
  onRefreshAll,
  isRefreshing,
}) => {
  const [sources, setSources] = useState<SourceConfig[]>([]);
  const [loading, setLoading] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [error, setError] = useState<string | null>(null);

  // Add custom source form
  const [name, setName] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [category, setCategory] = useState<MainCategory>('design');
  const [adding, setAdding] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);

  const loadSources = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sources');
      if (!res.ok) throw new Error('Failed to load sources.');
      const json = await res.json();
      setSources(json.sources || []);
      setIntervalMinutes(json.refreshIntervalMinutes || 30);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch sources.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadSources();
    }
  }, [open]);

  if (!open) return null;

  const handleToggleSource = async (src: SourceConfig) => {
    try {
      const res = await fetch(`/api/sources/${encodeURIComponent(src.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !src.enabled }),
      });
      if (!res.ok) return;
      setSources((prev) =>
        prev.map((s) => (s.id === src.id ? { ...s, enabled: !s.enabled } : s))
      );
      onSourcesChanged();
    } catch {
      // Ignore transient toggle error
    }
  };

  const handleDeleteCustom = async (src: SourceConfig) => {
    try {
      const res = await fetch(`/api/sources/${encodeURIComponent(src.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return;
      setSources((prev) => prev.filter((s) => s.id !== src.id));
      onSourcesChanged();
    } catch {
      // Ignore
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    setFormMsg(null);
    try {
      const res = await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, feedUrl, category }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFormMsg(json.error || 'Could not add source.');
        return;
      }
      setName('');
      setFeedUrl('');
      setFormMsg('Source added and queued for collection.');
      await loadSources();
      onSourcesChanged();
    } catch {
      setFormMsg('Failed to connect to server.');
    } finally {
      setAdding(false);
    }
  };

  const grouped = ['design', 'films-tv', 'games', 'ai'] as const;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#141413]/35"
      role="dialog"
      aria-modal="true"
      aria-label="Sources and Settings"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-xl bg-[#F7F5EC] h-full border-l border-[#141413]/15 flex flex-col">
        <div className="px-6 py-5 border-b border-[#141413]/12 flex items-center justify-between">
          <div>
            <h2 className="font-serif text-2xl font-bold text-[#141413]">
              Sources &amp; Editorial Settings
            </h2>
            <p className="text-xs text-[#62605A] mt-0.5">
              Free-access publications only · Automatic refresh every {intervalMinutes} min
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="w-9 h-9 flex items-center justify-center text-[#62605A] hover:text-[#141413]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-8">
          {/* Manual Refresh Trigger */}
          <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#141413]/12">
            <div className="text-xs text-[#62605A] leading-relaxed">
              Paywalled and subscriber-only articles are automatically excluded across all feeds.
            </div>
            <button
              type="button"
              onClick={async () => {
                await onRefreshAll();
                await loadSources();
              }}
              disabled={isRefreshing}
              className="px-4 py-2 text-xs font-medium bg-[#141413] text-[#F7F5EC] hover:opacity-85 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              {isRefreshing ? 'Collecting…' : 'Refresh All'}
            </button>
          </div>

          {/* Add Custom RSS Source */}
          <form onSubmit={handleAddSource} className="pb-6 border-b border-[#141413]/12 space-y-3">
            <h3 className="font-serif text-lg font-bold text-[#141413]">
              Add Free RSS / Atom Publication
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Publication name"
                className="h-9 px-3 bg-transparent border border-[#141413]/20 text-xs text-[#141413] placeholder:text-[#8B8880] focus:outline-none focus:border-[#141413]"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MainCategory)}
                className="h-9 px-3 bg-transparent border border-[#141413]/20 text-xs text-[#141413] focus:outline-none focus:border-[#141413]"
              >
                <option value="design">Design</option>
                <option value="films-tv">Films &amp; TV</option>
                <option value="games">Xbox Game Pass</option>
                <option value="ai">Artificial Intelligence (AI)</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                required
                value={feedUrl}
                onChange={(e) => setFeedUrl(e.target.value)}
                placeholder="https://publication.com/feed.xml"
                className="flex-1 h-9 px-3 bg-transparent border border-[#141413]/20 text-xs text-[#141413] placeholder:text-[#8B8880] focus:outline-none focus:border-[#141413]"
              />
              <button
                type="submit"
                disabled={adding}
                className="h-9 px-4 text-xs font-medium border border-[#141413] text-[#141413] hover:bg-[#141413] hover:text-[#F7F5EC] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Feed
              </button>
            </div>
            {formMsg && <p className="text-xs text-[#62605A]">{formMsg}</p>}
          </form>

          {/* Source Directory by Section */}
          {error && <p className="text-xs text-[#9A3412]">{error}</p>}
          {loading ? (
            <p className="text-xs text-[#62605A]">Loading publications…</p>
          ) : (
            grouped.map((cat) => {
              const items = sources.filter((s) => s.category === cat);
              if (items.length === 0) return null;

              return (
                <div key={cat} className="space-y-2">
                  <h3 className="text-xs uppercase tracking-[0.08em] font-semibold text-[#62605A] border-b border-[#141413]/12 pb-2">
                    {SECTION_LABELS[cat]}
                  </h3>
                  <ul className="divide-y divide-[#141413]/8">
                    {items.map((src) => (
                      <li
                        key={src.id}
                        className="py-3 flex items-start justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#141413]">
                              {src.name}
                            </span>
                            {src.accessPolicy === 'mixed-free-only' && (
                              <span className="text-[11px] text-[#62605A]">
                                · Free articles only
                              </span>
                            )}
                            {src.accessPolicy === 'restricted' && (
                              <span className="text-[11px] text-[#9A3412]">
                                · Direct portal link
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#62605A] mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span className="font-mono tabular-nums">
                              {src.itemCount} items
                            </span>
                            {src.lastFetchedAt && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  Checked {formatRelativeTime(src.lastFetchedAt)}
                                </span>
                              </>
                            )}
                            {src.lastStatus === 'error' && src.lastError && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#9A3412]">{src.lastError}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {src.isCustom && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCustom(src)}
                              aria-label={`Remove ${src.name}`}
                              className="p-1.5 text-[#8B8880] hover:text-[#9A3412]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {src.feedType !== 'portal-restricted' && (
                            <button
                              type="button"
                              onClick={() => handleToggleSource(src)}
                              className={`px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                                src.enabled
                                  ? 'border-[#141413] bg-[#141413] text-[#F7F5EC]'
                                  : 'border-[#141413]/25 text-[#62605A] hover:border-[#141413]'
                              }`}
                            >
                              {src.enabled ? 'Active' : 'Paused'}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
