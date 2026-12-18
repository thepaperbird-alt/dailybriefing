import React from 'react';
import type { MainCategory, Subcategory } from '../shared/types.ts';

export function formatRelativeTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));

  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;

  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date().getFullYear();

  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ts));
}

export function safeHref(url: string | null | undefined): string {
  if (!url) return '#';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

export function formatCategoryLabel(category: MainCategory): string {
  switch (category) {
    case 'design':
      return 'Design';
    case 'films-tv':
      return 'Films & TV';
    case 'games':
      return 'Xbox Game Pass';
    case 'ai':
      return 'AI';
    case 'australia':
      return 'Australia';
  }
}

export function formatSubcategoryLabel(sub: Subcategory): string {
  switch (sub) {
    case 'graphic-design':
      return 'Graphic Design';
    case 'ui-ux':
      return 'UI / UX Design';
    case 'creative-tech':
      return 'Creative Tech';
    case 'film':
      return 'Film';
    case 'tv':
      return 'TV & US OTT';
    case 'coming':
      return 'Coming Soon';
    case 'leaving':
      return 'Leaving Soon';
    case 'recent':
      return 'Recently Added';
    case 'models-research':
      return 'Models & Research';
    case 'products-tools':
      return 'Products & Tools';
    case 'industry-policy':
      return 'Industry & Policy';
    case 'perth-wa':
      return 'Perth & WA';
    case 'national':
      return 'Australia National';
    default:
      return 'Editorial';
  }
}

export function getAuthorInitials(author: string | null, fallback: string): string {
  const source = (author || fallback || 'DE').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/**
 * Safely splits a headline into React nodes with a subtle editorial highlight
 * on the selected phrase (peach, yellow, or mist). Zero raw HTML injection.
 */
export function renderHighlightedHeadline(
  title: string,
  highlightPhrase: string | undefined,
  tone: 'peach' | 'yellow' | 'mist' = 'peach'
): React.ReactNode {
  if (!highlightPhrase) return title;
  const idx = title.toLowerCase().indexOf(highlightPhrase.toLowerCase());
  if (idx === -1) return title;

  const before = title.slice(0, idx);
  const match = title.slice(idx, idx + highlightPhrase.length);
  const after = title.slice(idx + highlightPhrase.length);

  const cls =
    tone === 'yellow'
      ? 'editorial-mark-yellow'
      : tone === 'mist'
      ? 'editorial-mark-mist'
      : 'editorial-mark-peach';

  return React.createElement(
    React.Fragment,
    null,
    before,
    React.createElement(
      'mark',
      { className: `${cls} text-[#141413] bg-transparent` },
      match
    ),
    after
  );
}
