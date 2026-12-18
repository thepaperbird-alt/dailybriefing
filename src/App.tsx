import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Bookmark, RefreshCw } from 'lucide-react';
import type {
  Article,
  FeedSummaryResponse,
  SourceConfig,
} from './shared/types.ts';
import { MobileBottomNav, TopNav, type NavSection } from './components/TopNav.tsx';
import { FrontPageGrid } from './components/FrontPageGrid.tsx';
import { FilmsSection } from './components/FilmsSection.tsx';
import { GamePassSection } from './components/GamePassSection.tsx';
import { AustraliaSection, type AustraliaTab } from './components/AustraliaSection.tsx';
import { ReadingListDrawer } from './components/ReadingListDrawer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { formatCategoryLabel, formatRelativeTime, safeHref } from './lib/formatters.ts';

interface SubTabOption {
  id: string;
  label: string;
}

const SECTION_HEADINGS: Record<NavSection, string> = {
  all: 'Daily Brief',
  design: 'Design',
  'films-tv': 'Films & TV',
  games: 'Xbox Game Pass',
  ai: 'Artificial Intelligence',
  australia: 'Australia & Perth',
};

const SUB_TABS: Record<NavSection, SubTabOption[]> = {
  all: [],
  design: [
    { id: 'all', label: 'All Design' },
    { id: 'graphic-design', label: 'Graphic Design' },
    { id: 'ui-ux', label: 'UI / UX' },
    { id: 'creative-tech', label: 'Creative Technology' },
  ],
  'films-tv': [
    { id: 'all', label: 'All' },
    { id: 'film', label: 'Film' },
    { id: 'tv', label: 'TV' },
  ],
  games: [
    { id: 'all', label: 'All Game Pass' },
    { id: 'coming', label: 'Coming Soon' },
    { id: 'leaving', label: 'Leaving Soon' },
    { id: 'recent', label: 'Recently Added' },
  ],
  ai: [
    { id: 'all', label: 'All AI' },
    { id: 'models-research', label: 'Models & Research' },
    { id: 'products-tools', label: 'Products & Tools' },
    { id: 'industry-policy', label: 'Industry & Policy' },
  ],
  australia: [
    { id: 'all', label: 'Overview' },
    { id: 'perth-wa', label: 'Perth & WA' },
    { id: 'national', label: 'Australia National' },
    { id: 'rentals', label: 'Perth Rentals' },
  ],
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('all');
  const [subcategory, setSubcategory] = useState<string>('all');
  const [sort, setSort] = useState<'relevant' | 'latest'>('relevant');
  const [dateRange, setDateRange] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [articles, setArticles] = useState<Article[]>([]);
  const [total, setTotal] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sources, setSources] = useState<SourceConfig[]>([]);
  const [bookmarks, setBookmarks] = useState<Article[]>([]);
  const [recentArticles, setRecentArticles] = useState<Article[]>([]);
  const [readingListOpen, setReadingListOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 260);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Reset sub-filters when switching top sections
  const handleSelectSection = (section: NavSection) => {
    setActiveSection(section);
    setSubcategory('all');
    setSourceFilter('all');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const fetchArticles = useCallback(async () => {
    // Rentals tab manages its own endpoint
    if (activeSection === 'australia' && subcategory === 'rentals') {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('category', activeSection);
      if (subcategory !== 'all' && subcategory !== 'rentals') {
        params.set('subcategory', subcategory);
      }
      params.set('sort', sort);
      params.set('dateRange', dateRange);
      if (sourceFilter !== 'all') params.set('sourceId', sourceFilter);
      if (debouncedSearch) params.set('search', debouncedSearch);
      params.set('limit', '60');

      const res = await fetch(`/api/articles?${params.toString()}`);
      if (!res.ok) throw new Error('Unable to load curated articles.');
      const data: FeedSummaryResponse = await res.json();

      setArticles(data.articles);
      setTotal(data.total);
      setLastUpdatedAt(data.lastUpdatedAt);
      setIsRefreshing(data.isRefreshing);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load feed.');
    } finally {
      setLoading(false);
    }
  }, [activeSection, subcategory, sort, dateRange, sourceFilter, debouncedSearch]);

  const fetchUserLists = useCallback(async () => {
    try {
      const [bmRes, recRes, srcRes] = await Promise.all([
        fetch('/api/bookmarks'),
        fetch('/api/recent'),
        fetch('/api/sources'),
      ]);
      if (bmRes.ok) {
        const bmJson = await bmRes.json();
        setBookmarks(bmJson.articles || []);
      }
      if (recRes.ok) {
        const recJson = await recRes.json();
        setRecentArticles(recJson.articles || []);
      }
      if (srcRes.ok) {
        const srcJson = await srcRes.json();
        setSources(srcJson.sources || []);
      }
    } catch {
      // Non-blocking secondary fetches
    }
  }, []);

  useEffect(() => {
    void fetchArticles();
  }, [fetchArticles]);

  useEffect(() => {
    void fetchUserLists();
  }, [fetchUserLists]);

  // If the server is completing its very first live RSS collection on cold boot,
  // poll gently every 3.5 seconds until articles arrive.
  useEffect(() => {
    if (!isRefreshing && articles.length > 0) return;
    if (!isRefreshing && lastUpdatedAt) return;

    const timer = setInterval(() => {
      void fetchArticles();
    }, 3500);
    return () => clearInterval(timer);
  }, [isRefreshing, articles.length, lastUpdatedAt, fetchArticles]);

  const handleRefresh = async (targetCategory?: string) => {
    setIsRefreshing(true);
    try {
      await fetch('/api/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: targetCategory || 'all' }),
      });
      await Promise.all([fetchArticles(), fetchUserLists()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleToggleBookmark = async (articleId: number) => {
    try {
      const res = await fetch(`/api/bookmarks/${articleId}`, { method: 'POST' });
      if (!res.ok) return;
      const { isBookmarked } = await res.json();

      setArticles((prev) =>
        prev.map((a) => (a.id === articleId ? { ...a, isBookmarked } : a))
      );
      await fetchUserLists();
    } catch {
      // Ignore transient failure
    }
  };

  const handleRecordView = async (articleId: number) => {
    try {
      await fetch(`/api/recent/${articleId}`, { method: 'POST' });
      void fetchUserLists();
    } catch {
      // Non-blocking
    }
  };

  const availableSourcesForSection = useMemo(() => {
    return sources.filter((s) => {
      if (!s.enabled || s.category === 'rentals' || s.category === 'australia') return false;
      if (activeSection === 'all') return true;
      if (s.feedType === 'personal-blog' && ['design', 'films-tv', 'ai'].includes(activeSection)) {
        return true;
      }
      return s.category === activeSection;
    });
  }, [sources, activeSection]);

  const subTabs = SUB_TABS[activeSection];
  const isRentalsOnly = activeSection === 'australia' && subcategory === 'rentals';

  return (
    <div className="min-h-screen bg-[#F7F5EC] text-[#141413] paper-grain flex flex-col">
      <TopNav
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        bookmarkCount={bookmarks.length}
        onOpenReadingList={() => setReadingListOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRefresh={() => void handleRefresh('all')}
        isRefreshing={isRefreshing}
      />

      <main
        className={`flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pb-16 ${
          activeSection === 'all' ? 'pt-5 sm:pt-7' : 'pt-7 sm:pt-10'
        }`}
      >
        {/* Centered Broadsheet Heading (omitted on Daily Brief so news starts immediately) */}
        {activeSection !== 'all' && (
          <div className="flex flex-col items-center text-center mb-7">
            <h1 className="font-serif text-[28px] sm:text-[34px] font-bold tracking-[-0.01em] text-[#141413]">
              {SECTION_HEADINGS[activeSection]}
            </h1>
            <div className="w-28 h-[2px] bg-[#141413] mt-2" aria-hidden="true" />
          </div>
        )}

        {/* Quiet Editorial Sub-Navigation & Utility Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 mb-6 sm:mb-8 border-b border-[#141413]/12">
          {/* Left: Sub-section tabs (or search indicator on All) */}
          {(subTabs.length > 0 || debouncedSearch) && (
            <div className="flex items-center gap-6 overflow-x-auto">
              {subTabs.length > 0 ? (
                subTabs.map((tab) => {
                  const active = subcategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSubcategory(tab.id)}
                      className={`py-1 text-xs sm:text-[13px] whitespace-nowrap shrink-0 border-b transition-colors ${
                        active
                          ? 'border-[#141413] text-[#141413] font-semibold'
                          : 'border-transparent text-[#62605A] hover:text-[#141413]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })
              ) : (
                <div className="text-xs text-[#62605A] whitespace-nowrap">
                  Search results for “{debouncedSearch}” ({total})
                </div>
              )}
            </div>
          )}
          {subTabs.length === 0 && !debouncedSearch && (
            <div className="hidden sm:block text-xs text-[#62605A] whitespace-nowrap">
              Key dispatches across Design, Films & TV, Xbox Game Pass & AI
            </div>
          )}

          {/* Right: Sort, Date Range, Source Filter, Updated Timestamp */}
          {!isRentalsOnly && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#62605A]">
              <div className="inline-flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSort('relevant')}
                  className={`whitespace-nowrap transition-colors ${
                    sort === 'relevant'
                      ? 'text-[#141413] font-semibold underline underline-offset-4'
                      : 'text-[#62605A] hover:text-[#141413]'
                  }`}
                >
                  Most Relevant
                </button>
                <span className="text-[#141413]/20" aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setSort('latest')}
                  className={`whitespace-nowrap transition-colors ${
                    sort === 'latest'
                      ? 'text-[#141413] font-semibold underline underline-offset-4'
                      : 'text-[#62605A] hover:text-[#141413]'
                  }`}
                >
                  Latest
                </button>
              </div>

              <span className="hidden sm:inline text-[#141413]/20" aria-hidden="true">|</span>

              <select
                aria-label="Filter by date"
                value={dateRange}
                onChange={(e) =>
                  setDateRange(e.target.value as 'all' | 'today' | 'week' | 'month')
                }
                className="bg-transparent text-xs text-[#141413] focus:outline-none cursor-pointer"
              >
                <option value="all">Any date</option>
                <option value="today">Past 24 hours</option>
                <option value="week">Past 7 days</option>
                <option value="month">Past 30 days</option>
              </select>

              <select
                aria-label="Filter by publication"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="bg-transparent text-xs text-[#141413] max-w-[165px] focus:outline-none cursor-pointer"
              >
                <option value="all">All publications</option>
                {availableSourcesForSection.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              {lastUpdatedAt && (
                <span className="hidden sm:inline text-[11px] text-[#8B8880] font-mono tabular-nums whitespace-nowrap">
                  Updated {formatRelativeTime(lastUpdatedAt)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Error State */}
        {error && !isRentalsOnly && (
          <div className="py-6 px-5 border border-[#141413]/15 mb-8 flex items-center justify-between gap-4">
            <p className="text-sm text-[#9A3412]">{error}</p>
            <button
              type="button"
              onClick={() => void fetchArticles()}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#141413] text-[#F7F5EC]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Main Section Content */}
        {isRentalsOnly ? (
          <AustraliaSection
            activeTab="rentals"
            articles={articles}
            onToggleBookmark={handleToggleBookmark}
            onRecordView={handleRecordView}
            onRefreshRentals={() => handleRefresh('rentals')}
            isRefreshing={isRefreshing}
          />
        ) : loading && articles.length === 0 ? (
          /* Editorial Loading Skeleton */
          <div className="space-y-4">
            {isRefreshing && (
              <p className="text-center text-xs text-[#62605A] mb-6">
                Collecting live editions from free RSS feeds and public sources…
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[23%_33%_22%_22%] gap-8 animate-pulse">
              <div className="space-y-4">
                <div className="h-7 bg-[#EAE7DC] w-5/6" />
                <div className="h-7 bg-[#EAE7DC] w-4/6" />
                <div className="h-20 bg-[#EAE7DC] w-full" />
                <div className="h-px bg-[#141413]/10 my-4" />
                <div className="h-6 bg-[#EAE7DC] w-3/4" />
              </div>
              <div className="space-y-4">
                <div className="aspect-[16/10] bg-[#EAE7DC]" />
                <div className="h-8 bg-[#EAE7DC] w-5/6" />
                <div className="h-24 bg-[#EAE7DC] w-full" />
              </div>
              <div className="space-y-6">
                <div className="space-y-3">
                  <div className="aspect-[16/10] bg-[#EAE7DC]" />
                  <div className="h-5 bg-[#EAE7DC] w-5/6" />
                </div>
                <div className="space-y-3">
                  <div className="aspect-[16/10] bg-[#EAE7DC]" />
                  <div className="h-5 bg-[#EAE7DC] w-4/6" />
                </div>
              </div>
              <div className="space-y-4">
                <div className="h-6 bg-[#EAE7DC] w-4/5" />
                <div className="h-16 bg-[#EAE7DC] w-full" />
                <div className="h-px bg-[#141413]/10 my-4" />
                <div className="h-6 bg-[#EAE7DC] w-5/6" />
                <div className="h-16 bg-[#EAE7DC] w-full" />
              </div>
            </div>
          </div>
        ) : articles.length === 0 ? (
          /* Meaningful Empty State */
          <div className="py-16 text-center border border-[#141413]/12 px-6">
            <h2 className="font-serif text-2xl font-bold text-[#141413]">
              {isRefreshing
                ? 'Gathering today’s live dispatches…'
                : 'No matching stories in this view'}
            </h2>
            <p className="mt-2 text-xs sm:text-sm text-[#62605A] max-w-md mx-auto leading-relaxed">
              {isRefreshing
                ? 'We are fetching verified free-access articles from your configured publications. They will appear automatically in a moment.'
                : 'Try broadening your date range, clearing the search query, or refreshing the live feeds.'}
            </p>
            <div className="mt-6 flex items-center justify-center gap-3">
              {(debouncedSearch || sourceFilter !== 'all' || dateRange !== 'all' || subcategory !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSourceFilter('all');
                    setDateRange('all');
                    setSubcategory('all');
                  }}
                  className="px-4 py-2 text-xs font-medium border border-[#141413] text-[#141413] hover:bg-[#141413] hover:text-[#F7F5EC] transition-colors"
                >
                  Clear Filters
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleRefresh(activeSection)}
                disabled={isRefreshing}
                className="px-4 py-2 text-xs font-medium bg-[#141413] text-[#F7F5EC] hover:opacity-85 disabled:opacity-50 inline-flex items-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                Refresh Sources
              </button>
            </div>
          </div>
        ) : activeSection === 'films-tv' ? (
          <FilmsSection
            articles={articles}
            onToggleBookmark={handleToggleBookmark}
            onRecordView={handleRecordView}
          />
        ) : activeSection === 'games' ? (
          <GamePassSection
            articles={articles}
            onToggleBookmark={handleToggleBookmark}
            onRecordView={handleRecordView}
          />
        ) : activeSection === 'australia' ? (
          <AustraliaSection
            activeTab={subcategory as AustraliaTab}
            articles={articles}
            onToggleBookmark={handleToggleBookmark}
            onRecordView={handleRecordView}
            onRefreshRentals={() => handleRefresh('rentals')}
            isRefreshing={isRefreshing}
          />
        ) : (
          <FrontPageGrid
            articles={articles}
            onToggleBookmark={handleToggleBookmark}
            onRecordView={handleRecordView}
            showCategoryKicker={activeSection === 'all'}
          />
        )}

        {/* Inline "Your Reading List" Section when user has saved articles */}
        {bookmarks.length > 0 && (
          <section
            aria-label="Your Reading List"
            className="mt-14 pt-8 border-t-2 border-[#141413]"
          >
            <div className="flex items-baseline justify-between mb-5">
              <div>
                <h2 className="font-serif text-xl font-bold text-[#141413]">
                  Your Reading List
                </h2>
                <p className="text-xs text-[#62605A] mt-0.5">
                  Saved for calm reading across sessions
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReadingListOpen(true)}
                className="text-xs font-medium text-[#141413] hover:underline"
              >
                View all ({bookmarks.length})
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {bookmarks.slice(0, 4).map((item) => (
                <article
                  key={item.id}
                  className="pb-4 border-b border-[#141413]/10 flex flex-col justify-between"
                >
                  <div>
                    <div className="text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
                      {formatCategoryLabel(item.category)} · {item.sourceName}
                    </div>
                    <a
                      href={safeHref(item.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleRecordView(item.id)}
                      className="font-serif text-[16px] leading-[1.3] font-bold text-[#141413] hover:opacity-75 transition-opacity"
                    >
                      {item.title}
                    </a>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-[#62605A]">
                    <a
                      href={safeHref(item.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleRecordView(item.id)}
                      className="inline-flex items-center gap-1 text-[#141413] hover:underline"
                    >
                      Read
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleToggleBookmark(item.id)}
                      aria-label="Remove bookmark"
                      className="text-[#141413] hover:opacity-65"
                    >
                      <Bookmark className="w-3.5 h-3.5" fill="currentColor" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Quiet Editorial Colophon Footer */}
      <footer className="border-t border-[#141413]/12 bg-[#F7F5EC] pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#62605A]">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1">
            <span className="font-serif font-bold tracking-[0.04em] text-[#141413]">
              Daily Briefcase
            </span>
            <span aria-hidden="true">·</span>
            <span>Mahesh Ravi</span>
            <span aria-hidden="true">·</span>
            <span>Curated from publicly accessible, free-to-read sources.</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setReadingListOpen(true)}
              className="hover:text-[#141413] transition-colors"
            >
              Reading List
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hover:text-[#141413] transition-colors"
            >
              Manage Sources
            </button>
          </div>
        </div>
      </footer>

      <MobileBottomNav
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
      />

      <ReadingListDrawer
        open={readingListOpen}
        onClose={() => setReadingListOpen(false)}
        bookmarks={bookmarks}
        recentArticles={recentArticles}
        onToggleBookmark={handleToggleBookmark}
        onRecordView={handleRecordView}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSourcesChanged={() => {
          void fetchArticles();
          void fetchUserLists();
        }}
        onRefreshAll={() => handleRefresh('all')}
        isRefreshing={isRefreshing}
      />
    </div>
  );
}
