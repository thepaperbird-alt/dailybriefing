import Parser from 'rss-parser';
import * as cheerio from 'cheerio';
import { db, getAllSources, setAppState } from './db.ts';
import {
  curateArticle,
  jaccardSimilarity,
  type RawFeedItem,
} from './curator.ts';
import {
  isSafePublicUrl,
  normalizeCanonicalUrl,
  sanitizeExternalUrl,
} from './urlSafety.ts';
import type { AlsoCoveredBy, ArticleMetadata, SourceConfig } from '../shared/types.ts';

const USER_AGENT = 'TheDailyEdit/1.0 (+RSS Reader)';

type CustomRssItem = {
  title?: string;
  link?: string;
  guid?: string;
  creator?: string;
  author?: string;
  pubDate?: string;
  isoDate?: string;
  content?: string;
  contentSnippet?: string;
  summary?: string;
  categories?: Array<string | { _: string }>;
  enclosure?: { url?: string; type?: string };
  'content:encoded'?: string;
  'media:content'?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  'media:thumbnail'?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  'dc:creator'?: string;
};

const rssParser = new Parser<Record<string, unknown>, CustomRssItem>({
  timeout: 10000,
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

async function fetchWithTimeout(url: string, timeoutMs = 9500): Promise<Response> {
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

function cleanPlainText(htmlOrText: string | undefined | null, maxLen = 280): string {
  if (!htmlOrText) return '';
  const $ = cheerio.load(`<div>${htmlOrText}</div>`);
  $('script, style, figure, figcaption').remove();
  let text = $('div').text().replace(/\s+/g, ' ').trim();
  // Strip common RSS boilerplate tails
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

  const htmlBlob = item['content:encoded'] || item.content || item.summary || '';
  if (htmlBlob && htmlBlob.includes('<img')) {
    const $ = cheerio.load(htmlBlob);
    $('img').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src');
      if (src) candidates.push(src);
    });
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith('data:')) continue;
    // Skip tiny tracking pixels & feedburner icons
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
  const res = await fetchWithTimeout(source.feedUrl, 10000);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const xml = await res.text();
  const parsed = await rssParser.parseString(xml);
  const items: RawFeedItem[] = [];

  for (const entry of (parsed.items || []).slice(0, 28)) {
    const rawLink = entry.link || entry.guid;
    const url = sanitizeExternalUrl(rawLink);
    const title = cleanPlainText(entry.title, 200);
    if (!url || !title || title.length < 6) continue;

    const rawContent = entry['content:encoded'] || entry.content || entry.summary || entry.contentSnippet || '';
    const summary =
      cleanPlainText(entry.contentSnippet || entry.summary || entry.content || entry['content:encoded'], 280) ||
      `Read the full editorial piece on ${source.name}.`;

    const authorRaw = entry['dc:creator'] || entry.creator || entry.author || null;
    const author = authorRaw ? cleanPlainText(String(authorRaw), 80) : null;

    const dateStr = entry.isoDate || entry.pubDate;
    const parsedDate = dateStr ? new Date(dateStr) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const categories = (entry.categories || [])
      .map((c) => (typeof c === 'string' ? c : c?._ || ''))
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
  const res = await fetchWithTimeout(source.feedUrl, 10000);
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
  const res = await fetchWithTimeout(source.feedUrl, 10000);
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

interface ParsedRental {
  listingUrl: string;
  sourceName: string;
  title: string;
  address: string;
  suburb: string;
  postcode: string | null;
  weeklyPrice: number | null;
  priceText: string;
  bedrooms: number | null;
  bathrooms: number | null;
  parking: number | null;
  propertyType: 'House' | 'Apartment' | 'Townhouse' | 'Villa' | 'Unit' | 'Property';
  imageUrl: string | null;
  inspectionDate: string | null;
  listedDate: string | null;
}

function inferPropertyType(text: string): ParsedRental['propertyType'] {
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

async function fetchBourkesPerthRentals(): Promise<ParsedRental[]> {
  const res = await fetchWithTimeout('https://www.bourkes.com.au/rent/', 11000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const listings: ParsedRental[] = [];
  const seen = new Set<string>();

  $('.epl-property-blog, .property-box, article').each((_, el) => {
    const linkEl = $(el).find('a[href*="/rental/"]').first();
    const href = linkEl.attr('href');
    const listingUrl = sanitizeExternalUrl(href ? new URL(href, 'https://www.bourkes.com.au').toString() : null);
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
    const imageUrl = rawImg ? sanitizeExternalUrl(new URL(rawImg, 'https://www.bourkes.com.au').toString()) : null;

    const inspectionText = cleanPlainText($(el).find('.epl-inspection-times, .home-open').first().text(), 80) || null;
    const address = street ? `${street}, ${suburb} WA${postcode ? ` ${postcode}` : ''}` : `${suburb} WA`;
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

async function fetchXceedPerthRentals(): Promise<ParsedRental[]> {
  const res = await fetchWithTimeout('https://www.xceedre.com.au/rent', 11000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  const listings: ParsedRental[] = [];
  const seen = new Set<string>();

  $('.search-results-item').each((_, el) => {
    const linkEl = $(el).find('.search-results-image-wrap a[href], h3 a[href], h2 a[href]').first();
    const href = linkEl.attr('href');
    const listingUrl = sanitizeExternalUrl(href ? new URL(href, 'https://www.xceedre.com.au').toString() : null);
    if (!listingUrl || seen.has(listingUrl)) return;

    const titleAttr = cleanPlainText(linkEl.attr('title') || '', 120);
    const headingText = cleanPlainText($(el).find('h2, h3, h4, .search-results-address').first().text(), 120);
    const addressBase = titleAttr || headingText;
    if (!addressBase) return;

    // Extract suburb from "28A Bluevale Way, Yanchep"
    const parts = addressBase.split(',').map((p) => p.trim()).filter(Boolean);
    const suburb = parts.length >= 2 ? parts[parts.length - 1].replace(/\bWA\b.*$/i, '').trim() : addressBase;
    if (!suburb || suburb.length < 2) return;

    const priceText = cleanPlainText($(el).find('.search-results-price-wrap').first().text(), 60);
    const weeklyPrice = parseWeeklyPrice(priceText);
    if (!weeklyPrice && !priceText) return;

    const bedsText = $(el).find('.room-icon-bedrooms .room-icon-count').first().text().trim();
    const bathsText = $(el).find('.room-icon-bathrooms .room-icon-count').first().text().trim();
    const parkText = $(el).find('.room-icon-garages .room-icon-count, .room-icon-carspaces .room-icon-count, .room-icon-parking .room-icon-count').first().text().trim();

    const bedrooms = bedsText && !Number.isNaN(Number(bedsText)) ? Number(bedsText) : null;
    const bathrooms = bathsText && !Number.isNaN(Number(bathsText)) ? Number(bathsText) : null;
    const parking = parkText && !Number.isNaN(Number(parkText)) ? Number(parkText) : null;

    let rawImg = $(el).find('.search-results-image-wrap img').first().attr('src') || null;
    if (rawImg && rawImg.includes('.w.120.h.80.')) {
      rawImg = rawImg.replace('.w.120.h.80.', '.w.600.h.400.');
    }
    const imageUrl = rawImg ? sanitizeExternalUrl(new URL(rawImg, 'https://www.xceedre.com.au').toString()) : null;

    const inspectionText = cleanPlainText($(el).find('[class*="inspection"], [class*="home-open"]').first().text(), 80) || null;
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

const insertArticleStmt = db.prepare(`
  INSERT INTO articles (
    canonical_url, url, title, title_fingerprint, source_id, source_name,
    author, published_at, image_url, summary, category, subcategory,
    tags_json, relevance_score, metadata_json, access_verified,
    collected_at, last_verified_at
  ) VALUES (
    @canonicalUrl, @url, @title, @titleFingerprint, @sourceId, @sourceName,
    @author, @publishedAt, @imageUrl, @summary, @category, @subcategory,
    @tagsJson, @relevanceScore, @metadataJson, 1,
    @now, @now
  )
  ON CONFLICT(canonical_url) DO UPDATE SET
    title = excluded.title,
    image_url = COALESCE(excluded.image_url, articles.image_url),
    summary = excluded.summary,
    relevance_score = excluded.relevance_score,
    tags_json = excluded.tags_json,
    metadata_json = excluded.metadata_json,
    last_verified_at = excluded.last_verified_at
`);

const updateSourceHealthStmt = db.prepare(`
  UPDATE sources
  SET last_fetched_at = @now,
      last_status = @status,
      last_error = @error,
      item_count = @count
  WHERE id = @id
`);

const findRecentByCategoryStmt = db.prepare(`
  SELECT id, title_fingerprint, source_id, source_name, url, relevance_score, metadata_json
  FROM articles
  WHERE category = ? AND published_at >= ?
`);

const updateAlsoCoveredStmt = db.prepare(`
  UPDATE articles SET metadata_json = ?, last_verified_at = ? WHERE id = ?
`);

function saveCuratedArticles(source: SourceConfig, rawItems: RawFeedItem[]): number {
  const now = new Date().toISOString();
  const threeDaysAgo = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const recentRows = findRecentByCategoryStmt.all(source.category, threeDaysAgo) as Array<{
    id: number;
    title_fingerprint: string;
    source_id: string;
    source_name: string;
    url: string;
    relevance_score: number;
    metadata_json: string;
  }>;

  let savedCount = 0;

  const tx = db.transaction(() => {
    for (const item of rawItems) {
      const curated = curateArticle(item, source);
      if (!curated.accepted) continue;

      const canonicalUrl = normalizeCanonicalUrl(item.url);

      // Cross-source story deduplication (Jaccard similarity >= 0.68 within 72h)
      const duplicate = recentRows.find(
        (row) =>
          row.source_id !== source.id &&
          jaccardSimilarity(row.title_fingerprint, curated.titleFingerprint) >= 0.68
      );

      if (duplicate) {
        let existingMeta: ArticleMetadata = {};
        try {
          existingMeta = JSON.parse(duplicate.metadata_json || '{}');
        } catch {
          existingMeta = {};
        }
        const covered: AlsoCoveredBy[] = existingMeta.alsoCoveredBy || [];
        if (!covered.some((c) => c.sourceName === source.name)) {
          covered.push({ sourceName: source.name, url: item.url });
          existingMeta.alsoCoveredBy = covered.slice(0, 3);
          updateAlsoCoveredStmt.run(JSON.stringify(existingMeta), now, duplicate.id);
        }
        continue;
      }

      insertArticleStmt.run({
        canonicalUrl,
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
        tagsJson: JSON.stringify(curated.tags),
        relevanceScore: curated.relevanceScore,
        metadataJson: JSON.stringify(curated.metadata),
        now,
      });

      recentRows.push({
        id: -1,
        title_fingerprint: curated.titleFingerprint,
        source_id: source.id,
        source_name: source.name,
        url: item.url,
        relevance_score: curated.relevanceScore,
        metadata_json: JSON.stringify(curated.metadata),
      });

      savedCount++;
    }
  });

  tx();
  return savedCount;
}

const upsertRentalStmt = db.prepare(`
  INSERT INTO rental_properties (
    canonical_url, listing_url, source_name, title, address, suburb, postcode,
    weekly_price, price_text, bedrooms, bathrooms, parking, property_type,
    image_url, inspection_date, listed_date, last_verified_at, is_active
  ) VALUES (
    @canonicalUrl, @listingUrl, @sourceName, @title, @address, @suburb, @postcode,
    @weeklyPrice, @priceText, @bedrooms, @bathrooms, @parking, @propertyType,
    @imageUrl, @inspectionDate, @listedDate, @now, 1
  )
  ON CONFLICT(canonical_url) DO UPDATE SET
    title = excluded.title,
    address = excluded.address,
    suburb = excluded.suburb,
    weekly_price = excluded.weekly_price,
    price_text = excluded.price_text,
    bedrooms = COALESCE(excluded.bedrooms, rental_properties.bedrooms),
    bathrooms = COALESCE(excluded.bathrooms, rental_properties.bathrooms),
    parking = COALESCE(excluded.parking, rental_properties.parking),
    property_type = excluded.property_type,
    image_url = COALESCE(excluded.image_url, rental_properties.image_url),
    inspection_date = COALESCE(excluded.inspection_date, rental_properties.inspection_date),
    last_verified_at = excluded.last_verified_at,
    is_active = 1
`);

function saveRentalListings(sourceName: string, listings: ParsedRental[]): number {
  const now = new Date().toISOString();
  const activeCanonicals = new Set<string>();

  const tx = db.transaction(() => {
    for (const prop of listings) {
      const canonicalUrl = normalizeCanonicalUrl(prop.listingUrl);
      activeCanonicals.add(canonicalUrl);
      upsertRentalStmt.run({
        canonicalUrl,
        listingUrl: prop.listingUrl,
        sourceName: prop.sourceName,
        title: prop.title,
        address: prop.address,
        suburb: prop.suburb,
        postcode: prop.postcode,
        weeklyPrice: prop.weeklyPrice,
        priceText: prop.priceText,
        bedrooms: prop.bedrooms,
        bathrooms: prop.bathrooms,
        parking: prop.parking,
        propertyType: prop.propertyType,
        imageUrl: prop.imageUrl,
        inspectionDate: prop.inspectionDate,
        listedDate: prop.listedDate,
        now,
      });
    }

    // Expire listings from this source that are no longer live
    if (listings.length > 0) {
      const existing = db
        .prepare('SELECT id, canonical_url FROM rental_properties WHERE source_name = ? AND is_active = 1')
        .all(sourceName) as Array<{ id: number; canonical_url: string }>;
      const deactivateStmt = db.prepare('UPDATE rental_properties SET is_active = 0 WHERE id = ?');
      for (const row of existing) {
        if (!activeCanonicals.has(row.canonical_url)) {
          deactivateStmt.run(row.id);
        }
      }
    }
  });

  tx();
  return listings.length;
}

async function ingestSingleSource(source: SourceConfig): Promise<void> {
  const now = new Date().toISOString();
  if (!source.enabled) return;

  if (source.feedType === 'portal-restricted') {
    updateSourceHealthStmt.run({
      id: source.id,
      now,
      status: 'restricted',
      error: 'Automated access blocked by source anti-bot policy; direct links provided.',
      count: 0,
    });
    return;
  }

  try {
    if (source.feedType === 'rental-bourkes') {
      const listings = await fetchBourkesPerthRentals();
      const count = saveRentalListings('Bourkes Perth', listings);
      updateSourceHealthStmt.run({ id: source.id, now, status: 'ok', error: null, count });
      return;
    }

    if (source.feedType === 'rental-xceed') {
      const listings = await fetchXceedPerthRentals();
      const count = saveRentalListings('Xceed Real Estate Perth', listings);
      updateSourceHealthStmt.run({ id: source.id, now, status: 'ok', error: null, count });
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

    const saved = saveCuratedArticles(source, rawItems);
    updateSourceHealthStmt.run({
      id: source.id,
      now,
      status: 'ok',
      error: null,
      count: saved,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Feed fetch failed';
    updateSourceHealthStmt.run({
      id: source.id,
      now,
      status: 'error',
      error: message.slice(0, 180),
      count: 0,
    });
  }
}

/**
 * Runs a full refresh across all enabled sources with bounded concurrency.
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
    const allSources = getAllSources().filter((s) => {
      if (!s.enabled) return false;
      if (targetCategory && targetCategory !== 'all') {
        return s.category === targetCategory;
      }
      return true;
    });

    // Process in batches of 6 to stay fast and respectful
    const batchSize = 6;
    for (let i = 0; i < allSources.length; i += batchSize) {
      const batch = allSources.slice(i, i + batchSize);
      await Promise.allSettled(batch.map((src) => ingestSingleSource(src)));
    }

    // Prune articles older than 45 days unless bookmarked
    const cutoff = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      `DELETE FROM articles
       WHERE published_at < ?
         AND id NOT IN (SELECT article_id FROM bookmarks)`
    ).run(cutoff);

    const finishedAt = new Date().toISOString();
    setAppState('last_refresh_at', finishedAt);

    return {
      refreshedSources: allSources.length,
      lastUpdatedAt: finishedAt,
    };
  } finally {
    refreshInProgress = false;
  }
}
