import express, { type Express, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import {
  addCustomSource,
  deleteCustomSource,
  getAllSources,
  getAppState,
  getBookmarks,
  getRecentArticles,
  queryArticles,
  queryRentals,
  recordRecentView,
  setSourceEnabled,
  toggleBookmark,
  toggleRentalShortlist,
  USE_POSTGRES,
} from './store.ts';
import { isRefreshRunning, runFullRefresh } from './ingestor.ts';
import { isSafePublicUrl, sanitizeExternalUrl } from './urlSafety.ts';
import type { MainCategory } from '../shared/types.ts';

const VALID_CATEGORIES = new Set<MainCategory>([
  'design',
  'films-tv',
  'games',
  'ai',
  'australia',
]);

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // GET /api/health — Lightweight runtime check (no sensitive details)
  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const lastUpdatedAt = await getAppState('last_refresh_at');
      res.json({
        ok: true,
        storage: USE_POSTGRES ? 'postgres' : 'sqlite',
        lastUpdatedAt,
      });
    } catch (error) {
      console.error('GET /api/health failed:', error);
      res.status(503).json({ ok: false, error: 'Database unavailable.' });
    }
  });

  // GET /api/articles — Curated feed with filtering, search, and sorting
  app.get('/api/articles', async (req: Request, res: Response) => {
    try {
      const category = typeof req.query.category === 'string' ? req.query.category : 'all';
      const subcategory = typeof req.query.subcategory === 'string' ? req.query.subcategory : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : 'all';
      const dateRange = typeof req.query.dateRange === 'string' ? req.query.dateRange : 'all';
      const sort = req.query.sort === 'latest' ? 'latest' : 'relevant';
      const limit = Math.min(120, Math.max(1, Number(req.query.limit) || 60));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      let result = await queryArticles({
        category,
        subcategory,
        search,
        sourceId,
        dateRange,
        sort,
        limit,
        offset,
      });

      let lastUpdatedAt = await getAppState('last_refresh_at');

      // On a brand-new empty hosted database (first visit after Vercel deploy),
      // collect initial articles automatically so the user never lands on an empty page.
      if (result.total === 0 && !lastUpdatedAt && !isRefreshRunning() && search.length === 0) {
        const refreshed = await runFullRefresh('all');
        lastUpdatedAt = refreshed.lastUpdatedAt;
        result = await queryArticles({
          category,
          subcategory,
          search,
          sourceId,
          dateRange,
          sort,
          limit,
          offset,
        });
      }

      const sources = await getAllSources();
      const sourcesOnline = sources.filter((s) => s.enabled && s.lastStatus === 'ok').length;
      const sourcesTotal = sources.filter((s) => s.enabled).length;

      res.json({
        articles: result.articles,
        total: result.total,
        lastUpdatedAt,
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
  app.get('/api/bookmarks', async (_req: Request, res: Response) => {
    try {
      const articles = await getBookmarks();
      res.json({ articles });
    } catch (error) {
      console.error('GET /api/bookmarks failed:', error);
      res.status(500).json({ error: 'Failed to load bookmarks.' });
    }
  });

  // POST /api/bookmarks/:articleId — Toggle bookmark
  app.post('/api/bookmarks/:articleId', async (req: Request, res: Response) => {
    try {
      const articleId = Number.parseInt(req.params.articleId, 10);
      if (!Number.isFinite(articleId) || articleId <= 0) {
        return res.status(400).json({ error: 'Invalid article ID.' });
      }
      const result = await toggleBookmark(articleId);
      if (!result.found) {
        return res.status(404).json({ error: 'Article not found.' });
      }
      return res.json({ articleId, isBookmarked: result.isBookmarked });
    } catch (error) {
      console.error('POST /api/bookmarks failed:', error);
      res.status(500).json({ error: 'Failed to update bookmark.' });
    }
  });

  // GET /api/recent — Recently viewed articles
  app.get('/api/recent', async (_req: Request, res: Response) => {
    try {
      const articles = await getRecentArticles();
      res.json({ articles });
    } catch (error) {
      console.error('GET /api/recent failed:', error);
      res.status(500).json({ error: 'Failed to load recently viewed articles.' });
    }
  });

  // POST /api/recent/:articleId — Record article view
  app.post('/api/recent/:articleId', async (req: Request, res: Response) => {
    try {
      const articleId = Number.parseInt(req.params.articleId, 10);
      if (!Number.isFinite(articleId) || articleId <= 0) {
        return res.status(400).json({ error: 'Invalid article ID.' });
      }
      const ok = await recordRecentView(articleId);
      if (!ok) return res.status(404).json({ error: 'Article not found.' });
      return res.json({ ok: true });
    } catch (error) {
      console.error('POST /api/recent failed:', error);
      res.status(500).json({ error: 'Failed to record article view.' });
    }
  });

  // GET /api/rentals — Live Perth Rental Properties
  app.get('/api/rentals', async (req: Request, res: Response) => {
    try {
      const suburb = typeof req.query.suburb === 'string' ? req.query.suburb.trim() : '';
      const minPrice = Number(req.query.minPrice) || 0;
      const maxPrice = Number(req.query.maxPrice) || 0;
      const minBeds = Number(req.query.minBeds) || 0;
      const propertyType = typeof req.query.propertyType === 'string' ? req.query.propertyType : 'all';
      const shortlistedOnly = req.query.shortlistedOnly === 'true';
      const sort = typeof req.query.sort === 'string' ? req.query.sort : 'price_asc';

      const [result, lastUpdatedAt] = await Promise.all([
        queryRentals({
          suburb,
          minPrice,
          maxPrice,
          minBeds,
          propertyType,
          shortlistedOnly,
          sort,
        }),
        getAppState('last_refresh_at'),
      ]);

      res.json({
        properties: result.properties,
        suburbs: result.suburbs,
        lastUpdatedAt,
        activeSources: result.activeSources,
      });
    } catch (error) {
      console.error('GET /api/rentals failed:', error);
      res.status(500).json({ error: 'Failed to load Perth rental properties.' });
    }
  });

  // POST /api/rentals/:propertyId/shortlist — Toggle property shortlist
  app.post('/api/rentals/:propertyId/shortlist', async (req: Request, res: Response) => {
    try {
      const propertyId = Number.parseInt(req.params.propertyId, 10);
      if (!Number.isFinite(propertyId) || propertyId <= 0) {
        return res.status(400).json({ error: 'Invalid property ID.' });
      }
      const result = await toggleRentalShortlist(propertyId);
      if (!result.found) return res.status(404).json({ error: 'Listing not found.' });
      return res.json({ propertyId, isShortlisted: result.isShortlisted });
    } catch (error) {
      console.error('POST /api/rentals/shortlist failed:', error);
      res.status(500).json({ error: 'Failed to update shortlist.' });
    }
  });

  // GET /api/sources — Source management list & health
  app.get('/api/sources', async (_req: Request, res: Response) => {
    try {
      const [sources, lastUpdatedAt] = await Promise.all([
        getAllSources(),
        getAppState('last_refresh_at'),
      ]);
      res.json({
        sources,
        lastUpdatedAt,
        isRefreshing: isRefreshRunning(),
        refreshIntervalMinutes: Number(process.env.REFRESH_INTERVAL_MINUTES) || 30,
      });
    } catch (error) {
      console.error('GET /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to load sources.' });
    }
  });

  // PATCH /api/sources/:id — Toggle enabled state
  app.patch('/api/sources/:id', async (req: Request, res: Response) => {
    try {
      const id = req.params.id;
      const enabled = Boolean(req.body?.enabled);
      const updated = await setSourceEnabled(id, enabled);
      if (!updated) return res.status(404).json({ error: 'Source not found.' });
      return res.json({ id, enabled });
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

      await addCustomSource({
        id,
        name,
        siteUrl: safeSiteUrl,
        feedUrl,
        category: category as MainCategory,
      });

      // Refresh category inline so serverless invocations complete collection before exiting
      await runFullRefresh(category);

      return res.status(201).json({ id, name, feedUrl, category });
    } catch (error) {
      console.error('POST /api/sources failed:', error);
      res.status(500).json({ error: 'Failed to add custom source.' });
    }
  });

  // DELETE /api/sources/:id — Delete custom source only
  app.delete('/api/sources/:id', async (req: Request, res: Response) => {
    try {
      const outcome = await deleteCustomSource(req.params.id);
      if (outcome === 'not_found') return res.status(404).json({ error: 'Source not found.' });
      if (outcome === 'not_custom') {
        return res
          .status(400)
          .json({ error: 'Built-in sources can be disabled rather than deleted.' });
      }
      return res.json({ deleted: true });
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

  // GET /api/cron/refresh — Vercel Cron scheduled refresh endpoint
  app.get('/api/cron/refresh', async (req: Request, res: Response) => {
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const result = await runFullRefresh('all');
      return res.json({ ok: true, ...result });
    } catch (error) {
      console.error('GET /api/cron/refresh failed:', error);
      return res.status(500).json({ error: 'Scheduled refresh failed.' });
    }
  });

  return app;
}
