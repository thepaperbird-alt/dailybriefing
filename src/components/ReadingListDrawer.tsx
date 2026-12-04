import React, { useState } from 'react';
import { ArrowUpRight, Bookmark, Clock, X } from 'lucide-react';
import type { Article } from '../shared/types.ts';
import {
  formatCategoryLabel,
  formatRelativeTime,
  safeHref,
} from '../lib/formatters.ts';

interface ReadingListDrawerProps {
  open: boolean;
  onClose: () => void;
  bookmarks: Article[];
  recentArticles: Article[];
  onToggleBookmark: (articleId: number) => void;
  onRecordView: (articleId: number) => void;
}

export const ReadingListDrawer: React.FC<ReadingListDrawerProps> = ({
  open,
  onClose,
  bookmarks,
  recentArticles,
  onToggleBookmark,
  onRecordView,
}) => {
  const [tab, setTab] = useState<'saved' | 'recent'>('saved');

  if (!open) return null;

  const list = tab === 'saved' ? bookmarks : recentArticles;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#141413]/35"
      role="dialog"
      aria-modal="true"
      aria-label="Your Reading List"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-md bg-[#F7F5EC] h-full border-l border-[#141413]/15 flex flex-col">
        <div className="px-6 py-5 border-b border-[#141413]/12 flex items-center justify-between">
          <div>
            <h2 className="font-serif text-2xl font-bold text-[#141413]">
              Your Reading List
            </h2>
            <p className="text-xs text-[#62605A] mt-0.5">
              Saved stories and recently read dispatches
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Reading List"
            className="w-9 h-9 flex items-center justify-center text-[#62605A] hover:text-[#141413]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean Typographic Tabs */}
        <div className="px-6 border-b border-[#141413]/10 flex items-center gap-6">
          <button
            type="button"
            onClick={() => setTab('saved')}
            className={`py-3 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'saved'
                ? 'border-[#141413] text-[#141413] font-semibold'
                : 'border-transparent text-[#62605A] hover:text-[#141413]'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            Saved ({bookmarks.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('recent')}
            className={`py-3 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'recent'
                ? 'border-[#141413] text-[#141413] font-semibold'
                : 'border-transparent text-[#62605A] hover:text-[#141413]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Recently Viewed ({recentArticles.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {list.length === 0 ? (
            <div className="py-16 text-center">
              <p className="font-serif text-lg text-[#141413]">
                {tab === 'saved' ? 'Your reading list is empty' : 'No recently viewed stories yet'}
              </p>
              <p className="text-xs text-[#62605A] mt-2 max-w-xs mx-auto leading-relaxed">
                {tab === 'saved'
                  ? 'Bookmark any headline across Design, Films & TV, Game Pass, or Australia to save it for later reading.'
                  : 'Articles you open from the broadsheet will appear here for quick reference.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#141413]/10">
              {list.map((item) => (
                <li key={item.id} className="py-4 first:pt-1 group">
                  <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
                    <span>
                      {formatCategoryLabel(item.category)} · {item.sourceName}
                    </span>
                    <span className="tabular-nums">
                      {formatRelativeTime(tab === 'recent' ? item.viewedAt || item.publishedAt : item.publishedAt)}
                    </span>
                  </div>

                  <a
                    href={safeHref(item.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onRecordView(item.id)}
                    className="block font-serif text-[17px] leading-[1.3] font-bold text-[#141413] group-hover:opacity-75 transition-opacity"
                  >
                    {item.title}
                  </a>

                  <div className="mt-2.5 flex items-center justify-between text-xs">
                    <a
                      href={safeHref(item.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => onRecordView(item.id)}
                      className="inline-flex items-center gap-1 text-[#141413] font-medium hover:underline"
                    >
                      Open original
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(item.id)}
                      className="text-[#62605A] hover:text-[#141413] text-xs"
                    >
                      {item.isBookmarked ? 'Remove' : 'Save'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
};
