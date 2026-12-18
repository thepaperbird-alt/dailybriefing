import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { DEFAULT_SOURCES } from './sources.ts';
import { jaccardSimilarity } from './curator.ts';
import { normalizeCanonicalUrl } from './urlSafety.ts';
import type {
  AlsoCoveredBy,
  Article,
  ArticleMetadata,
  MainCategory,
  RentalProperty,
  SourceConfig,
  Subcategory,
} from '../shared/types.ts';

// Minimal SQLite driver shape so we can lazy-import better-sqlite3 only in local mode
interface SqliteStmt {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}
interface SqliteDb {
  pragma(sql: string, opts?: { simple?: boolean }): unknown;
  exec(sql: string): void;
  prepare(sql: string): SqliteStmt;
  transaction<T>(fn: () => T): () => T;
  close(): void;
}

const PG_URL =
  process.env.POSTGRES_URL ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  '';

export const USE_POSTGRES = Boolean(PG_URL && PG_URL.trim().length > 0);

declare global {
  var _dailyBriefcasePgPool: Pool | undefined;
  var _dailyBriefcaseSqlite: SqliteDb | undefined;
}

let initPromise: Promise<void> | null = null;

function getPgPool(): Pool {
  if (!global._dailyBriefcasePgPool) {
    const needsSsl =
      !PG_URL.includes('localhost') && !PG_URL.includes('127.0.0.1');
    global._dailyBriefcasePgPool = new Pool({
      connectionString: PG_URL,
      max: 6,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 15_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : false,
    });
    global._dailyBriefcasePgPool.on('error', (err) => {
      console.error('Unexpected idle Postgres pool error:', err);
    });
  }
  return global._dailyBriefcasePgPool;
}

async function getSqliteDb(): Promise<SqliteDb> {
  if (global._dailyBriefcaseSqlite) return global._dailyBriefcaseSqlite;

  const { default: Database } = await import('better-sqlite3');
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'daily-edit.db');

  const removeFiles = () => {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const file = `${dbPath}${suffix}`;
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {
        // Best-effort cleanup
      }
    }
  };

  try {
    const candidate = new Database(dbPath) as unknown as SqliteDb;
    candidate.pragma('journal_mode = DELETE');
    candidate.pragma('synchronous = NORMAL');
    candidate.pragma('foreign_keys = ON');
    const check = candidate.pragma('quick_check', { simple: true });
    if (check !== 'ok') {
      candidate.close();
      throw new Error(`SQLite quick_check failed: ${String(check)}`);
    }
    global._dailyBriefcaseSqlite = candidate;
    return candidate;
  } catch (err) {
    console.warn('Recovering corrupted local SQLite database:', err);
    removeFiles();
    const fresh = new Database(dbPath) as unknown as SqliteDb;
    fresh.pragma('journal_mode = DELETE');
    fresh.pragma('synchronous = NORMAL');
    fresh.pragma('foreign_keys = ON');
    global._dailyBriefcaseSqlite = fresh;
    return fresh;
  }
}

async function initPostgresSchema(): Promise<void> {
  const pool = getPgPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      site_url TEXT NOT NULL,
      feed_url TEXT NOT NULL,
      feed_type TEXT NOT NULL DEFAULT 'rss',
      category TEXT NOT NULL,
      default_subcategory TEXT NOT NULL DEFAULT 'general',
      authority_weight INTEGER NOT NULL DEFAULT 80,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      access_policy TEXT NOT NULL DEFAULT 'free',
      is_custom BOOLEAN NOT NULL DEFAULT FALSE,
      last_fetched_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'pending',
      last_error TEXT,
      item_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS articles (
      id SERIAL PRIMARY KEY,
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
      relevance_score DOUBLE PRECISION NOT NULL DEFAULT 50,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      access_verified BOOLEAN NOT NULL DEFAULT TRUE,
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
      id SERIAL PRIMARY KEY,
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
      is_active BOOLEAN NOT NULL DEFAULT TRUE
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

  for (const s of DEFAULT_SOURCES) {
    await pool.query(
      `INSERT INTO sources (
        id, name, site_url, feed_url, feed_type, category, default_subcategory,
        authority_weight, enabled, access_policy, is_custom, last_status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, $11)
      ON CONFLICT(id) DO UPDATE SET
        site_url = EXCLUDED.site_url,
        feed_url = EXCLUDED.feed_url,
        feed_type = EXCLUDED.feed_type,
        authority_weight = EXCLUDED.authority_weight,
        access_policy = EXCLUDED.access_policy`,
      [
        s.id,
        s.name,
        s.siteUrl,
        s.feedUrl,
        s.feedType,
        s.category,
        s.defaultSubcategory,
        s.authorityWeight,
        s.enabled,
        s.accessPolicy,
        s.accessPolicy === 'restricted' ? 'restricted' : 'pending',
      ]
    );
  }
}

async function initSqliteSchema(): Promise<void> {
  const sqlite = await getSqliteDb();
  sqlite.exec(`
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

  const upsertStmt = sqlite.prepare(`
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

  const tx = sqlite.transaction(() => {
    for (const s of DEFAULT_SOURCES) {
      upsertStmt.run({
        ...s,
        enabled: s.enabled ? 1 : 0,
        lastStatus: s.accessPolicy === 'restricted' ? 'restricted' : 'pending',
      });
    }
    sqlite.prepare("DELETE FROM articles WHERE source_id = 'the-hindu-cinema'").run();
    sqlite.prepare("DELETE FROM sources WHERE id = 'the-hindu-cinema'").run();
    sqlite
      .prepare(
        "UPDATE articles SET subcategory = 'film' WHERE category = 'films-tv' AND subcategory = 'indian-malayalam'"
      )
      .run();
  });
  tx();
}

export function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (USE_POSTGRES ? initPostgresSchema() : initSqliteSchema()).catch(
      (err) => {
        initPromise = null;
        throw err;
      }
    );
  }
  return initPromise;
}

// =============================================================================
// ROW MAPPERS
// =============================================================================
function mapArticleRow(row: any): Article {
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
    id: Number(row.id),
    canonicalUrl: row.canonical_url,
    url: row.url,
    title: row.title,
    sourceId: row.source_id,
    sourceName: row.source_name,
    author: row.author ?? null,
    publishedAt: row.published_at,
    imageUrl: row.image_url ?? null,
    summary: row.summary,
    category: row.category as MainCategory,
    subcategory: row.subcategory as Subcategory,
    tags,
    relevanceScore: Math.round(Number(row.relevance_score) * 10) / 10,
    metadata,
    accessVerified: Boolean(row.access_verified),
    collectedAt: row.collected_at,
    lastVerifiedAt: row.last_verified_at,
    isBookmarked: Boolean(row.is_bookmarked),
    viewedAt: row.viewed_at ?? null,
  };
}

function mapSourceRow(row: any): SourceConfig {
  return {
    id: row.id,
    name: row.name,
    siteUrl: row.site_url,
    feedUrl: row.feed_url,
    feedType: row.feed_type as SourceConfig['feedType'],
    category: row.category as SourceConfig['category'],
    defaultSubcategory: row.default_subcategory as Subcategory,
    authorityWeight: Number(row.authority_weight),
    enabled: Boolean(row.enabled),
    accessPolicy: row.access_policy as SourceConfig['accessPolicy'],
    isCustom: Boolean(row.is_custom),
    lastFetchedAt: row.last_fetched_at ?? null,
    lastStatus: row.last_status as SourceConfig['lastStatus'],
    lastError: row.last_error ?? null,
    itemCount: Number(row.item_count || 0),
  };
}

function mapRentalRow(row: any): RentalProperty {
  return {
    id: Number(row.id),
    canonicalUrl: row.canonical_url,
    listingUrl: row.listing_url,
    sourceName: row.source_name,
    title: row.title,
    address: row.address,
    suburb: row.suburb,
    postcode: row.postcode ?? null,
    weeklyPrice: row.weekly_price !== null && row.weekly_price !== undefined ? Number(row.weekly_price) : null,
    priceText: row.price_text,
    bedrooms: row.bedrooms !== null && row.bedrooms !== undefined ? Number(row.bedrooms) : null,
    bathrooms: row.bathrooms !== null && row.bathrooms !== undefined ? Number(row.bathrooms) : null,
    parking: row.parking !== null && row.parking !== undefined ? Number(row.parking) : null,
    propertyType: row.property_type as RentalProperty['propertyType'],
    imageUrl: row.image_url ?? null,
    inspectionDate: row.inspection_date ?? null,
    listedDate: row.listed_date ?? null,
    lastVerifiedAt: row.last_verified_at,
    isActive: Boolean(row.is_active),
    isShortlisted: Boolean(row.is_shortlisted),
  };
}

// =============================================================================
// REPOSITORY OPERATIONS
// =============================================================================
export async function getAppState(key: string): Promise<string | null> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const res = await getPgPool().query('SELECT value FROM app_state WHERE key = $1', [key]);
    return res.rows[0]?.value ?? null;
  }
  const sqlite = await getSqliteDb();
  const row = sqlite.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export async function setAppState(key: string, value: string): Promise<void> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    await getPgPool().query(
      'INSERT INTO app_state (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
      [key, value]
    );
    return;
  }
  const sqlite = await getSqliteDb();
  sqlite
    .prepare(
      'INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .run(key, value);
}

export async function getAllSources(): Promise<SourceConfig[]> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const res = await getPgPool().query(
      'SELECT * FROM sources ORDER BY category ASC, authority_weight DESC, name ASC'
    );
    return res.rows.map(mapSourceRow);
  }
  const sqlite = await getSqliteDb();
  const rows = sqlite
    .prepare('SELECT * FROM sources ORDER BY category ASC, authority_weight DESC, name ASC')
    .all();
  return rows.map(mapSourceRow);
}

export async function getArticleCount(): Promise<number> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const res = await getPgPool().query('SELECT COUNT(*)::int AS c FROM articles');
    return res.rows[0]?.c ?? 0;
  }
  const sqlite = await getSqliteDb();
  const row = sqlite.prepare('SELECT COUNT(*) AS c FROM articles').get() as { c: number };
  return row.c;
}

export async function getActiveRentalCount(): Promise<number> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const res = await getPgPool().query(
      'SELECT COUNT(*)::int AS c FROM rental_properties WHERE is_active = TRUE'
    );
    return res.rows[0]?.c ?? 0;
  }
  const sqlite = await getSqliteDb();
  const row = sqlite
    .prepare('SELECT COUNT(*) AS c FROM rental_properties WHERE is_active = 1')
    .get() as { c: number };
  return row.c;
}

export interface ArticleQueryOptions {
  category: string;
  subcategory: string;
  search: string;
  sourceId: string;
  dateRange: string;
  sort: 'relevant' | 'latest';
  limit: number;
  offset: number;
}

const VALID_CATEGORIES = new Set<MainCategory>([
  'design',
  'films-tv',
  'games',
  'ai',
  'australia',
]);

function interleaveDailyBrief(
  buckets: Map<MainCategory, any[]>,
  limit: number,
  featuredBlogRows: any[] = []
): any[] {
  const categoriesOrder: MainCategory[] = ['design', 'ai', 'films-tv', 'games'];
  const rhythm: MainCategory[] = [
    'design',
    'ai',
    'design',
    'films-tv',
    'games',
    'films-tv',
    'ai',
    'design',
    'games',
    'films-tv',
    'ai',
    'design',
  ];

  const picked: any[] = [];
  const pickedIds = new Set<number>();
  const takeFrom = (cat: MainCategory) => {
    const list = buckets.get(cat);
    if (!list) return;
    while (list.length > 0) {
      const next = list.shift();
      const id = Number(next?.id);
      if (next && !pickedIds.has(id)) {
        picked.push(next);
        pickedIds.add(id);
        return;
      }
    }
  };

  for (const cat of rhythm) takeFrom(cat);

  let progress = true;
  while (picked.length < limit && progress) {
    progress = false;
    for (const cat of categoriesOrder) {
      if (picked.length >= limit) break;
      const before = picked.length;
      takeFrom(cat);
      if (picked.length > before) progress = true;
    }
  }

  // Feature one personal blog essay prominently in the front-page grid (Editor's Dispatch slot)
  if (featuredBlogRows.length > 0) {
    const blogPick = featuredBlogRows[0];
    const blogId = Number(blogPick?.id);
    const alreadyTopIndex = picked.findIndex((r) => Number(r?.id) === blogId);
    if (alreadyTopIndex > 7 || alreadyTopIndex === -1) {
      if (alreadyTopIndex > -1) picked.splice(alreadyTopIndex, 1);
      const insertAt = Math.min(6, picked.length);
      picked.splice(insertAt, 0, blogPick);
      pickedIds.add(blogId);
    }
  }

  return picked.slice(0, limit);
}

export async function queryArticles(
  opts: ArticleQueryOptions
): Promise<{ articles: Article[]; total: number }> {
  await ensureInitialized();
  const isDailyBriefMix =
    opts.category === 'all' &&
    opts.subcategory === 'all' &&
    opts.sourceId === 'all' &&
    opts.search.length === 0 &&
    opts.sort === 'relevant' &&
    opts.offset === 0;

  const orderSql =
    opts.sort === 'latest'
      ? 'a.published_at DESC, a.relevance_score DESC'
      : 'a.relevance_score DESC, a.published_at DESC';

  if (USE_POSTGRES) {
    const pool = getPgPool();
    const clauses: string[] = ['a.access_verified = TRUE'];
    const params: unknown[] = [];
    const addParam = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };

    if (opts.category !== 'all' && VALID_CATEGORIES.has(opts.category as MainCategory)) {
      clauses.push(`a.category = ${addParam(opts.category)}`);
    } else if (opts.category === 'all') {
      clauses.push("a.category IN ('design', 'films-tv', 'games', 'ai')");
    }

    if (opts.subcategory && opts.subcategory !== 'all') {
      clauses.push(`a.subcategory = ${addParam(opts.subcategory)}`);
    }
    if (opts.sourceId && opts.sourceId !== 'all') {
      clauses.push(`a.source_id = ${addParam(opts.sourceId)}`);
    }
    if (opts.dateRange === 'today') {
      clauses.push(`a.published_at >= ${addParam(new Date(Date.now() - 24 * 3600_000).toISOString())}`);
    } else if (opts.dateRange === 'week') {
      clauses.push(`a.published_at >= ${addParam(new Date(Date.now() - 7 * 24 * 3600_000).toISOString())}`);
    } else if (opts.dateRange === 'month') {
      clauses.push(`a.published_at >= ${addParam(new Date(Date.now() - 30 * 24 * 3600_000).toISOString())}`);
    }
    if (opts.search.length > 0) {
      const p = addParam(`%${opts.search}%`);
      clauses.push(
        `(a.title ILIKE ${p} OR a.summary ILIKE ${p} OR a.source_name ILIKE ${p} OR COALESCE(a.author, '') ILIKE ${p} OR a.tags_json ILIKE ${p})`
      );
    }
    clauses.push(
      'EXISTS (SELECT 1 FROM sources s WHERE s.id = a.source_id AND s.enabled = TRUE)'
    );

    const whereSql = clauses.join(' AND ');
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS count FROM articles a WHERE ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.count ?? 0;

    const baseSelect = `SELECT a.*,
        CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
        rv.viewed_at AS viewed_at
      FROM articles a
      LEFT JOIN bookmarks b ON b.article_id = a.id
      LEFT JOIN recently_viewed rv ON rv.article_id = a.id`;

    if (isDailyBriefMix) {
      const cats: MainCategory[] = ['design', 'ai', 'films-tv', 'games'];
      const buckets = new Map<MainCategory, any[]>();
      for (const cat of cats) {
        const catParams = [...params, cat];
        const catRes = await pool.query(
          `${baseSelect} WHERE ${whereSql} AND a.category = $${catParams.length} ORDER BY ${orderSql} LIMIT 18`,
          catParams
        );
        buckets.set(cat, catRes.rows);
      }
      const blogRes = await pool.query(
        `${baseSelect} WHERE ${whereSql} AND a.source_id = 'mahesh-ravi-blog' ORDER BY a.relevance_score DESC, a.published_at ASC LIMIT 3`,
        params
      );
      return {
        articles: interleaveDailyBrief(buckets, opts.limit, blogRes.rows).map(mapArticleRow),
        total,
      };
    }

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rowsRes = await pool.query(
      `${baseSelect} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, opts.limit, opts.offset]
    );
    return { articles: rowsRes.rows.map(mapArticleRow), total };
  }

  // Local SQLite path
  const sqlite = await getSqliteDb();
  const clauses: string[] = ['a.access_verified = 1'];
  const params: unknown[] = [];

  if (opts.category !== 'all' && VALID_CATEGORIES.has(opts.category as MainCategory)) {
    clauses.push('a.category = ?');
    params.push(opts.category);
  } else if (opts.category === 'all') {
    clauses.push("a.category IN ('design', 'films-tv', 'games', 'ai')");
  }
  if (opts.subcategory && opts.subcategory !== 'all') {
    clauses.push('a.subcategory = ?');
    params.push(opts.subcategory);
  }
  if (opts.sourceId && opts.sourceId !== 'all') {
    clauses.push('a.source_id = ?');
    params.push(opts.sourceId);
  }
  if (opts.dateRange === 'today') {
    clauses.push('a.published_at >= ?');
    params.push(new Date(Date.now() - 24 * 3600_000).toISOString());
  } else if (opts.dateRange === 'week') {
    clauses.push('a.published_at >= ?');
    params.push(new Date(Date.now() - 7 * 24 * 3600_000).toISOString());
  } else if (opts.dateRange === 'month') {
    clauses.push('a.published_at >= ?');
    params.push(new Date(Date.now() - 30 * 24 * 3600_000).toISOString());
  }
  if (opts.search.length > 0) {
    const pattern = `%${opts.search}%`;
    clauses.push(
      '(a.title LIKE ? OR a.summary LIKE ? OR a.source_name LIKE ? OR a.author LIKE ? OR a.tags_json LIKE ?)'
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }
  clauses.push(
    'EXISTS (SELECT 1 FROM sources s WHERE s.id = a.source_id AND s.enabled = 1)'
  );

  const whereSql = clauses.join(' AND ');
  const totalRow = sqlite
    .prepare(`SELECT COUNT(*) AS count FROM articles a WHERE ${whereSql}`)
    .get(...params) as { count: number };

  const baseSelect = `SELECT a.*,
      CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
      rv.viewed_at AS viewed_at
    FROM articles a
    LEFT JOIN bookmarks b ON b.article_id = a.id
    LEFT JOIN recently_viewed rv ON rv.article_id = a.id`;

  if (isDailyBriefMix) {
    const cats: MainCategory[] = ['design', 'ai', 'films-tv', 'games'];
    const buckets = new Map<MainCategory, any[]>();
    for (const cat of cats) {
      const catRows = sqlite
        .prepare(
          `${baseSelect} WHERE ${whereSql} AND a.category = ? ORDER BY ${orderSql} LIMIT 18`
        )
        .all(...params, cat);
      buckets.set(cat, catRows);
    }
    const blogRows = sqlite
      .prepare(
        `${baseSelect} WHERE ${whereSql} AND a.source_id = 'mahesh-ravi-blog' ORDER BY a.relevance_score DESC, a.published_at ASC LIMIT 3`
      )
      .all(...params);
    return {
      articles: interleaveDailyBrief(buckets, opts.limit, blogRows).map(mapArticleRow),
      total: totalRow.count,
    };
  }

  const rows = sqlite
    .prepare(`${baseSelect} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
    .all(...params, opts.limit, opts.offset);
  return { articles: rows.map(mapArticleRow), total: totalRow.count };
}

export async function getBookmarks(): Promise<Article[]> {
  await ensureInitialized();
  const sql = `SELECT a.*, 1 AS is_bookmarked, rv.viewed_at AS viewed_at
    FROM bookmarks b
    INNER JOIN articles a ON a.id = b.article_id
    LEFT JOIN recently_viewed rv ON rv.article_id = a.id
    ORDER BY b.saved_at DESC`;
  if (USE_POSTGRES) {
    const res = await getPgPool().query(sql);
    return res.rows.map(mapArticleRow);
  }
  const sqlite = await getSqliteDb();
  return sqlite.prepare(sql).all().map(mapArticleRow);
}

export async function toggleBookmark(
  articleId: number
): Promise<{ found: boolean; isBookmarked: boolean }> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const pool = getPgPool();
    const art = await pool.query('SELECT id FROM articles WHERE id = $1', [articleId]);
    if (art.rowCount === 0) return { found: false, isBookmarked: false };
    const existing = await pool.query(
      'SELECT article_id FROM bookmarks WHERE article_id = $1',
      [articleId]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      await pool.query('DELETE FROM bookmarks WHERE article_id = $1', [articleId]);
      return { found: true, isBookmarked: false };
    }
    await pool.query('INSERT INTO bookmarks (article_id, saved_at) VALUES ($1, $2)', [
      articleId,
      new Date().toISOString(),
    ]);
    return { found: true, isBookmarked: true };
  }

  const sqlite = await getSqliteDb();
  const exists = sqlite.prepare('SELECT id FROM articles WHERE id = ?').get(articleId);
  if (!exists) return { found: false, isBookmarked: false };
  const current = sqlite
    .prepare('SELECT article_id FROM bookmarks WHERE article_id = ?')
    .get(articleId);
  if (current) {
    sqlite.prepare('DELETE FROM bookmarks WHERE article_id = ?').run(articleId);
    return { found: true, isBookmarked: false };
  }
  sqlite
    .prepare('INSERT INTO bookmarks (article_id, saved_at) VALUES (?, ?)')
    .run(articleId, new Date().toISOString());
  return { found: true, isBookmarked: true };
}

export async function getRecentArticles(): Promise<Article[]> {
  await ensureInitialized();
  const sql = `SELECT a.*,
      CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
      rv.viewed_at AS viewed_at
    FROM recently_viewed rv
    INNER JOIN articles a ON a.id = rv.article_id
    LEFT JOIN bookmarks b ON b.article_id = a.id
    ORDER BY rv.viewed_at DESC
    LIMIT 20`;
  if (USE_POSTGRES) {
    const res = await getPgPool().query(sql);
    return res.rows.map(mapArticleRow);
  }
  const sqlite = await getSqliteDb();
  return sqlite.prepare(sql).all().map(mapArticleRow);
}

export async function recordRecentView(articleId: number): Promise<boolean> {
  await ensureInitialized();
  const now = new Date().toISOString();
  if (USE_POSTGRES) {
    const pool = getPgPool();
    const art = await pool.query('SELECT id FROM articles WHERE id = $1', [articleId]);
    if (art.rowCount === 0) return false;
    await pool.query(
      `INSERT INTO recently_viewed (article_id, viewed_at)
       VALUES ($1, $2)
       ON CONFLICT(article_id) DO UPDATE SET viewed_at = EXCLUDED.viewed_at`,
      [articleId, now]
    );
    return true;
  }
  const sqlite = await getSqliteDb();
  const exists = sqlite.prepare('SELECT id FROM articles WHERE id = ?').get(articleId);
  if (!exists) return false;
  sqlite
    .prepare(
      `INSERT INTO recently_viewed (article_id, viewed_at)
       VALUES (?, ?)
       ON CONFLICT(article_id) DO UPDATE SET viewed_at = excluded.viewed_at`
    )
    .run(articleId, now);
  return true;
}

export interface RentalQueryOptions {
  suburb: string;
  minPrice: number;
  maxPrice: number;
  minBeds: number;
  propertyType: string;
  shortlistedOnly: boolean;
  sort: string;
}

export async function queryRentals(opts: RentalQueryOptions): Promise<{
  properties: RentalProperty[];
  suburbs: string[];
  activeSources: string[];
}> {
  await ensureInitialized();
  let orderSql = 'r.weekly_price ASC NULLS LAST, r.last_verified_at DESC';
  if (opts.sort === 'price_desc') orderSql = 'r.weekly_price DESC NULLS LAST';
  else if (opts.sort === 'newest') orderSql = 'r.last_verified_at DESC, r.id DESC';

  if (USE_POSTGRES) {
    const pool = getPgPool();
    const clauses: string[] = ['r.is_active = TRUE'];
    const params: unknown[] = [];
    const addParam = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };

    if (opts.suburb && opts.suburb !== 'all') {
      const p = addParam(`%${opts.suburb}%`);
      clauses.push(`(r.suburb ILIKE ${p} OR r.address ILIKE ${p})`);
    }
    if (opts.minPrice > 0) clauses.push(`r.weekly_price >= ${addParam(opts.minPrice)}`);
    if (opts.maxPrice > 0) clauses.push(`r.weekly_price <= ${addParam(opts.maxPrice)}`);
    if (opts.minBeds > 0) clauses.push(`r.bedrooms >= ${addParam(opts.minBeds)}`);
    if (opts.propertyType && opts.propertyType !== 'all') {
      if (opts.propertyType === 'Apartment') {
        clauses.push("r.property_type IN ('Apartment', 'Unit')");
      } else if (opts.propertyType === 'House') {
        clauses.push("r.property_type IN ('House', 'Townhouse', 'Villa')");
      } else {
        clauses.push(`r.property_type = ${addParam(opts.propertyType)}`);
      }
    }
    if (opts.shortlistedOnly) clauses.push('ps.property_id IS NOT NULL');

    const [rowsRes, subRes, srcRes] = await Promise.all([
      pool.query(
        `SELECT r.*,
                CASE WHEN ps.property_id IS NOT NULL THEN 1 ELSE 0 END AS is_shortlisted
         FROM rental_properties r
         LEFT JOIN property_shortlist ps ON ps.property_id = r.id
         WHERE ${clauses.join(' AND ')}
         ORDER BY ${orderSql}
         LIMIT 100`,
        params
      ),
      pool.query(
        "SELECT DISTINCT suburb FROM rental_properties WHERE is_active = TRUE AND suburb <> '' ORDER BY suburb ASC"
      ),
      pool.query(
        'SELECT DISTINCT source_name FROM rental_properties WHERE is_active = TRUE ORDER BY source_name ASC'
      ),
    ]);

    return {
      properties: rowsRes.rows.map(mapRentalRow),
      suburbs: subRes.rows.map((r) => r.suburb),
      activeSources: srcRes.rows.map((r) => r.source_name),
    };
  }

  const sqlite = await getSqliteDb();
  const clauses: string[] = ['r.is_active = 1'];
  const params: unknown[] = [];

  if (opts.suburb && opts.suburb !== 'all') {
    clauses.push('(LOWER(r.suburb) LIKE LOWER(?) OR LOWER(r.address) LIKE LOWER(?))');
    params.push(`%${opts.suburb}%`, `%${opts.suburb}%`);
  }
  if (opts.minPrice > 0) {
    clauses.push('r.weekly_price >= ?');
    params.push(opts.minPrice);
  }
  if (opts.maxPrice > 0) {
    clauses.push('r.weekly_price <= ?');
    params.push(opts.maxPrice);
  }
  if (opts.minBeds > 0) {
    clauses.push('r.bedrooms >= ?');
    params.push(opts.minBeds);
  }
  if (opts.propertyType && opts.propertyType !== 'all') {
    if (opts.propertyType === 'Apartment') {
      clauses.push("r.property_type IN ('Apartment', 'Unit')");
    } else if (opts.propertyType === 'House') {
      clauses.push("r.property_type IN ('House', 'Townhouse', 'Villa')");
    } else {
      clauses.push('r.property_type = ?');
      params.push(opts.propertyType);
    }
  }
  if (opts.shortlistedOnly) clauses.push('ps.property_id IS NOT NULL');

  const rows = sqlite
    .prepare(
      `SELECT r.*,
              CASE WHEN ps.property_id IS NOT NULL THEN 1 ELSE 0 END AS is_shortlisted
       FROM rental_properties r
       LEFT JOIN property_shortlist ps ON ps.property_id = r.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY ${orderSql}
       LIMIT 100`
    )
    .all(...params);
  const subRows = sqlite
    .prepare(
      'SELECT DISTINCT suburb FROM rental_properties WHERE is_active = 1 AND suburb != "" ORDER BY suburb ASC'
    )
    .all() as Array<{ suburb: string }>;
  const srcRows = sqlite
    .prepare(
      'SELECT DISTINCT source_name FROM rental_properties WHERE is_active = 1 ORDER BY source_name ASC'
    )
    .all() as Array<{ source_name: string }>;

  return {
    properties: rows.map(mapRentalRow),
    suburbs: subRows.map((s) => s.suburb),
    activeSources: srcRows.map((s) => s.source_name),
  };
}

export async function toggleRentalShortlist(
  propertyId: number
): Promise<{ found: boolean; isShortlisted: boolean }> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const pool = getPgPool();
    const exists = await pool.query('SELECT id FROM rental_properties WHERE id = $1', [
      propertyId,
    ]);
    if (exists.rowCount === 0) return { found: false, isShortlisted: false };
    const cur = await pool.query(
      'SELECT property_id FROM property_shortlist WHERE property_id = $1',
      [propertyId]
    );
    if (cur.rowCount && cur.rowCount > 0) {
      await pool.query('DELETE FROM property_shortlist WHERE property_id = $1', [propertyId]);
      return { found: true, isShortlisted: false };
    }
    await pool.query(
      'INSERT INTO property_shortlist (property_id, saved_at) VALUES ($1, $2)',
      [propertyId, new Date().toISOString()]
    );
    return { found: true, isShortlisted: true };
  }

  const sqlite = await getSqliteDb();
  const exists = sqlite.prepare('SELECT id FROM rental_properties WHERE id = ?').get(propertyId);
  if (!exists) return { found: false, isShortlisted: false };
  const current = sqlite
    .prepare('SELECT property_id FROM property_shortlist WHERE property_id = ?')
    .get(propertyId);
  if (current) {
    sqlite.prepare('DELETE FROM property_shortlist WHERE property_id = ?').run(propertyId);
    return { found: true, isShortlisted: false };
  }
  sqlite
    .prepare('INSERT INTO property_shortlist (property_id, saved_at) VALUES (?, ?)')
    .run(propertyId, new Date().toISOString());
  return { found: true, isShortlisted: true };
}

export async function setSourceEnabled(id: string, enabled: boolean): Promise<boolean> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const res = await getPgPool().query(
      'UPDATE sources SET enabled = $1 WHERE id = $2',
      [enabled, id]
    );
    return (res.rowCount ?? 0) > 0;
  }
  const sqlite = await getSqliteDb();
  const res = sqlite
    .prepare('UPDATE sources SET enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, id);
  return res.changes > 0;
}

export async function addCustomSource(input: {
  id: string;
  name: string;
  siteUrl: string;
  feedUrl: string;
  category: MainCategory;
}): Promise<void> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    await getPgPool().query(
      `INSERT INTO sources (
        id, name, site_url, feed_url, feed_type, category, default_subcategory,
        authority_weight, enabled, access_policy, is_custom, last_status
      ) VALUES ($1, $2, $3, $4, 'rss', $5, 'general', 85, TRUE, 'free', TRUE, 'pending')`,
      [input.id, input.name, input.siteUrl, input.feedUrl, input.category]
    );
    return;
  }
  const sqlite = await getSqliteDb();
  sqlite
    .prepare(
      `INSERT INTO sources (
        id, name, site_url, feed_url, feed_type, category, default_subcategory,
        authority_weight, enabled, access_policy, is_custom, last_status
      ) VALUES (?, ?, ?, ?, 'rss', ?, 'general', 85, 1, 'free', 1, 'pending')`
    )
    .run(input.id, input.name, input.siteUrl, input.feedUrl, input.category);
}

export async function deleteCustomSource(
  id: string
): Promise<'deleted' | 'not_found' | 'not_custom'> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    const pool = getPgPool();
    const res = await pool.query('SELECT id, is_custom FROM sources WHERE id = $1', [id]);
    if (res.rowCount === 0) return 'not_found';
    if (!res.rows[0].is_custom) return 'not_custom';
    await pool.query('DELETE FROM articles WHERE source_id = $1', [id]);
    await pool.query('DELETE FROM sources WHERE id = $1', [id]);
    return 'deleted';
  }
  const sqlite = await getSqliteDb();
  const row = sqlite.prepare('SELECT id, is_custom FROM sources WHERE id = ?').get(id) as
    | { id: string; is_custom: number }
    | undefined;
  if (!row) return 'not_found';
  if (!row.is_custom) return 'not_custom';
  sqlite.prepare('DELETE FROM articles WHERE source_id = ?').run(id);
  sqlite.prepare('DELETE FROM sources WHERE id = ?').run(id);
  return 'deleted';
}

export async function updateSourceHealth(
  id: string,
  status: 'ok' | 'error' | 'restricted',
  error: string | null,
  count: number
): Promise<void> {
  await ensureInitialized();
  const now = new Date().toISOString();
  if (USE_POSTGRES) {
    await getPgPool().query(
      `UPDATE sources
       SET last_fetched_at = $1, last_status = $2, last_error = $3, item_count = $4
       WHERE id = $5`,
      [now, status, error, count, id]
    );
    return;
  }
  const sqlite = await getSqliteDb();
  sqlite
    .prepare(
      `UPDATE sources
       SET last_fetched_at = ?, last_status = ?, last_error = ?, item_count = ?
       WHERE id = ?`
    )
    .run(now, status, error, count, id);
}

export interface StorableArticle {
  canonicalUrl: string;
  url: string;
  title: string;
  titleFingerprint: string;
  sourceId: string;
  sourceName: string;
  author: string | null;
  publishedAt: string;
  imageUrl: string | null;
  summary: string;
  category: string;
  subcategory: string;
  tags: string[];
  relevanceScore: number;
  metadata: ArticleMetadata;
}

export async function clearUnbookmarkedArticlesForSource(sourceId: string): Promise<void> {
  await ensureInitialized();
  if (USE_POSTGRES) {
    await getPgPool().query(
      `DELETE FROM articles
       WHERE source_id = $1
         AND id NOT IN (SELECT article_id FROM bookmarks)`,
      [sourceId]
    );
    return;
  }
  const sqlite = await getSqliteDb();
  sqlite
    .prepare(
      `DELETE FROM articles
       WHERE source_id = ?
         AND id NOT IN (SELECT article_id FROM bookmarks)`
    )
    .run(sourceId);
}

export async function saveCuratedArticlesBatch(
  source: SourceConfig,
  items: StorableArticle[]
): Promise<number> {
  await ensureInitialized();
  if (items.length === 0) return 0;

  const now = new Date().toISOString();
  const threeDaysAgo = new Date(Date.now() - 72 * 3600_000).toISOString();

  if (USE_POSTGRES) {
    const pool = getPgPool();
    const recentRes = await pool.query(
      `SELECT id, title_fingerprint, source_id, source_name, url, metadata_json
       FROM articles WHERE category = $1 AND published_at >= $2`,
      [source.category, threeDaysAgo]
    );
    const recentRows = recentRes.rows;
    let savedCount = 0;

    for (const item of items) {
      const duplicate = recentRows.find(
        (row) =>
          row.source_id !== source.id &&
          jaccardSimilarity(row.title_fingerprint, item.titleFingerprint) >= 0.68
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
          await pool.query(
            'UPDATE articles SET metadata_json = $1, last_verified_at = $2 WHERE id = $3',
            [JSON.stringify(existingMeta), now, duplicate.id]
          );
        }
        continue;
      }

      await pool.query(
        `INSERT INTO articles (
          canonical_url, url, title, title_fingerprint, source_id, source_name,
          author, published_at, image_url, summary, category, subcategory,
          tags_json, relevance_score, metadata_json, access_verified,
          collected_at, last_verified_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12,
          $13, $14, $15, TRUE,
          $16, $16
        )
        ON CONFLICT(canonical_url) DO UPDATE SET
          title = EXCLUDED.title,
          image_url = COALESCE(EXCLUDED.image_url, articles.image_url),
          summary = EXCLUDED.summary,
          relevance_score = EXCLUDED.relevance_score,
          tags_json = EXCLUDED.tags_json,
          metadata_json = EXCLUDED.metadata_json,
          last_verified_at = EXCLUDED.last_verified_at`,
        [
          item.canonicalUrl,
          item.url,
          item.title,
          item.titleFingerprint,
          item.sourceId,
          item.sourceName,
          item.author,
          item.publishedAt,
          item.imageUrl,
          item.summary,
          item.category,
          item.subcategory,
          JSON.stringify(item.tags),
          item.relevanceScore,
          JSON.stringify(item.metadata),
          now,
        ]
      );
      recentRows.push({
        id: -1,
        title_fingerprint: item.titleFingerprint,
        source_id: source.id,
        source_name: source.name,
        url: item.url,
        metadata_json: JSON.stringify(item.metadata),
      });
      savedCount++;
    }
    return savedCount;
  }

  const sqlite = await getSqliteDb();
  const recentRows = sqlite
    .prepare(
      `SELECT id, title_fingerprint, source_id, source_name, url, metadata_json
       FROM articles WHERE category = ? AND published_at >= ?`
    )
    .all(source.category, threeDaysAgo) as any[];

  const insertStmt = sqlite.prepare(`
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
  const updateDupStmt = sqlite.prepare(
    'UPDATE articles SET metadata_json = ?, last_verified_at = ? WHERE id = ?'
  );

  let savedCount = 0;
  const tx = sqlite.transaction(() => {
    for (const item of items) {
      const duplicate = recentRows.find(
        (row) =>
          row.source_id !== source.id &&
          jaccardSimilarity(row.title_fingerprint, item.titleFingerprint) >= 0.68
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
          updateDupStmt.run(JSON.stringify(existingMeta), now, duplicate.id);
        }
        continue;
      }

      insertStmt.run({
        canonicalUrl: item.canonicalUrl,
        url: item.url,
        title: item.title,
        titleFingerprint: item.titleFingerprint,
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        author: item.author,
        publishedAt: item.publishedAt,
        imageUrl: item.imageUrl,
        summary: item.summary,
        category: item.category,
        subcategory: item.subcategory,
        tagsJson: JSON.stringify(item.tags),
        relevanceScore: item.relevanceScore,
        metadataJson: JSON.stringify(item.metadata),
        now,
      });
      recentRows.push({
        id: -1,
        title_fingerprint: item.titleFingerprint,
        source_id: source.id,
        source_name: source.name,
        url: item.url,
        metadata_json: JSON.stringify(item.metadata),
      });
      savedCount++;
    }
  });
  tx();
  return savedCount;
}

export interface StorableRental {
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

export async function saveRentalListingsBatch(
  sourceName: string,
  listings: StorableRental[]
): Promise<number> {
  await ensureInitialized();
  const now = new Date().toISOString();
  const activeCanonicals = new Set<string>();

  if (USE_POSTGRES) {
    const pool = getPgPool();
    for (const prop of listings) {
      const canonicalUrl = normalizeCanonicalUrl(prop.listingUrl);
      activeCanonicals.add(canonicalUrl);
      await pool.query(
        `INSERT INTO rental_properties (
          canonical_url, listing_url, source_name, title, address, suburb, postcode,
          weekly_price, price_text, bedrooms, bathrooms, parking, property_type,
          image_url, inspection_date, listed_date, last_verified_at, is_active
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, TRUE
        )
        ON CONFLICT(canonical_url) DO UPDATE SET
          title = EXCLUDED.title,
          address = EXCLUDED.address,
          suburb = EXCLUDED.suburb,
          weekly_price = EXCLUDED.weekly_price,
          price_text = EXCLUDED.price_text,
          bedrooms = COALESCE(EXCLUDED.bedrooms, rental_properties.bedrooms),
          bathrooms = COALESCE(EXCLUDED.bathrooms, rental_properties.bathrooms),
          parking = COALESCE(EXCLUDED.parking, rental_properties.parking),
          property_type = EXCLUDED.property_type,
          image_url = COALESCE(EXCLUDED.image_url, rental_properties.image_url),
          inspection_date = COALESCE(EXCLUDED.inspection_date, rental_properties.inspection_date),
          last_verified_at = EXCLUDED.last_verified_at,
          is_active = TRUE`,
        [
          canonicalUrl,
          prop.listingUrl,
          prop.sourceName,
          prop.title,
          prop.address,
          prop.suburb,
          prop.postcode,
          prop.weeklyPrice,
          prop.priceText,
          prop.bedrooms,
          prop.bathrooms,
          prop.parking,
          prop.propertyType,
          prop.imageUrl,
          prop.inspectionDate,
          prop.listedDate,
          now,
        ]
      );
    }

    if (listings.length > 0) {
      const existing = await pool.query(
        'SELECT id, canonical_url FROM rental_properties WHERE source_name = $1 AND is_active = TRUE',
        [sourceName]
      );
      for (const row of existing.rows) {
        if (!activeCanonicals.has(row.canonical_url)) {
          await pool.query(
            'UPDATE rental_properties SET is_active = FALSE WHERE id = $1',
            [row.id]
          );
        }
      }
    }
    return listings.length;
  }

  const sqlite = await getSqliteDb();
  const upsertStmt = sqlite.prepare(`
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

  const tx = sqlite.transaction(() => {
    for (const prop of listings) {
      const canonicalUrl = normalizeCanonicalUrl(prop.listingUrl);
      activeCanonicals.add(canonicalUrl);
      upsertStmt.run({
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
    if (listings.length > 0) {
      const existing = sqlite
        .prepare(
          'SELECT id, canonical_url FROM rental_properties WHERE source_name = ? AND is_active = 1'
        )
        .all(sourceName) as Array<{ id: number; canonical_url: string }>;
      const deactivate = sqlite.prepare(
        'UPDATE rental_properties SET is_active = 0 WHERE id = ?'
      );
      for (const row of existing) {
        if (!activeCanonicals.has(row.canonical_url)) {
          deactivate.run(row.id);
        }
      }
    }
  });
  tx();
  return listings.length;
}

export async function pruneOldArticles(days = 45): Promise<void> {
  await ensureInitialized();
  const cutoff = new Date(Date.now() - days * 24 * 3600_000).toISOString();
  if (USE_POSTGRES) {
    await getPgPool().query(
      `DELETE FROM articles
       WHERE published_at < $1
         AND source_id <> 'mahesh-ravi-blog'
         AND id NOT IN (SELECT article_id FROM bookmarks)`,
      [cutoff]
    );
    return;
  }
  const sqlite = await getSqliteDb();
  sqlite
    .prepare(
      `DELETE FROM articles
       WHERE published_at < ?
         AND source_id != 'mahesh-ravi-blog'
         AND id NOT IN (SELECT article_id FROM bookmarks)`
    )
    .run(cutoff);
}
