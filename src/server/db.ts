import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SOURCES } from './sources.ts';
import type {
  Article,
  ArticleMetadata,
  MainCategory,
  RentalProperty,
  SourceConfig,
  Subcategory,
} from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'daily-edit.db');

function removeDbFiles(): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = `${DB_PATH}${suffix}`;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Best-effort cleanup
    }
  }
}

function openResilientDatabase(): Database.Database {
  try {
    const candidate = new Database(DB_PATH);
    // Single-file atomic journal mode prevents WAL sidecar desync across container snapshots
    candidate.pragma('journal_mode = DELETE');
    candidate.pragma('synchronous = NORMAL');
    candidate.pragma('foreign_keys = ON');
    const check = candidate.pragma('quick_check', { simple: true });
    if (check !== 'ok') {
      candidate.close();
      throw new Error(`SQLite integrity check returned: ${String(check)}`);
    }
    return candidate;
  } catch (err) {
    console.warn('Recovering corrupted local SQLite database:', err);
    removeDbFiles();
    const fresh = new Database(DB_PATH);
    fresh.pragma('journal_mode = DELETE');
    fresh.pragma('synchronous = NORMAL');
    fresh.pragma('foreign_keys = ON');
    return fresh;
  }
}

export const db = openResilientDatabase();

// Initialize relational schema
db.exec(`
  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    site_url TEXT NOT NULL,
    feed_url TEXT NOT NULL,
    feed_type TEXT NOT NULL DEFAULT 'rss',
    category TEXT NOT NULL,
    default_subcategory TEXT NOT NULL DEFAULT 'general',
    authority_weight INTEGER NOT NULL DEFAULT 80,
    enabled INTEGER NOT NULL DEFAULT 1,
    access_policy TEXT NOT NULL DEFAULT 'free',
    is_custom INTEGER NOT NULL DEFAULT 0,
    last_fetched_at TEXT,
    last_status TEXT NOT NULL DEFAULT 'pending',
    last_error TEXT,
    item_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_url TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    title_fingerprint TEXT NOT NULL,
    source_id TEXT NOT NULL,
    source_name TEXT NOT NULL,
    author TEXT,
    published_at TEXT NOT NULL,
    image_url TEXT,
    summary TEXT NOT NULL,
    category TEXT NOT NULL,
    subcategory TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    relevance_score REAL NOT NULL DEFAULT 50,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    access_verified INTEGER NOT NULL DEFAULT 1,
    collected_at TEXT NOT NULL,
    last_verified_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_articles_category_score
    ON articles(category, relevance_score DESC, published_at DESC);
  CREATE INDEX IF NOT EXISTS idx_articles_published
    ON articles(published_at DESC);
  CREATE INDEX IF NOT EXISTS idx_articles_fingerprint
    ON articles(title_fingerprint);

  CREATE TABLE IF NOT EXISTS rental_properties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_url TEXT NOT NULL UNIQUE,
    listing_url TEXT NOT NULL,
    source_name TEXT NOT NULL,
    title TEXT NOT NULL,
    address TEXT NOT NULL,
    suburb TEXT NOT NULL,
    postcode TEXT,
    weekly_price INTEGER,
    price_text TEXT NOT NULL,
    bedrooms INTEGER,
    bathrooms INTEGER,
    parking INTEGER,
    property_type TEXT NOT NULL DEFAULT 'Property',
    image_url TEXT,
    inspection_date TEXT,
    listed_date TEXT,
    last_verified_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE INDEX IF NOT EXISTS idx_rentals_active_suburb
    ON rental_properties(is_active, suburb, weekly_price);

  CREATE TABLE IF NOT EXISTS bookmarks (
    article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
    saved_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS property_shortlist (
    property_id INTEGER PRIMARY KEY REFERENCES rental_properties(id) ON DELETE CASCADE,
    saved_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS recently_viewed (
    article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
    viewed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Seed default sources idempotently
const upsertDefaultSource = db.prepare(`
  INSERT INTO sources (
    id, name, site_url, feed_url, feed_type, category, default_subcategory,
    authority_weight, enabled, access_policy, is_custom, last_status
  ) VALUES (
    @id, @name, @siteUrl, @feedUrl, @feedType, @category, @defaultSubcategory,
    @authorityWeight, @enabled, @accessPolicy, 0, @lastStatus
  )
  ON CONFLICT(id) DO UPDATE SET
    site_url = excluded.site_url,
    feed_url = excluded.feed_url,
    feed_type = excluded.feed_type,
    authority_weight = excluded.authority_weight,
    access_policy = excluded.access_policy
`);

const seedSourcesTx = db.transaction(() => {
  for (const s of DEFAULT_SOURCES) {
    upsertDefaultSource.run({
      ...s,
      enabled: s.enabled ? 1 : 0,
      lastStatus: s.accessPolicy === 'restricted' ? 'restricted' : 'pending',
    });
  }
  // Remove retired Indian/Malayalam cinema source & reclassify any legacy rows
  db.prepare("DELETE FROM articles WHERE source_id = 'the-hindu-cinema'").run();
  db.prepare("DELETE FROM sources WHERE id = 'the-hindu-cinema'").run();
  db.prepare(
    "UPDATE articles SET subcategory = 'film' WHERE category = 'films-tv' AND subcategory = 'indian-malayalam'"
  ).run();
});
seedSourcesTx();

// Row mapping helpers
interface RawArticleRow {
  id: number;
  canonical_url: string;
  url: string;
  title: string;
  source_id: string;
  source_name: string;
  author: string | null;
  published_at: string;
  image_url: string | null;
  summary: string;
  category: string;
  subcategory: string;
  tags_json: string;
  relevance_score: number;
  metadata_json: string;
  access_verified: number;
  collected_at: string;
  last_verified_at: string;
  is_bookmarked?: number;
  viewed_at?: string | null;
}

export function mapArticleRow(row: RawArticleRow): Article {
  let tags: string[] = [];
  let metadata: ArticleMetadata = {};
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {
    tags = [];
  }
  try {
    metadata = JSON.parse(row.metadata_json || '{}');
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    canonicalUrl: row.canonical_url,
    url: row.url,
    title: row.title,
    sourceId: row.source_id,
    sourceName: row.source_name,
    author: row.author,
    publishedAt: row.published_at,
    imageUrl: row.image_url,
    summary: row.summary,
    category: row.category as MainCategory,
    subcategory: row.subcategory as Subcategory,
    tags,
    relevanceScore: Math.round(row.relevance_score * 10) / 10,
    metadata,
    accessVerified: Boolean(row.access_verified),
    collectedAt: row.collected_at,
    lastVerifiedAt: row.last_verified_at,
    isBookmarked: Boolean(row.is_bookmarked),
    viewedAt: row.viewed_at ?? null,
  };
}

interface RawSourceRow {
  id: string;
  name: string;
  site_url: string;
  feed_url: string;
  feed_type: string;
  category: string;
  default_subcategory: string;
  authority_weight: number;
  enabled: number;
  access_policy: string;
  is_custom: number;
  last_fetched_at: string | null;
  last_status: string;
  last_error: string | null;
  item_count: number;
}

export function mapSourceRow(row: RawSourceRow): SourceConfig {
  return {
    id: row.id,
    name: row.name,
    siteUrl: row.site_url,
    feedUrl: row.feed_url,
    feedType: row.feed_type as SourceConfig['feedType'],
    category: row.category as SourceConfig['category'],
    defaultSubcategory: row.default_subcategory as Subcategory,
    authorityWeight: row.authority_weight,
    enabled: Boolean(row.enabled),
    accessPolicy: row.access_policy as SourceConfig['accessPolicy'],
    isCustom: Boolean(row.is_custom),
    lastFetchedAt: row.last_fetched_at,
    lastStatus: row.last_status as SourceConfig['lastStatus'],
    lastError: row.last_error,
    itemCount: row.item_count,
  };
}

interface RawRentalRow {
  id: number;
  canonical_url: string;
  listing_url: string;
  source_name: string;
  title: string;
  address: string;
  suburb: string;
  postcode: string | null;
  weekly_price: number | null;
  price_text: string;
  bedrooms: number | null;
  bathrooms: number | null;
  parking: number | null;
  property_type: string;
  image_url: string | null;
  inspection_date: string | null;
  listed_date: string | null;
  last_verified_at: string;
  is_active: number;
  is_shortlisted?: number;
}

export function mapRentalRow(row: RawRentalRow): RentalProperty {
  return {
    id: row.id,
    canonicalUrl: row.canonical_url,
    listingUrl: row.listing_url,
    sourceName: row.source_name,
    title: row.title,
    address: row.address,
    suburb: row.suburb,
    postcode: row.postcode,
    weeklyPrice: row.weekly_price,
    priceText: row.price_text,
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    parking: row.parking,
    propertyType: row.property_type as RentalProperty['propertyType'],
    imageUrl: row.image_url,
    inspectionDate: row.inspection_date,
    listedDate: row.listed_date,
    lastVerifiedAt: row.last_verified_at,
    isActive: Boolean(row.is_active),
    isShortlisted: Boolean(row.is_shortlisted),
  };
}

export function getAppState(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setAppState(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function getAllSources(): SourceConfig[] {
  const rows = db
    .prepare(
      'SELECT * FROM sources ORDER BY category ASC, authority_weight DESC, name ASC'
    )
    .all() as RawSourceRow[];
  return rows.map(mapSourceRow);
}
