import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './src/server/app.ts';
import { getAppState, getArticleCount } from './src/server/store.ts';
import { runFullRefresh } from './src/server/ingestor.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = createApiApp();

  // ===========================================================================
  // VITE / STATIC SERVING (Local Dev & Standalone Node)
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

  app.listen(PORT, '0.0.0.0', async () => {
    console.log(`Daily Briefcase server running on http://0.0.0.0:${PORT}`);

    try {
      const [articleCount, lastRefresh] = await Promise.all([
        getArticleCount(),
        getAppState('last_refresh_at'),
      ]);
      const staleMs = 20 * 60 * 1000;
      const isStale = !lastRefresh || Date.now() - Date.parse(lastRefresh) > staleMs;

      if (articleCount === 0 || isStale) {
        console.log('Starting initial editorial feed collection...');
        void runFullRefresh('all').then((r) => {
          console.log(`Initial collection complete (${r.refreshedSources} sources).`);
        });
      }
    } catch (err) {
      console.error('Initial feed check failed:', err);
    }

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
