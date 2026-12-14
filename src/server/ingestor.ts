import Parser from 'rss-parser';
import * as cheerio from 'cheerio';
import {
  getAllSources,
  pruneOldArticles,
  saveCuratedArticlesBatch,
  saveRentalListingsBatch,
  setAppState,
  updateSourceHealth,
  type StorableArticle,
  type StorableRental,
} from './store.ts';
import { curateArticle, type RawFeedItem } from './curator.ts';
import {
  isSafePublicUrl,
  normalizeCanonicalUrl,
  sanitizeExternalUrl,
} from './urlSafety.ts';
import type { SourceConfig } from '../shared/types.ts';

const USER_AGENT = 'TheDailyEdit/1.0 (+RSS Reader)';

type CustomRssItem = {
  title?: unknown;
  link?: unknown;
  guid?: unknown;
  creator?: unknown;
  author?: unknown;
  pubDate?: unknown;
  isoDate?: unknown;
  content?: unknown;
  contentSnippet?: unknown;
  summary?: unknown;
  categories?: Array<unknown>;
  enclosure?: { url?: string; type?: string };
  'content:encoded'?: unknown;
  'media:content'?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  'media:thumbnail'?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  'dc:creator'?: unknown;
};

const rssParser = new Parser<Record<string, unknown>, CustomRssItem>({
  timeout: 8000,
  customFields: {
    item: [
      'content:encoded',
      'media:content',
      'media:thumbnail',
      'dc:creator',
    ],
  },
});

let refreshInProgress = false;

export function isRefreshRunning(): boolean {
  return refreshInProgress;
}

function coerceString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return String(val);
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj._ === 'string') return obj._;
    if (typeof obj.name === 'string') return obj.name;
    if (Array.isArray(obj.name) && typeof obj.name[0] === 'string') return obj.name[0];
    if (typeof obj['#text'] === 'string') return obj['#text'];
  }
  return '';
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  if (!isSafePublicUrl(url)) {
    throw new Error('Blocked unsafe or non-public URL');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function cleanPlainText(htmlOrText: unknown, maxLen = 280): string {
  const str = coerceString(htmlOrText);
  if (!str) return '';
  const $ = cheerio.load(`<div>${str}</div>`);
  $('script, style, figure, figcaption').remove();
  let text = $('div').text().replace(/\s+/g, ' ').trim();
  text = text.replace(/The post .* appeared first on .*$/i, '').trim();
  text = text.replace(/Continue reading\.\.\.$/i, '').trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen).replace(/\s+\S*$/, '').trim() + '…';
  }
  return text;
}

function extractImageFromRssItem(item: CustomRssItem, baseUrl: string): string | null {
  const candidates: string[] = [];

  if (item.enclosure?.url && (!item.enclosure.type || item.enclosure.type.startsWith('image/'))) {
    candidates.push(item.enclosure.url);
  }

  const mediaContent = item['media:content'];
  if (Array.isArray(mediaContent)) {
    for (const m of mediaContent) {
      if (m?.$?.url) candidates.push(m.$.url);
    }
  } else if (mediaContent?.$?.url) {
    candidates.push(mediaContent.$.url);
  }

  const mediaThumb = item['media:thumbnail'];
  if (Array.isArray(mediaThumb)) {
    for (const m of mediaThumb) {
      if (m?.$?.url) candidates.push(m.$.url);
    }
  } else if (mediaThumb?.$?.url) {
    candidates.push(mediaThumb.$.url);
  }

  const htmlBlob =
    coerceString(item['content:encoded']) ||
    coerceString(item.content) ||
    coerceString(item.summary);
  if (htmlBlob && htmlBlob.includes('<img')) {
    const $ = cheerio.load(htmlBlob);
    $('img').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src');
      if (src) candidates.push(src);
    });
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith('data:')) continue;
    if (/feedburner|pixel|spacer|1x1|gravatar|avatar|icon|logo-small/i.test(raw)) continue;
    try {
      const abs = new URL(raw, baseUrl).toString();
      const safe = sanitizeExternalUrl(abs);
      if (safe) return safe;
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchRssSource(source: SourceConfig): Promise<RawFeedItem[]> {
  const res = await fetchWithTimeout(source.feedUrl, 8500);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const xml = await res.text();
  const parsed = await rssParser.parseString(xml);
  const items: RawFeedItem[] = [];

  for (const entry of (parsed.items || []).slice(0, 26)) {
    const rawLink = coerceString(entry.link) || coerceString(entry.guid);
    const url = sanitizeExternalUrl(rawLink);
    const title = cleanPlainText(entry.title, 200);
    if (!url || !title || title.length < 6) continue;

    const rawContent =
      coerceString(entry['content:encoded']) ||
      coerceString(entry.content) ||
      coerceString(entry.summary) ||
      coerceString(entry.contentSnippet);
    const summary =
      cleanPlainText(
        entry.contentSnippet || entry.summary || entry.content || entry['content:encoded'],
        280
      ) || `Read the full editorial piece on ${source.name}.`;

    const authorStr =
      coerceString(entry['dc:creator']) ||
      coerceString(entry.creator) ||
      coerceString(entry.author);
    const author = authorStr ? cleanPlainText(authorStr, 80) : null;

    const dateStr = coerceString(entry.isoDate) || coerceString(entry.pubDate);
    const parsedDate = dateStr ? new Date(dateStr) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const categories = (entry.categories || [])
      .map((c) => coerceString(c))
      .filter(Boolean);

    const imageUrl = extractImageFromRssItem(entry, source.siteUrl);

    items.push({
      title,
      url,
      author,
      publishedAt,
      imageUrl,
      summary,
      rawContent: cleanPlainText(rawContent, 1000),
      categories,
    });
  }

  return items;
}

async function fetchAigaHtmlSource(source: SourceConfig): Promise<RawFeedItem[]> {
  const res = await fetchWithTimeout(source.feedUrl, 8500);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const items: RawFeedItem[] = [];
  const seen = new Set<string>();

  $('article, .post, .story, [class*="card"]').each((_, el) => {
    const anchor = $(el).find('a[href*="eyeondesign.aiga.org"]').first();
    const href = anchor.attr('href');
    const url = sanitizeExternalUrl(href ? new URL(href, source.siteUrl).toString() : null);
    if (!url || seen.has(url)) return;

    const title = cleanPlainText($(el).find('h1, h2, h3, h4').first().text() || anchor.text(), 180);
    if (!title || title.length < 14) return;
    seen.add(url);

    const summary =
      cleanPlainText($(el).find('p').first().text(), 260) ||
      'Editorial feature on graphic design and visual culture from AIGA Eye on Design.';
    const rawImg = $(el).find('img').first().attr('src') || $(el).find('img').first().attr('data-src');
    const imageUrl = rawImg ? sanitizeExternalUrl(new URL(rawImg, source.siteUrl).toString()) : null;

    items.push({
      title,
      url,
      author: 'AIGA Eye on Design',
      publishedAt: new Date().toISOString(),
      imageUrl,
      summary,
      rawContent: summary,
      categories: ['Graphic Design'],
    });
  });

  return items.slice(0, 12);
}

async function fetchWaGovHtmlSource(source: SourceConfig): Promise<RawFeedItem[]> {
  const res = await fetchWithTimeout(source.feedUrl, 8500);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const items: RawFeedItem[] = [];
  const seen = new Set<string>();

  $('a[href*="/government/media-statements/"]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href === '/government/media-statements') return;
    const fullUrl = sanitizeExternalUrl(new URL(href, 'https://www.wa.gov.au').toString());
    if (!fullUrl || seen.has(fullUrl)) return;

    const title = cleanPlainText($(el).text(), 200);
    if (!title || title.length < 18) return;
    seen.add(fullUrl);

    const parent = $(el).closest('article, li, .views-row, div');
    const summary =
      cleanPlainText(parent.find('p').first().text(), 260) ||
      'Official media statement from the Government of Western Australia.';

    const timeEl = parent.find('time').first();
    const dateVal = timeEl.attr('datetime') || timeEl.text();
    const parsedDate = dateVal ? new Date(dateVal) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    items.push({
      title,
      url: fullUrl,
      author: 'Government of Western Australia',
      publishedAt,
      imageUrl: null,
      summary,
      rawContent: summary,
      categories: ['Western Australia', 'Government'],
    });
  });

  return items.slice(0, 14);
}

function inferPropertyType(text: string): StorableRental['propertyType'] {
  if (/\bapartment\b/i.test(text)) return 'Apartment';
  if (/\btownhouse\b/i.test(text)) return 'Townhouse';
  if (/\bvilla\b/i.test(text)) return 'Villa';
  if (/\bunit\b/i.test(text) || /^\d+\/\d+/.test(text.trim())) return 'Unit';
  if (/\bhouse|home|residence|family\b/i.test(text)) return 'House';
  return 'Property';
}

function parseWeeklyPrice(text: string): number | null {
  const m = text.replace(/,/g, '').match(/\$\s*(\d{3,4})(?:\.\d{2})?/);
  if (!m) return null;
  const val = Number.parseInt(m[1], 10);
  if (val >= 150 && val <= 6000) return val;
  return null;
}

async function fetchBourkesPerthRentals(): Promise<StorableRental[]> {
  const res = await fetchWithTimeout('https://www.bourkes.com.au/rent/', 9000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const listings: StorableRental[] = [];
  const seen = new Set<string>();

  $('.epl-property-blog, .property-box, article').each((_, el) => {
    const linkEl = $(el).find('a[href*="/rental/"]').first();
    const href = linkEl.attr('href');
    const listingUrl = sanitizeExternalUrl(
      href ? new URL(href, 'https://www.bourkes.com.au').toString() : null
    );
    if (!listingUrl || seen.has(listingUrl)) return;

    const street = cleanPlainText($(el).find('.item-street').first().text(), 100).replace(/,\s*$/, '');
    const suburb = cleanPlainText($(el).find('.item-suburb').first().text(), 60);
    const postcode = cleanPlainText($(el).find('.item-pcode').first().text(), 10) || null;
    if (!suburb) return;

    const priceText = cleanPlainText($(el).find('.page-price, .page-price-rent').first().text(), 60);
    const weeklyPrice = parseWeeklyPrice(priceText);
    if (!weeklyPrice && !priceText) return;

    const bedsText = $(el).find('.bedroom .rec-icon-value, .bedroom .icon-value').first().text().trim();
    const bathsText = $(el).find('.bathroom .rec-icon-value, .bathroom .icon-value').first().text().trim();
    const parkText = $(el).find('.parking .rec-icon-value, .parking .icon-value').first().text().trim();

    const bedrooms = bedsText && !Number.isNaN(Number(bedsText)) ? Number(bedsText) : null;
    const bathrooms = bathsText && !Number.isNaN(Number(bathsText)) ? Number(bathsText) : null;
    const parking = parkText && !Number.isNaN(Number(parkText)) ? Number(parkText) : null;

    const rawImg =
      $(el).find('img').first().attr('data-src') ||
      $(el).find('img').first().attr('src') ||
      null;
    const imageUrl = rawImg
      ? sanitizeExternalUrl(new URL(rawImg, 'https://www.bourkes.com.au').toString())
      : null;

    const inspectionText =
      cleanPlainText($(el).find('.epl-inspection-times, .home-open').first().text(), 80) || null;
    const address = street
      ? `${street}, ${suburb} WA${postcode ? ` ${postcode}` : ''}`
      : `${suburb} WA`;
    const typeHint = `${street} ${cleanPlainText($(el).text(), 220)}`;

    seen.add(listingUrl);
    listings.push({
      listingUrl,
      sourceName: 'Bourkes Perth',
      title: street ? `${street}, ${suburb}` : `${suburb} Rental`,
      address,
      suburb,
      postcode,
      weeklyPrice,
      priceText: weeklyPrice ? `$${weeklyPrice} / week` : priceText,
      bedrooms,
      bathrooms,
      parking,
      propertyType: inferPropertyType(typeHint),
      imageUrl,
      inspectionDate: inspectionText,
      listedDate: new Date().toISOString().slice(0, 10),
    });
  });

  return listings;
}

async function fetchXceedPerthRentals(): Promise<StorableRental[]> {
  const res = await fetchWithTimeout('https://www.xceedre.com.au/rent', 9000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const listings: StorableRental[] = [];
  const seen = new Set<string>();

  $('.search-results-item').each((_, el) => {
    const linkEl = $(el).find('.search-results-image-wrap a[href], h3 a[href], h2 a[href]').first();
    const href = linkEl.attr('href');
    const listingUrl = sanitizeExternalUrl(
      href ? new URL(href, 'https://www.xceedre.com.au').toString() : null
    );
    if (!listingUrl || seen.has(listingUrl)) return;

    const titleAttr = cleanPlainText(linkEl.attr('title') || '', 120);
    const headingText = cleanPlainText($(el).find('h2, h3, h4, .search-results-address').first().text(), 120);
    const addressBase = titleAttr || headingText;
    if (!addressBase) return;

    const parts = addressBase.split(',').map((p) => p.trim()).filter(Boolean);
    const suburb = parts.length >= 2 ? parts[parts.length - 1].replace(/\bWA\b.*$/i, '').trim() : addressBase;
    if (!suburb || suburb.length < 2) return;

    const priceText = cleanPlainText($(el).find('.search-results-price-wrap').first().text(), 60);
    const weeklyPrice = parseWeeklyPrice(priceText);
    if (!weeklyPrice && !priceText) return;

    const bedsText = $(el).find('.room-icon-bedrooms .room-icon-count').first().text().trim();
    const bathsText = $(el).find('.room-icon-bathrooms .room-icon-count').first().text().trim();
    const parkText = $(el)
      .find('.room-icon-garages .room-icon-count, .room-icon-carspaces .room-icon-count, .room-icon-parking .room-icon-count')
      .first()
      .text()
      .trim();

    const bedrooms = bedsText && !Number.isNaN(Number(bedsText)) ? Number(bedsText) : null;
    const bathrooms = bathsText && !Number.isNaN(Number(bathsText)) ? Number(bathsText) : null;
    const parking = parkText && !Number.isNaN(Number(parkText)) ? Number(parkText) : null;

    let rawImg = $(el).find('.search-results-image-wrap img').first().attr('src') || null;
    if (rawImg && rawImg.includes('.w.120.h.80.')) {
      rawImg = rawImg.replace('.w.120.h.80.', '.w.600.h.400.');
    }
    const imageUrl = rawImg
      ? sanitizeExternalUrl(new URL(rawImg, 'https://www.xceedre.com.au').toString())
      : null;

    const inspectionText =
      cleanPlainText($(el).find('[class*="inspection"], [class*="home-open"]').first().text(), 80) ||
      null;
    const fullText = cleanPlainText($(el).text(), 260);

    seen.add(listingUrl);
    listings.push({
      listingUrl,
      sourceName: 'Xceed Real Estate Perth',
      title: addressBase,
      address: `${addressBase}, WA`,
      suburb,
      postcode: null,
      weeklyPrice,
      priceText: weeklyPrice ? `$${weeklyPrice} / week` : priceText,
      bedrooms,
      bathrooms,
      parking,
      propertyType: inferPropertyType(`${addressBase} ${fullText}`),
      imageUrl,
      inspectionDate: inspectionText,
      listedDate: new Date().toISOString().slice(0, 10),
    });
  });

  return listings;
}

async function ingestSingleSource(source: SourceConfig): Promise<void> {
  if (!source.enabled) return;

  if (source.feedType === 'portal-restricted') {
    await updateSourceHealth(
      source.id,
      'restricted',
      'Automated access blocked by source anti-bot policy; direct links provided.',
      0
    );
    return;
  }

  try {
    if (source.feedType === 'rental-bourkes') {
      const listings = await fetchBourkesPerthRentals();
      const count = await saveRentalListingsBatch('Bourkes Perth', listings);
      await updateSourceHealth(source.id, 'ok', null, count);
      return;
    }

    if (source.feedType === 'rental-xceed') {
      const listings = await fetchXceedPerthRentals();
      const count = await saveRentalListingsBatch('Xceed Real Estate Perth', listings);
      await updateSourceHealth(source.id, 'ok', null, count);
      return;
    }

    let rawItems: RawFeedItem[] = [];
    if (source.feedType === 'html-aiga') {
      rawItems = await fetchAigaHtmlSource(source);
    } else if (source.feedType === 'html-wagov') {
      rawItems = await fetchWaGovHtmlSource(source);
    } else {
      rawItems = await fetchRssSource(source);
    }

    const storable: StorableArticle[] = [];
    for (const item of rawItems) {
      const curated = curateArticle(item, source);
      if (!curated.accepted) continue;
      storable.push({
        canonicalUrl: normalizeCanonicalUrl(item.url),
        url: item.url,
        title: item.title,
        titleFingerprint: curated.titleFingerprint,
        sourceId: source.id,
        sourceName: source.name,
        author: item.author,
        publishedAt: item.publishedAt,
        imageUrl: item.imageUrl,
        summary: item.summary,
        category: source.category,
        subcategory: curated.subcategory,
        tags: curated.tags,
        relevanceScore: curated.relevanceScore,
        metadata: curated.metadata,
      });
    }

    const saved = await saveCuratedArticlesBatch(source, storable);
    await updateSourceHealth(source.id, 'ok', null, saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Feed fetch failed';
    await updateSourceHealth(source.id, 'error', message.slice(0, 180), 0);
  }
}

/**
 * Runs a full refresh across enabled sources with bounded concurrency.
 */
export async function runFullRefresh(targetCategory?: string): Promise<{
  refreshedSources: number;
  lastUpdatedAt: string;
}> {
  if (refreshInProgress) {
    return {
      refreshedSources: 0,
      lastUpdatedAt: new Date().toISOString(),
    };
  }

  refreshInProgress = true;
  try {
    const allSources = (await getAllSources()).filter((s) => {
      if (!s.enabled) return false;
      if (targetCategory && targetCategory !== 'all') {
        return s.category === targetCategory;
      }
      // On serverless 'all' refresh, focus on active menu categories (skip inactive Australia/Rentals unless explicitly requested)
      return ['design', 'films-tv', 'games', 'ai'].includes(s.category);
    });

    const batchSize = 8;
    for (let i = 0; i < allSources.length; i += batchSize) {
      const batch = allSources.slice(i, i + batchSize);
      await Promise.allSettled(batch.map((src) => ingestSingleSource(src)));
    }

    await pruneOldArticles(45);

    const finishedAt = new Date().toISOString();
    await setAppState('last_refresh_at', finishedAt);

    return {
      refreshedSources: allSources.length,
      lastUpdatedAt: finishedAt,
    };
  } finally {
    refreshInProgress = false;
  }
}
