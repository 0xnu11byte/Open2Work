import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { checkpointDatabase, getDb } from './src/server/db/database';
import { createApiRouter } from './src/server/routes/api';
import { startBackgroundScheduler, stopBackgroundScheduler } from './src/server/crawler/engine';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible: no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const db = getDb();
  app.use('/api/v1', createApiRouter(db));

  // Start background ATS scheduler
  startBackgroundScheduler(db);

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  // Global error handler for API routes (prevents Express HTML errors or hung requests)
  app.use((err: Error & { status?: number; code?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('[Open2Work.ai] Request error:', req.method, req.originalUrl, err.message);
    if (req.path.startsWith('/api/')) {
      const status = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      res.status(status).json({
        error: status === 500 ? 'Internal server error. Please retry in a moment.' : err.message,
      });
      return;
    }
    next(err);
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Open2Work.ai] Server listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Open2Work.ai] Received ${signal}; checkpointing database and shutting down...`);
    stopBackgroundScheduler();
    server.close(() => {
      try {
        checkpointDatabase(db, 'TRUNCATE');
        db.close();
      } catch {
        // ignore close errors on exit
      }
      process.exit(0);
    });
    setTimeout(() => {
      try {
        checkpointDatabase(db, 'TRUNCATE');
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    }, 3000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => {
  console.error('[Open2Work.ai] Unhandled promise rejection:', reason);
});

bootstrap().catch((err) => {
  console.error('[Open2Work.ai] Failed to start server:', err);
  process.exit(1);
});
