import React from 'react';
import { ArrowUpRight, Bookmark } from 'lucide-react';
import type { Article } from '../shared/types.ts';
import {
  formatRelativeTime,
  formatShortDate,
  formatSubcategoryLabel,
  renderHighlightedHeadline,
  safeHref,
} from '../lib/formatters.ts';
import { EditorialImage } from './EditorialImage.tsx';

interface FilmsSectionProps {
  articles: Article[];
  onToggleBookmark: (articleId: number) => void;
  onRecordView: (articleId: number) => void;
}

export const FilmsSection: React.FC<FilmsSectionProps> = ({
  articles,
  onToggleBookmark,
  onRecordView,
}) => {
  if (articles.length === 0) return null;

  // Prioritise RogerEbert.com reviews at the top of the Films & TV broadsheet
  const sorted = [...articles].sort((a, b) => {
    const aEbert = a.sourceId === 'roger-ebert' ? 1 : 0;
    const bEbert = b.sourceId === 'roger-ebert' ? 1 : 0;
    if (aEbert !== bEbert) return bEbert - aEbert;
    return b.relevanceScore - a.relevanceScore;
  });

  const lead = sorted.find((a) => Boolean(a.imageUrl)) || sorted[0];
  const rest = sorted.filter((a) => a.id !== lead.id);

  return (
    <div className="space-y-12">
      {/* Featured Critic's Lead Review */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 pb-10 border-b border-[#141413]/15 items-start">
        <div className="lg:col-span-7 group">
          <a
            href={safeHref(lead.url)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onRecordView(lead.id)}
            className="block"
          >
            <EditorialImage
              src={lead.imageUrl}
              alt={lead.title}
              sourceName={lead.sourceName}
              aspectClass="aspect-[16/9]"
            />
          </a>
        </div>

        <div className="lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs uppercase tracking-[0.07em] text-[#62605A] mb-3">
              <span className="font-semibold text-[#141413]">{lead.sourceName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatSubcategoryLabel(lead.subcategory)}</span>
              {lead.metadata.genre && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{lead.metadata.genre}</span>
                </>
              )}
            </div>

            {lead.metadata.subjectTitle && (
              <div className="text-xs font-medium text-[#62605A] mb-1">
                {lead.metadata.subjectTitle}
              </div>
            )}

            <a
              href={safeHref(lead.url)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onRecordView(lead.id)}
              className="group block"
            >
              <h2 className="font-serif text-[28px] sm:text-[32px] leading-[1.18] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                {renderHighlightedHeadline(
                  lead.title,
                  lead.metadata.highlightPhrase,
                  'peach'
                )}
              </h2>
            </a>

            {lead.metadata.criticRating && (
              <div className="mt-3 inline-block font-mono text-sm font-medium text-[#141413] editorial-mark-yellow tabular-nums">
                Critic Rating: {lead.metadata.criticRating}
              </div>
            )}

            <p className="mt-4 text-[15px] leading-[1.7] text-[#3F3E39]">
              {lead.summary}
            </p>
          </div>

          <div className="mt-6 pt-4 border-t border-[#141413]/10 flex items-center justify-between gap-4 text-xs text-[#62605A]">
            <div>
              <span className="font-semibold text-[#141413]">
                {lead.author || lead.sourceName}
              </span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="tabular-nums">{formatShortDate(lead.publishedAt)}</span>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onToggleBookmark(lead.id)}
                aria-label="Save review"
                className="text-[#62605A] hover:text-[#141413] p-1"
              >
                <Bookmark
                  className="w-4 h-4"
                  fill={lead.isBookmarked ? 'currentColor' : 'none'}
                />
              </button>
              <a
                href={safeHref(lead.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(lead.id)}
                className="inline-flex items-center gap-1 font-medium text-[#141413] hover:underline"
              >
                Full Review
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Reviews & Criticism Grid */}
      <section aria-label="Film and television reviews">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
          {rest.slice(0, 24).map((item) => (
            <article
              key={item.id}
              className="group flex flex-col justify-between pb-7 border-b border-[#141413]/12"
            >
              <div>
                <a
                  href={safeHref(item.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onRecordView(item.id)}
                  className="block mb-4"
                >
                  <EditorialImage
                    src={item.imageUrl}
                    alt={item.title}
                    sourceName={item.sourceName}
                    aspectClass="aspect-[16/10]"
                  />
                </a>

                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-2">
                  <span className="font-semibold text-[#141413]">{item.sourceName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatSubcategoryLabel(item.subcategory)}</span>
                  {item.metadata.genre && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.metadata.genre}</span>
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
                  <h3 className="font-serif text-[20px] leading-[1.26] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                    {item.title}
                  </h3>
                </a>

                {item.metadata.criticRating && (
                  <div className="mt-2 font-mono text-xs font-medium text-[#141413] tabular-nums">
                    <span className="editorial-mark-yellow">{item.metadata.criticRating}</span>
                  </div>
                )}

                <p className="mt-2.5 text-[13.5px] leading-[1.6] text-[#55534D] line-clamp-3">
                  {item.summary}
                </p>
              </div>

              <div className="mt-5 pt-3 border-t border-[#141413]/8 flex items-center justify-between gap-2 text-xs text-[#62605A]">
                <div className="truncate">
                  <span className="text-[#141413] font-medium">
                    {item.author || item.sourceName}
                  </span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatRelativeTime(item.publishedAt)}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleBookmark(item.id)}
                    aria-label="Bookmark review"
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
                    aria-label={`Read original review on ${item.sourceName}`}
                    className="text-[#141413] hover:opacity-70 p-1"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
};
