import React from 'react';
import { ArrowUpRight, Bookmark } from 'lucide-react';
import type { Article } from '../shared/types.ts';
import {
  formatCategoryLabel,
  formatRelativeTime,
  formatSubcategoryLabel,
  getAuthorInitials,
  renderHighlightedHeadline,
  safeHref,
} from '../lib/formatters.ts';
import { EditorialImage } from './EditorialImage.tsx';

interface FrontPageGridProps {
  articles: Article[];
  onToggleBookmark: (articleId: number) => void;
  onRecordView: (articleId: number) => void;
  showCategoryKicker?: boolean;
}

const BylineRow: React.FC<{
  article: Article;
  onToggleBookmark: (id: number) => void;
  compact?: boolean;
}> = ({ article, onToggleBookmark, compact = false }) => {
  const initials = getAuthorInitials(article.author, article.sourceName);

  return (
    <div className="flex items-center justify-between gap-2 mt-4">
      <div className="flex items-center gap-2.5 min-w-0">
        {!compact && (
          <div
            className="w-7 h-7 rounded-full bg-[#141413] text-[#F7F5EC] text-[10px] font-semibold flex items-center justify-center shrink-0 tracking-wide"
            aria-hidden="true"
          >
            {initials}
          </div>
        )}
        <div className="min-w-0 leading-tight">
          <div className="text-xs font-semibold text-[#141413] truncate">
            {article.author ? article.author : article.sourceName}
          </div>
          <div className="text-[11px] text-[#62605A] truncate">
            {article.author ? `${article.sourceName} · ` : ''}
            <span className="tabular-nums">{formatRelativeTime(article.publishedAt)}</span>
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggleBookmark(article.id);
        }}
        aria-label={article.isBookmarked ? 'Remove from Reading List' : 'Save to Reading List'}
        title={article.isBookmarked ? 'Saved in Reading List' : 'Save to Reading List'}
        className={`w-8 h-8 flex items-center justify-center shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-[#141413] ${
          article.isBookmarked
            ? 'text-[#141413]'
            : 'text-[#8B8880] hover:text-[#141413]'
        }`}
      >
        <Bookmark
          className="w-4 h-4"
          strokeWidth={1.75}
          fill={article.isBookmarked ? 'currentColor' : 'none'}
        />
      </button>
    </div>
  );
};

export const FrontPageGrid: React.FC<FrontPageGridProps> = ({
  articles,
  onToggleBookmark,
  onRecordView,
  showCategoryKicker = true,
}) => {
  if (articles.length === 0) return null;

  // Select main visual hero (prefer highest-scoring article WITH an image)
  const heroIndex = Math.max(
    0,
    articles.findIndex((a) => Boolean(a.imageUrl))
  );
  const hero = articles[heroIndex];
  const remaining = articles.filter((_, i) => i !== heroIndex);

  // Distribute into the 4 broadsheet columns faithfully matching the editorial reference
  const leftLead = remaining[0];
  const visualRightMid1 = remaining.find((a, idx) => idx > 0 && Boolean(a.imageUrl)) || remaining[1];
  const afterMid1 = remaining.filter((a) => a !== leftLead && a !== visualRightMid1);
  const visualRightMid2 = afterMid1.find((a) => Boolean(a.imageUrl)) || afterMid1[0];
  const poolAfterMid = afterMid1.filter((a) => a !== visualRightMid2);

  const leftSecondary = poolAfterMid[0];
  const rightTop = poolAfterMid[1];
  const rightSpotlight = poolAfterMid[2];
  const leftThird = poolAfterMid[3];
  const rightBriefs = poolAfterMid.slice(4, 7);

  const usedIds = new Set<number>(
    [
      hero,
      leftLead,
      leftSecondary,
      leftThird,
      visualRightMid1,
      visualRightMid2,
      rightTop,
      rightSpotlight,
      ...rightBriefs,
    ]
      .filter((a): a is Article => Boolean(a))
      .map((a) => a.id)
  );

  const continuation = articles.filter((a) => !usedIds.has(a.id));

  const renderKicker = (article: Article) => (
    <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-[0.06em] uppercase text-[#62605A] mb-2">
      <span>
        {showCategoryKicker
          ? formatCategoryLabel(article.category)
          : formatSubcategoryLabel(article.subcategory)}
      </span>
      {article.metadata.criticRating && (
        <>
          <span aria-hidden="true">·</span>
          <span className="text-[#141413] font-semibold font-mono tabular-nums">
            {article.metadata.criticRating}
          </span>
        </>
      )}
      {article.category === 'games' && article.metadata.confirmationStatus === 'rumour' && (
        <>
          <span aria-hidden="true">·</span>
          <span className="text-[#78350F] font-semibold">Rumour</span>
        </>
      )}
    </div>
  );

  return (
    <div>
      {/* 4-Column Asymmetric Newspaper Broadsheet Grid */}
      <section
        aria-label="Front page curated stories"
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[23%_33%_22%_22%] border-b border-[#141413]/12 pb-10"
      >
        {/* COLUMN 1: Left Headlines & Editorial Lead */}
        <div className="flex flex-col md:pr-6 xl:pr-7 xl:border-r border-[#141413]/12 order-2 xl:order-1 pt-8 xl:pt-0 border-t xl:border-t-0">
          {leftLead && (
            <article className="group pb-7 border-b border-[#141413]/10">
              {renderKicker(leftLead)}
              <a
                href={safeHref(leftLead.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(leftLead.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <h2 className="font-serif text-[25px] leading-[1.2] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                  {renderHighlightedHeadline(
                    leftLead.title,
                    leftLead.metadata.highlightPhrase,
                    'peach'
                  )}
                </h2>
                <p className="mt-3.5 text-[13.5px] leading-[1.65] text-[#4E4C46]">
                  {leftLead.summary}
                </p>
              </a>
              <BylineRow article={leftLead} onToggleBookmark={onToggleBookmark} />
              {leftLead.metadata.alsoCoveredBy && leftLead.metadata.alsoCoveredBy.length > 0 && (
                <p className="mt-2.5 text-[11px] text-[#8B8880]">
                  Also covered by{' '}
                  {leftLead.metadata.alsoCoveredBy.map((c) => c.sourceName).join(', ')}
                </p>
              )}
            </article>
          )}

          {leftSecondary && (
            <article className="group py-6 border-b border-[#141413]/10">
              {renderKicker(leftSecondary)}
              <a
                href={safeHref(leftSecondary.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(leftSecondary.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <h3 className="font-serif text-[20px] leading-[1.25] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                  {leftSecondary.title}
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.6] text-[#62605A] line-clamp-3">
                  {leftSecondary.summary}
                </p>
              </a>
              <BylineRow article={leftSecondary} onToggleBookmark={onToggleBookmark} compact />
            </article>
          )}

          {leftThird && (
            <article className="group pt-6">
              {renderKicker(leftThird)}
              <a
                href={safeHref(leftThird.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(leftThird.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <h3 className="font-serif text-[17px] leading-[1.3] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                  {leftThird.title}
                </h3>
              </a>
              <BylineRow article={leftThird} onToggleBookmark={onToggleBookmark} compact />
            </article>
          )}
        </div>

        {/* COLUMN 2: Center Dominant Feature Story */}
        <div className="flex flex-col xl:px-8 xl:border-r border-[#141413]/12 order-1 xl:order-2 pb-8 xl:pb-0">
          {hero && (
            <article className="group">
              <a
                href={safeHref(hero.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(hero.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <EditorialImage
                  src={hero.imageUrl}
                  alt={hero.title}
                  sourceName={hero.sourceName}
                  aspectClass="aspect-[16/10]"
                />
                <div className="mt-5">
                  {renderKicker(hero)}
                  <h2 className="font-serif text-[28px] sm:text-[32px] leading-[1.16] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                    {hero.title}
                  </h2>
                  <p className="mt-4 text-[15px] leading-[1.7] text-[#3F3E39]">
                    {hero.summary}
                  </p>
                </div>
              </a>
              <BylineRow article={hero} onToggleBookmark={onToggleBookmark} />
              {hero.tags.length > 0 && (
                <div className="mt-4 pt-3 border-t border-[#141413]/8 flex items-center gap-2 text-xs text-[#62605A]">
                  {hero.tags.map((tag, idx) => (
                    <React.Fragment key={tag}>
                      {idx > 0 && <span aria-hidden="true">·</span>}
                      <span>{tag}</span>
                    </React.Fragment>
                  ))}
                  <a
                    href={safeHref(hero.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onRecordView(hero.id)}
                    className="ml-auto inline-flex items-center gap-1 text-[#141413] font-medium hover:underline"
                  >
                    Read original
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </article>
          )}
        </div>

        {/* COLUMN 3: Right-Middle Visual Stories */}
        <div className="flex flex-col md:pr-6 xl:px-7 xl:border-r border-[#141413]/12 order-3 pt-8 xl:pt-0 border-t xl:border-t-0">
          {visualRightMid1 && (
            <article className="group pb-7 border-b border-[#141413]/10">
              <a
                href={safeHref(visualRightMid1.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(visualRightMid1.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <EditorialImage
                  src={visualRightMid1.imageUrl}
                  alt={visualRightMid1.title}
                  sourceName={visualRightMid1.sourceName}
                  aspectClass="aspect-[16/10]"
                />
                <div className="mt-3.5">
                  {renderKicker(visualRightMid1)}
                  <h3 className="font-serif text-[19px] leading-[1.26] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                    {renderHighlightedHeadline(
                      visualRightMid1.title,
                      visualRightMid1.metadata.highlightPhrase,
                      'mist'
                    )}
                  </h3>
                </div>
              </a>
              <BylineRow article={visualRightMid1} onToggleBookmark={onToggleBookmark} compact />
            </article>
          )}

          {visualRightMid2 && (
            <article className="group pt-7">
              <a
                href={safeHref(visualRightMid2.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(visualRightMid2.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <EditorialImage
                  src={visualRightMid2.imageUrl}
                  alt={visualRightMid2.title}
                  sourceName={visualRightMid2.sourceName}
                  aspectClass="aspect-[16/10]"
                />
                <div className="mt-3.5">
                  {renderKicker(visualRightMid2)}
                  <h3 className="font-serif text-[19px] leading-[1.26] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                    {visualRightMid2.title}
                  </h3>
                </div>
              </a>
              <BylineRow article={visualRightMid2} onToggleBookmark={onToggleBookmark} compact />
            </article>
          )}
        </div>

        {/* COLUMN 4: Right Column — Briefings & Highlighted Dispatch */}
        <div className="flex flex-col md:pl-6 xl:pl-7 order-4 pt-8 xl:pt-0 border-t xl:border-t-0">
          {rightTop && (
            <article className="group pb-6 border-b border-[#141413]/10">
              {renderKicker(rightTop)}
              <a
                href={safeHref(rightTop.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(rightTop.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <h3 className="font-serif text-[20px] leading-[1.24] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                  {rightTop.title}
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.6] text-[#62605A] line-clamp-3">
                  {rightTop.summary}
                </p>
              </a>
              <BylineRow article={rightTop} onToggleBookmark={onToggleBookmark} />
            </article>
          )}

          {rightSpotlight && (
            <article className="group py-6 border-b border-[#141413]/10">
              <div className="text-[11px] font-semibold tracking-[0.06em] uppercase text-[#141413] mb-2">
                Editor’s Dispatch · {formatCategoryLabel(rightSpotlight.category)}
              </div>
              <a
                href={safeHref(rightSpotlight.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onRecordView(rightSpotlight.id)}
                className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
              >
                <h3 className="font-serif text-[20px] leading-[1.24] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                  {renderHighlightedHeadline(
                    rightSpotlight.title,
                    rightSpotlight.metadata.highlightPhrase,
                    'yellow'
                  )}
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.6] text-[#62605A] line-clamp-3">
                  {rightSpotlight.summary}
                </p>
              </a>
              <BylineRow article={rightSpotlight} onToggleBookmark={onToggleBookmark} compact />
            </article>
          )}

          {rightBriefs.length > 0 && (
            <div className="pt-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8B8880] mb-3">
                In Brief
              </div>
              <ul className="divide-y divide-[#141413]/8">
                {rightBriefs.map((brief) => (
                  <li key={brief.id} className="py-3 first:pt-0 group">
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={safeHref(brief.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => onRecordView(brief.id)}
                        className="font-serif text-[15px] leading-[1.32] font-semibold text-[#141413] group-hover:opacity-75 transition-opacity"
                      >
                        {brief.title}
                      </a>
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(brief.id)}
                        aria-label="Toggle bookmark"
                        className="text-[#8B8880] hover:text-[#141413] shrink-0 pt-0.5"
                      >
                        <Bookmark
                          className="w-3.5 h-3.5"
                          fill={brief.isBookmarked ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                    <div className="mt-1 text-[11px] text-[#62605A]">
                      {brief.sourceName} ·{' '}
                      <span className="tabular-nums">{formatRelativeTime(brief.publishedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* Editorial Continuation Ledger (More Curated Articles) */}
      {continuation.length > 0 && (
        <section aria-label="More curated stories" className="pt-10">
          <div className="flex items-baseline justify-between border-b border-[#141413]/15 pb-3 mb-7">
            <h3 className="font-serif text-xl font-bold text-[#141413]">
              Further Reading
            </h3>
            <span className="text-xs text-[#62605A] font-mono tabular-nums">
              {continuation.length} curated stories
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-9">
            {continuation.slice(0, 18).map((article) => (
              <article
                key={article.id}
                className="group flex flex-col justify-between pb-7 border-b border-[#141413]/10"
              >
                <div>
                  {article.imageUrl && (
                    <a
                      href={safeHref(article.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => onRecordView(article.id)}
                      className="block mb-3.5"
                    >
                      <EditorialImage
                        src={article.imageUrl}
                        alt={article.title}
                        sourceName={article.sourceName}
                        aspectClass="aspect-[16/10]"
                      />
                    </a>
                  )}
                  {renderKicker(article)}
                  <a
                    href={safeHref(article.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onRecordView(article.id)}
                    className="block focus-visible:outline-2 focus-visible:outline-[#141413]"
                  >
                    <h4 className="font-serif text-[19px] leading-[1.26] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                      {article.title}
                    </h4>
                    <p className="mt-2 text-[13.5px] leading-[1.6] text-[#62605A] line-clamp-3">
                      {article.summary}
                    </p>
                  </a>
                </div>
                <BylineRow article={article} onToggleBookmark={onToggleBookmark} compact />
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
