import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import {
  db,
  getAllSources,
  getAppState,
  mapArticleRow,
  mapRentalRow,
} from './src/server/db.ts';
import { isRefreshRunning, runFullRefresh } from './src/server/ingestor.ts';
import { isSafePublicUrl, sanitizeExternalUrl } from './src/server/urlSafety.ts';
import type { MainCategory } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const VALID_CATEGORIES = new Set<MainCategory>(['design', 'films-tv', 'games', 'ai', 'australia']);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // ===========================================================================
  // API ROUTES
  // ===========================================================================

  // GET /api/articles — Curated feed with filtering, search, and sorting
  app.get('/api/articles', (req: Request, res: Response) => {
    try {
      const category = typeof req.query.category === 'string' ? req.query.category : 'all';
      const subcategory = typeof req.query.subcategory === 'string' ? req.query.subcategory : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : 'all';
      const dateRange = typeof req.query.dateRange === 'string' ? req.query.dateRange : 'all';
      const sort = req.query.sort === 'latest' ? 'latest' : 'relevant';
      const limit = Math.min(120, Math.max(1, Number(req.query.limit) || 60));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const whereClauses: string[] = ['a.access_verified = 1'];
      const params: unknown[] = [];

      if (category !== 'all' && VALID_CATEGORIES.has(category as MainCategory)) {
        whereClauses.push('a.category = ?');
        params.push(category);
      } else if (category === 'all') {
        // Keep Daily Brief & global search scoped to active menu sections (excluding Australia for now)
        whereClauses.push("a.category IN ('design', 'films-tv', 'games', 'ai')");
      }

      if (subcategory && subcategory !== 'all') {
        whereClauses.push('a.subcategory = ?');
        params.push(subcategory);
      }

      if (sourceId && sourceId !== 'all') {
        whereClauses.push('a.source_id = ?');
        params.push(sourceId);
      }

      if (dateRange === 'today') {
        whereClauses.push('a.published_at >= ?');
        params.push(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      } else if (dateRange === 'week') {
        whereClauses.push('a.published_at >= ?');
        params.push(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
      } else if (dateRange === 'month') {
        whereClauses.push('a.published_at >= ?');
        params.push(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
      }

      if (search.length > 0) {
        const pattern = `%${search}%`;
        whereClauses.push(
          '(a.title LIKE ? OR a.summary LIKE ? OR a.source_name LIKE ? OR a.author LIKE ? OR a.tags_json LIKE ?)'
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }

      // Filter out disabled sources
      whereClauses.push('EXISTS (SELECT 1 FROM sources s WHERE s.id = a.source_id AND s.enabled = 1)');

      const whereSql = whereClauses.join(' AND ');
      const orderSql =
        sort === 'latest'
          ? 'a.published_at DESC, a.relevance_score DESC'
          : 'a.relevance_score DESC, a.published_at DESC';

      const totalRow = db
        .prepare(`SELECT COUNT(*) AS count FROM articles a WHERE ${whereSql}`)
        .get(...params) as { count: number };

      const baseSelect = `SELECT a.*,
                  CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
                  rv.viewed_at AS viewed_at
           FROM articles a
           LEFT JOIN bookmarks b ON b.article_id = a.id
           LEFT JOIN recently_viewed rv ON rv.article_id = a.id`;

      let mappedArticles;

      // On the Daily Brief home view (category=all, relevant sort, no search/source filter),
      // curate a balanced front-page mix bringing key stories from EVERY category into the top edition.
      if (
        category === 'all' &&
        subcategory === 'all' &&
        sourceId === 'all' &&
        search.length === 0 &&
        sort === 'relevant' &&
        offset === 0
      ) {
        const categoriesOrder: MainCategory[] = ['design', 'ai', 'films-tv', 'games'];
        const buckets = new Map<MainCategory, any[]>();
        for (const cat of categoriesOrder) {
          const catRows = db
            .prepare(
              `${baseSelect}
               WHERE ${whereSql} AND a.category = ?
               ORDER BY ${orderSql}
               LIMIT 18`
            )
            .all(...params, cat) as any[];
          buckets.set(cat, catRows);
        }

        // Front-page editorial rhythm (first 12 slots draw from all 4 active categories with Design & AI leading)
        const rhythm: MainCategory[] = [
          'design',     // Hero lead
          'ai',         // Left lead
          'design',     // Right-mid visual 1
          'films-tv',   // Right-mid visual 2
          'games',      // Left secondary (Game Pass)
          'films-tv',   // Right top
          'ai',         // Right spotlight
          'design',     // Left third
          'games',      // Right brief 1
          'films-tv',   // Right brief 2
          'ai',         // Right brief 3
          'design',     // Continuation start
        ];

        const picked: any[] = [];
        const pickedIds = new Set<number>();
        const takeFrom = (cat: MainCategory) => {
          const list = buckets.get(cat);
          if (!list) return;
          while (list.length > 0) {
            const next = list.shift();
            if (next && !pickedIds.has(next.id)) {
              picked.push(next);
              pickedIds.add(next.id);
              return;
            }
          }
        };

        for (const cat of rhythm) {
          takeFrom(cat);
        }

        // Round-robin fill remaining slots up to limit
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

        mappedArticles = picked.map(mapArticleRow);
      } else {
        const rows = db
          .prepare(
            `${baseSelect}
             WHERE ${whereSql}
             ORDER BY ${orderSql}
             LIMIT ? OFFSET ?`
          )
          .all(...params, limit, offset) as any[];
        mappedArticles = rows.map(mapArticleRow);
      }

      const sources = getAllSources();
      const sourcesOnline = sources.filter((s) => s.enabled && s.lastStatus === 'ok').length;
      const sourcesTotal = sources.filter((s) => s.enabled).length;

      res.json({
        articles: mappedArticles,
        total: totalRow.count,
        lastUpdatedAt: getAppState('last_refresh_at'),
        isRefreshing: isRefreshRunning(),
        sourcesOnline,
        sourcesTotal,
      });
    } catch (error) {
      console.error('GET /api/articles failed:', error);
      res.status(500).json({ error: 'Failed to load curated articles.' });
    }
  });

  // GET /api/bookmarks — Reading List
  app.get('/api/bookmarks', (_req: Request, res: Response) => {
    try {
      const rows = db
        .prepare(
          `SELECT a.*, 1 AS is_bookmarked, rv.viewed_at AS viewed_at
           FROM bookmarks b
           INNER JOIN articles a ON a.id = b.article_id
           LEFT JOIN recently_viewed rv ON rv.article_id = a.id
           ORDER BY b.saved_at DESC`
        )
        .all() as any[];
      res.json({ articles: rows.map(mapArticleRow) });
    } catch (error) {
      console.error('GET /api/bookmarks failed:', error);
      res.status(500).json({ error: 'Failed to load bookmarks.' });
    }
  });

  // POST /api/bookmarks/:articleId — Toggle bookmark
  app.post('/api/bookmarks/:articleId', (req: Request, res: Response) => {
    try {
      const articleId = Number.parseInt(req.params.articleId, 10);
      if (!Number.isFinite(articleId) || articleId <= 0) {
        return res.status(400).json({ error: 'Invalid article ID.' });
      }
      const articleExists = db.prepare('SELECT id FROM articles WHERE id = ?').get(articleId);
      if (!articleExists) {
        return res.status(404).json({ error: 'Article not found.' });
      }

      const existing = db
        .prepare('SELECT article_id FROM bookmarks WHERE article_id = ?')
        .get(articleId);

      if (existing) {
        db.prepare('DELETE FROM bookmarks WHERE article_id = ?').run(articleId);
        return res.json({ articleId, isBookmarked: false });
      } else {
        db.prepare('INSERT INTO bookmarks (article_id, saved_at) VALUES (?, ?)').run(
          articleId,
          new Date().toISOString()
        );
        return res.json({ articleId, isBookmarked: true });
      }
    } catch (error) {
      console.error('POST /api/bookmarks failed:', error);
      res.status(500).json({ error: 'Failed to update bookmark.' });
    }
  });

  // GET /api/recent — Recently viewed articles
  app.get('/api/recent', (_req: Request, res: Response) => {
    try {
      const rows = db
        .prepare(
          `SELECT a.*,
                  CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked,
                  rv.viewed_at AS viewed_at
           FROM recently_viewed rv
           INNER JOIN articles a ON a.id = rv.article_id
           LEFT JOIN bookmarks b ON b.article_id = a.id
           ORDER BY rv.viewed_at DESC
           LIMIT 20`
        )
        .all() as any[];
      res.json({ articles: rows.map(mapArticleRow) });
    } catch (error) {
      console.error('GET /api/recent failed:', error);
      res.status(500).json({ error: 'Failed to load recently viewed articles.' });
    }
  });

  // POST /api/recent/:articleId — Record article view
  app.post('/api/recent/:articleId', (req: Request, res: Response) => {
    try {
      const articleId = Number.parseInt(req.params.articleId, 10);
      if (!Number.isFinite(articleId) || articleId <= 0) {
        return res.status(400).json({ error: 'Invalid article ID.' });
      }
      const articleExists = db.prepare('SELECT id FROM articles WHERE id = ?').get(articleId);
      if (!articleExists) {
        return res.status(404).json({ error: 'Article not found.' });
      }

      db.prepare(
        `INSERT INTO recently_viewed (article_id, viewed_at)
         VALUES (?, ?)
         ON CONFLICT(article_id) DO UPDATE SET viewed_at = excluded.viewed_at`
      ).run(articleId, new Date().toISOString());

      res.json({ ok: true });
    } catch (error) {
      console.error('POST /api/recent failed:', error);
      res.status(500).json({ error: 'Failed to record article view.' });
    }
  });

  // GET /api/rentals — Live Perth Rental Properties
  app.get('/api/rentals', (req: Request, res: Response) => {
    try {
      const suburb = typeof req.query.suburb === 'string' ? req.query.suburb.trim() : '';
      const minPrice = Number(req.query.minPrice) || 0;
      const maxPrice = Number(req.query.maxPrice) || 0;
      const minBeds = Number(req.query.minBeds) || 0;
      const propertyType = typeof req.query.propertyType === 'string' ? req.query.propertyType : 'all';
      const shortlistedOnly = req.query.shortlistedOnly === 'true';
      const sort = typeof req.query.sort === 'string' ? req.query.sort : 'price_asc';

      const whereClauses: string[] = ['r.is_active = 1'];
      const params: unknown[] = [];

      if (suburb && suburb !== 'all') {
        whereClauses.push('(LOWER(r.suburb) LIKE LOWER(?) OR LOWER(r.address) LIKE LOWER(?))');
        params.push(`%${suburb}%`, `%${suburb}%`);
      }
      if (minPrice > 0) {
        whereClauses.push('r.weekly_price >= ?');
        params.push(minPrice);
      }
      if (maxPrice > 0) {
        whereClauses.push('r.weekly_price <= ?');
        params.push(maxPrice);
      }
      if (minBeds > 0) {
        whereClauses.push('r.bedrooms >= ?');
        params.push(minBeds);
      }
      if (propertyType && propertyType !== 'all') {
        if (propertyType === 'Apartment') {
          whereClauses.push("r.property_type IN ('Apartment', 'Unit')");
        } else if (propertyType === 'House') {
          whereClauses.push("r.property_type IN ('House', 'Townhouse', 'Villa')");
        } else {
          whereClauses.push('r.property_type = ?');
          params.push(propertyType);
        }
      }
      if (shortlistedOnly) {
        whereClauses.push('ps.property_id IS NOT NULL');
      }

      let orderSql = 'r.weekly_price ASC NULLS LAST, r.last_verified_at DESC';
      if (sort === 'price_desc') orderSql = 'r.weekly_price DESC NULLS LAST';
      else if (sort === 'newest') orderSql = 'r.last_verified_at DESC, r.id DESC';

      const rows = db
        .prepare(
          `SELECT r.*,
                  CASE WHEN ps.property_id IS NOT NULL THEN 1 ELSE 0 END AS is_shortlisted
           FROM rental_properties r
           LEFT JOIN property_shortlist ps ON ps.property_id = r.id
           WHERE ${whereClauses.join(' AND ')}
           ORDER BY ${orderSql}
           LIMIT 100`
        )
        .all(...params) as any[];

      const suburbRows = db
        .prepare(
          'SELECT DISTINCT suburb FROM rental_properties WHERE is_active = 1 AND suburb != "" ORDER BY suburb ASC'
        )
        .all() as Array<{ suburb: string }>;

      const sourceRows = db
        .prepare(
          'SELECT DISTINCT source_name FROM rental_properties WHERE is_active = 1 ORDER BY source_name ASC'
        )
        .all() as Array<{ source_name: string }>;

      res.json({
        properties: rows.map(mapRentalRow),
        suburbs: suburbRows.map((s) => s.suburb),
        lastUpdatedAt: getAppState('last_refresh_at'),
        activeSources: sourceRows.map((s) => s.source_name),
      });
    } catch (error) {
      console.error('GET /api/rentals failed:', error);
      res.status(500).json({ error: 'Failed to load Perth rental properties.' });
    }
  });

  // POST /api/rentals/:propertyId/shortlist — Toggle property shortlist
  app.post('/api/rentals/:propertyId/shortlist', (req: Request, res: Response) => {
    try {
      const propertyId = Number.parseInt(req.params.propertyId, 10);
      if (!Number.isFinite(propertyId) || propertyId <= 0) {
        return res.status(400).json({ error: 'Invalid property ID.' });
      }
      const exists = db.prepare('SELECT id FROM rental_properties WHERE id = ?').get(propertyId);
      if (!exists) {
        return res.status(404).json({ error: 'Listing not found.' });
      }

      const current = db
        .prepare('SELECT property_id FROM property_shortlist WHERE property_id = ?')
        .get(propertyId);

      if (current) {
        db.prepare('DELETE FROM property_shortlist WHERE property_id = ?').run(propertyId);
        return res.json({ propertyId, isShortlisted: false });
      } else {
        db.prepare('INSERT INTO property_shortlist (property_id, saved_at) VALUES (?, ?)').run(
          propertyId,
          new Date().toISOString()
        );
        return res.json({ propertyId, isShortlisted: true });
      }
    } catch (error) {
      console.error('POST /api/rentals/shortlist failed:', error);
      res.status(500).json({ error: 'Failed to update shortlist.' });
    }
  });

  // GET /api/sources — Source management list & health
  app.get('/api/sources', (_req: Request, res: Response) => {
    try {
      res.json({
        sources: getAllSources(),
        lastUpdatedAt: getAppState('last_refresh_at'),
        isRefreshing: isRefreshRunning(),
        refreshIntervalMinutes: Number(process.env.REFRESH_INTERVAL_MINUTES) || 30,
      });
    } catch (error) {
      console.error('GET /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to load sources.' });
    }
  });

  // PATCH /api/sources/:id — Toggle enabled state
  app.patch('/api/sources/:id', (req: Request, res: Response) => {
    try {
      const id = req.params.id;
      const enabled = Boolean(req.body?.enabled);
      const existing = db.prepare('SELECT id, access_policy FROM sources WHERE id = ?').get(id) as
        | { id: string; access_policy: string }
        | undefined;
      if (!existing) {
        return res.status(404).json({ error: 'Source not found.' });
      }
      db.prepare('UPDATE sources SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
      res.json({ id, enabled });
    } catch (error) {
      console.error('PATCH /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to update source.' });
    }
  });

  // POST /api/sources — Add custom RSS source with strict SSRF check
  app.post('/api/sources', async (req: Request, res: Response) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const feedUrl = typeof req.body?.feedUrl === 'string' ? req.body.feedUrl.trim() : '';
      const siteUrl =
        typeof req.body?.siteUrl === 'string' && req.body.siteUrl.trim()
          ? req.body.siteUrl.trim()
          : feedUrl;
      const category = typeof req.body?.category === 'string' ? req.body.category : '';

      if (!name || name.length < 2 || name.length > 80) {
        return res.status(400).json({ error: 'Source name must be between 2 and 80 characters.' });
      }
      if (!VALID_CATEGORIES.has(category as MainCategory)) {
        return res.status(400).json({ error: 'Invalid category.' });
      }
      if (!isSafePublicUrl(feedUrl)) {
        return res.status(400).json({ error: 'Feed URL must be a valid public http/https URL.' });
      }
      const safeSiteUrl = sanitizeExternalUrl(siteUrl) || feedUrl;
      const id = `custom-${crypto.randomBytes(4).toString('hex')}`;

      db.prepare(
        `INSERT INTO sources (
          id, name, site_url, feed_url, feed_type, category, default_subcategory,
          authority_weight, enabled, access_policy, is_custom, last_status
        ) VALUES (?, ?, ?, ?, 'rss', ?, 'general', 85, 1, 'free', 1, 'pending')`
      ).run(id, name, safeSiteUrl, feedUrl, category);

      // Refresh this category immediately so articles appear
      void runFullRefresh(category);

      res.status(201).json({ id, name, feedUrl, category });
    } catch (error) {
      console.error('POST /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to add custom source.' });
    }
  });

  // DELETE /api/sources/:id — Delete custom source only
  app.delete('/api/sources/:id', (req: Request, res: Response) => {
    try {
      const id = req.params.id;
      const row = db.prepare('SELECT id, is_custom FROM sources WHERE id = ?').get(id) as
        | { id: string; is_custom: number }
        | undefined;
      if (!row) return res.status(404).json({ error: 'Source not found.' });
      if (!row.is_custom) {
        return res.status(400).json({ error: 'Built-in sources can be disabled rather than deleted.' });
      }
      db.prepare('DELETE FROM articles WHERE source_id = ?').run(id);
      db.prepare('DELETE FROM sources WHERE id = ?').run(id);
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to delete source.' });
    }
  });

  // POST /api/refresh — Trigger live content collection
  app.post('/api/refresh', async (req: Request, res: Response) => {
    try {
      const category = typeof req.body?.category === 'string' ? req.body.category : 'all';
      const result = await runFullRefresh(category);
      res.json(result);
    } catch (error) {
      console.error('POST /api/refresh failed:', error);
      res.status(500).json({ error: 'Refresh encountered an error.' });
    }
  });

  // ===========================================================================
  // VITE / STATIC SERVING
  // ===========================================================================
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`THE DAILY EDIT server running on http://0.0.0.0:${PORT}`);

    // Initial boot refresh if DB is empty or older than 20 minutes
    const articleCount = (db.prepare('SELECT COUNT(*) AS c FROM articles').get() as { c: number }).c;
    const rentalCount = (db.prepare('SELECT COUNT(*) AS c FROM rental_properties WHERE is_active = 1').get() as { c: number }).c;
    const lastRefresh = getAppState('last_refresh_at');
    const staleMs = 20 * 60 * 1000;
    const isStale = !lastRefresh || Date.now() - Date.parse(lastRefresh) > staleMs;

    if (articleCount === 0 || rentalCount === 0 || isStale) {
      console.log('Starting initial editorial feed & Perth rental collection...');
      void runFullRefresh('all').then((r) => {
        console.log(`Initial collection complete (${r.refreshedSources} sources).`);
      });
    }

    // Scheduled background refresh
    const intervalMinutes = Math.max(10, Number(process.env.REFRESH_INTERVAL_MINUTES) || 30);
    setInterval(() => {
      void runFullRefresh('all');
    }, intervalMinutes * 60 * 1000);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
