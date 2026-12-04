import React from 'react';
import { ArrowUpRight, Bookmark } from 'lucide-react';
import type { Article } from '../shared/types.ts';
import {
  formatRelativeTime,
  renderHighlightedHeadline,
  safeHref,
} from '../lib/formatters.ts';
import { EditorialImage } from './EditorialImage.tsx';

interface GamePassSectionProps {
  articles: Article[];
  onToggleBookmark: (articleId: number) => void;
  onRecordView: (articleId: number) => void;
}

export const GamePassSection: React.FC<GamePassSectionProps> = ({
  articles,
  onToggleBookmark,
  onRecordView,
}) => {
  if (articles.length === 0) return null;

  // Authoritative Xbox Wire items first, confirmed before rumours
  const sortGroup = (items: Article[]) =>
    [...items].sort((a, b) => {
      const aConf = a.metadata.confirmationStatus === 'rumour' ? 0 : 1;
      const bConf = b.metadata.confirmationStatus === 'rumour' ? 0 : 1;
      if (aConf !== bConf) return bConf - aConf;
      const aWire = a.sourceId === 'xbox-wire-gamepass' ? 1 : 0;
      const bWire = b.sourceId === 'xbox-wire-gamepass' ? 1 : 0;
      if (aWire !== bWire) return bWire - aWire;
      return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    });

  const coming = sortGroup(articles.filter((a) => a.subcategory === 'coming'));
  const leaving = sortGroup(articles.filter((a) => a.subcategory === 'leaving'));
  const recent = sortGroup(articles.filter((a) => a.subcategory === 'recent'));

  const renderLedgerGroup = (
    heading: string,
    subtitle: string,
    items: Article[],
    highlightTone: 'peach' | 'yellow' | 'mist'
  ) => {
    if (items.length === 0) return null;

    return (
      <section className="pb-10 border-b border-[#141413]/12 last:border-b-0">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 mb-6 border-b border-[#141413]/15">
          <div>
            <h2 className="font-serif text-2xl font-bold text-[#141413]">{heading}</h2>
            <p className="text-xs text-[#62605A] mt-1">{subtitle}</p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#62605A]">
            {items.length} {items.length === 1 ? 'dispatch' : 'dispatches'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-9">
          {items.map((item) => {
            const isRumour = item.metadata.confirmationStatus === 'rumour';
            const platforms = item.metadata.platforms?.join(' · ') || 'Xbox & PC';
            const tiers = item.metadata.tiers?.join(', ');

            return (
              <article
                key={item.id}
                className="group flex flex-col justify-between pb-6 border-b border-[#141413]/10"
              >
                <div>
                  <a
                    href={safeHref(item.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onRecordView(item.id)}
                    className="block mb-3.5"
                  >
                    <EditorialImage
                      src={item.imageUrl}
                      alt={item.title}
                      sourceName={item.sourceName}
                      aspectClass="aspect-[16/9]"
                    />
                  </a>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] uppercase tracking-[0.06em] mb-2">
                    <span
                      className={
                        isRumour
                          ? 'font-semibold text-[#9A3412]'
                          : 'font-semibold text-[#141413]'
                      }
                    >
                      {isRumour ? 'Rumour / Speculation' : 'Confirmed'}
                    </span>
                    <span className="text-[#8B8880]" aria-hidden="true">·</span>
                    <span className="text-[#62605A]">{item.sourceName}</span>
                    {item.metadata.eventDate && (
                      <>
                        <span className="text-[#8B8880]" aria-hidden="true">·</span>
                        <span className="font-mono text-[#141413] tabular-nums">
                          {item.metadata.eventDate}
                        </span>
                      </>
                    )}
                  </div>

                  <a
                    href={safeHref(item.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onRecordView(item.id)}
                    className="block"
                  >
                    <h3 className="font-serif text-[19px] leading-[1.26] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                      {renderHighlightedHeadline(
                        item.title,
                        item.metadata.highlightPhrase,
                        highlightTone
                      )}
                    </h3>
                  </a>

                  <p className="mt-2.5 text-[13.5px] leading-[1.6] text-[#55534D] line-clamp-3">
                    {item.summary}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[#141413]/8 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#62605A]">
                    <span className="font-medium text-[#141413]">{platforms}</span>
                    {tiers && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Tier: {tiers}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs text-[#8B8880]">
                    <span className="tabular-nums">{formatRelativeTime(item.publishedAt)}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(item.id)}
                        aria-label="Save Game Pass item"
                        className="text-[#8B8880] hover:text-[#141413] p-1"
                      >
                        <Bookmark
                          className="w-3.5 h-3.5"
                          fill={item.isBookmarked ? 'currentColor' : 'none'}
                        />
                      </button>
                      <a
                        href={safeHref(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => onRecordView(item.id)}
                        className="inline-flex items-center gap-1 text-[#141413] font-medium hover:underline"
                      >
                        Source
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-10">
      <div className="text-xs text-[#62605A] border-b border-[#141413]/10 pb-4 flex flex-wrap items-center justify-between gap-2">
        <span>
          Exclusively Xbox Game Pass coverage. Official announcements from{' '}
          <strong className="text-[#141413] font-semibold">Xbox Wire</strong> are prioritized and
          distinguished from unconfirmed rumours.
        </span>
        <span className="font-mono text-[11px] text-[#8B8880]">
          Xbox Wire · Pure Xbox
        </span>
      </div>

      {renderLedgerGroup(
        'Coming to Game Pass',
        'Newly announced additions, day-one launches, and upcoming library waves.',
        coming,
        'yellow'
      )}
      {renderLedgerGroup(
        'Leaving Game Pass',
        'Titles scheduled to depart the catalogue — last opportunity to play.',
        leaving,
        'peach'
      )}
      {renderLedgerGroup(
        'Recently Added',
        'Games that have just arrived in the Game Pass library.',
        recent,
        'mist'
      )}
    </div>
  );
};
