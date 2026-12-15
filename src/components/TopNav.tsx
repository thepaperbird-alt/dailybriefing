import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Cpu,
  Film,
  Gamepad2,
  Newspaper,
  PenTool,
  RefreshCw,
  Search,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { MainCategory } from '../shared/types.ts';

export type NavSection = 'all' | MainCategory;

interface TopNavProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  bookmarkCount: number;
  onOpenReadingList: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  isRefreshing: boolean;
}

interface NavItem {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'all', label: 'Daily Brief', shortLabel: 'Brief', icon: Newspaper },
  { id: 'design', label: 'Design', shortLabel: 'Design', icon: PenTool },
  { id: 'films-tv', label: 'Films & TV', shortLabel: 'Films', icon: Film },
  { id: 'games', label: 'Games', shortLabel: 'Games', icon: Gamepad2 },
  { id: 'ai', label: 'AI', shortLabel: 'AI', icon: Cpu },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeSection,
  onSelectSection,
  searchQuery,
  onSearchChange,
  bookmarkCount,
  onOpenReadingList,
  onOpenSettings,
  onRefresh,
  isRefreshing,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen]);

  const dateLabel = new Intl.DateTimeFormat('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(now);

  const timeLabel = new Intl.DateTimeFormat('en-AU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  const utilityActions = (compact: boolean) => (
    <div className={`flex items-center shrink-0 ${compact ? 'gap-0' : 'gap-1.5'}`}>
      <button
        type="button"
        onClick={() => setSearchOpen((v) => !v)}
        aria-label="Search articles"
        title="Search articles (/)"
        className={`${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#141413] ${
          searchOpen || searchQuery
            ? 'text-[#141413] bg-[#EFECE1]'
            : 'text-[#62605A] hover:text-[#141413]'
        }`}
      >
        <Search className="w-[17px] h-[17px]" strokeWidth={1.75} />
      </button>

      <button
        type="button"
        onClick={onOpenReadingList}
        aria-label="Open Your Reading List"
        title="Your Reading List"
        className={`${
          compact ? 'h-8 px-1.5' : 'h-9 px-2'
        } flex items-center gap-1 text-[#62605A] hover:text-[#141413] transition-colors focus-visible:outline-2 focus-visible:outline-[#141413]`}
      >
        <Bookmark className="w-[17px] h-[17px]" strokeWidth={1.75} />
        {bookmarkCount > 0 && (
          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-[#141413] font-medium">
            {bookmarkCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={onRefresh}
        disabled={isRefreshing}
        aria-label="Refresh feeds"
        title="Refresh all sources"
        className={`${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } flex items-center justify-center text-[#62605A] hover:text-[#141413] disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-[#141413]`}
      >
        <RefreshCw
          className={`w-[16px] h-[16px] ${isRefreshing ? 'animate-spin text-[#141413]' : ''}`}
          strokeWidth={1.75}
        />
      </button>

      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Manage sources and settings"
        title="Sources & Settings"
        className={`${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } flex items-center justify-center text-[#62605A] hover:text-[#141413] transition-colors focus-visible:outline-2 focus-visible:outline-[#141413]`}
      >
        <Settings className="w-[17px] h-[17px]" strokeWidth={1.75} />
      </button>
    </div>
  );

  return (
    <header className="bg-[#F7F5EC]/95 backdrop-blur-sm border-b border-[#141413]/12">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10">
        {/* Mobile Masthead (< md): Title + Actions on Row 1, Mahesh Ravi + Date/Time on Row 2 */}
        <div className="md:hidden">
          <div className="pt-3.5 pb-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectSection('all')}
              className="flex items-center gap-2 text-left group focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#141413] min-w-0"
            >
              <img
                src="/assets/aistudio/365e35f3-0e50-40dc-b242-d2e175f50e0a_c20dcbd1.webp"
                alt="Daily Briefcase"
                width={28}
                height={28}
                className="w-7 h-7 object-contain shrink-0 mix-blend-multiply select-none"
              />
              <span className="font-serif text-[20px] leading-none font-bold tracking-[0.03em] text-[#141413] truncate">
                Daily Briefcase
              </span>
            </button>

            {utilityActions(true)}
          </div>

          <div className="py-2 border-t border-[#141413]/10 flex items-baseline justify-between gap-3">
            <span className="text-[11px] font-sans font-normal tracking-[0.03em] text-[#62605A] whitespace-nowrap">
              Mahesh Ravi
            </span>
            <time
              dateTime={now.toISOString()}
              className="text-[11px] text-[#62605A] font-sans tabular-nums whitespace-nowrap shrink-0"
            >
              {dateLabel} · {timeLabel}
            </time>
          </div>
        </div>

        {/* Desktop & Tablet Masthead (md+): Icon + Title + Mahesh Ravi aligned on baseline with Date & Time */}
        <div className="hidden md:block">
          <div className="pt-4 pb-3 flex items-baseline justify-between gap-4 border-b border-[#141413]/10">
            <button
              type="button"
              onClick={() => onSelectSection('all')}
              className="flex items-baseline gap-3 text-left group focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#141413] min-w-0"
            >
              <img
                src="/assets/aistudio/365e35f3-0e50-40dc-b242-d2e175f50e0a_c20dcbd1.webp"
                alt="Daily Briefcase"
                width={36}
                height={36}
                className="w-9 h-9 object-contain shrink-0 self-center translate-y-[1px] mix-blend-multiply select-none"
              />
              <span className="font-serif text-[28px] leading-none font-bold tracking-[0.04em] text-[#141413] whitespace-nowrap">
                Daily Briefcase
              </span>
              <span className="text-xs font-sans font-normal tracking-[0.03em] text-[#62605A] whitespace-nowrap">
                Mahesh Ravi
              </span>
            </button>

            <time
              dateTime={now.toISOString()}
              className="text-xs text-[#62605A] font-sans tabular-nums whitespace-nowrap shrink-0"
            >
              {dateLabel} · {timeLabel}
            </time>
          </div>

          {/* Desktop Navigation & Utilities Bar */}
          <div className="h-11 flex items-center justify-between gap-4">
            <nav
              aria-label="Primary sections"
              className="flex items-center gap-7 overflow-x-auto"
            >
              {NAV_ITEMS.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSection(item.id)}
                    className={`py-2 text-sm whitespace-nowrap shrink-0 transition-colors border-b-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] ${
                      active
                        ? 'border-[#141413] text-[#141413] font-semibold'
                        : 'border-transparent text-[#62605A] hover:text-[#141413] font-medium'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {utilityActions(false)}
          </div>
        </div>

        {/* Expandable Editorial Search Bar */}
        {(searchOpen || searchQuery.length > 0) && (
          <div className="py-3 border-t border-[#141413]/10 flex items-center gap-3">
            <Search className="w-4 h-4 text-[#8B8880] shrink-0" strokeWidth={1.75} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search headlines, publications, critics, topics…"
              autoFocus={searchOpen}
              className="w-full bg-transparent text-sm text-[#141413] placeholder:text-[#8B8880] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="text-xs text-[#62605A] hover:text-[#141413] whitespace-nowrap px-2 py-1"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                setSearchOpen(false);
              }}
              aria-label="Close search"
              className="w-8 h-8 flex items-center justify-center text-[#62605A] hover:text-[#141413]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

interface MobileBottomNavProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeSection,
  onSelectSection,
}) => {
  return (
    <nav
      aria-label="Mobile sections"
      className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-[#F7F5EC]/95 backdrop-blur-sm border-t border-[#141413]/15 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-14 max-w-[640px] mx-auto">
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`-mt-px border-t-2 flex flex-col items-center justify-center gap-1 transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#141413] ${
                active
                  ? 'border-[#141413] text-[#141413]'
                  : 'border-transparent text-[#62605A] hover:text-[#141413]'
              }`}
            >
              <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2 : 1.6} />
              <span
                className={`text-[10px] leading-none tracking-[0.02em] ${
                  active ? 'font-semibold' : 'font-medium'
                }`}
              >
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
