import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getServerEnv } from './server/config/env.ts';
import { anonymizationRouter } from './server/routes/anonymizationRoutes.ts';
import { auditRouter } from './server/routes/auditRoutes.ts';
import { healthRouter } from './server/routes/healthRoutes.ts';
import { BridgetApiError, sanitizeErrorForLog } from './server/utils/apiErrors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function createServerApp() {
  const app = express();
  const { nodeEnv } = getServerEnv();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Handle malformed JSON request bodies cleanly without leaking internals
  app.use(
    (err: unknown, _req: Request, _res: Response, next: NextFunction) => {
      if (
        err instanceof SyntaxError &&
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        (err as { status?: number }).status === 400
      ) {
        next(
          new BridgetApiError(
            'INVALID_REQUEST',
            400,
            'Request body contains invalid JSON.'
          )
        );
        return;
      }
      next(err);
    }
  );

  // Enforce non-cacheable responses across all API routes
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // API routes
  app.use('/api', healthRouter);
  app.use('/api', anonymizationRouter);
  app.use('/api', auditRouter);

  // Catch-all for unimplemented or unknown API endpoints
  app.use('/api', (_req, _res, next) => {
    next(
      new BridgetApiError(
        'NOT_FOUND',
        404,
        'API endpoint not found or not yet enabled.'
      )
    );
  });

  // Centralized API error handler
  app.use(
    (err: unknown, req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith('/api')) {
        next(err);
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof BridgetApiError) {
        const safeHttpStatus =
          err.statusCode === 403 ||
          err.statusCode === 502 ||
          err.statusCode === 503 ||
          err.statusCode === 504
            ? 500
            : err.statusCode;
        res.status(safeHttpStatus).json(err.toResponseBody());
        return;
      }

      console.error('[Bridget Backend Error]:', sanitizeErrorForLog(err));
      const fallbackError = new BridgetApiError(
        'INTERNAL_SERVER_ERROR',
        500,
        'An unexpected server error occurred.'
      );
      res.status(fallbackError.statusCode).json(fallbackError.toResponseBody());
    }
  );

  if (nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      console.warn(
        '[Bridget Server Warning]: Production build directory "dist/" was not found. Run "npm run build" before starting in production mode.'
      );
    }
  }

  return app;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  const { port } = getServerEnv();
  createServerApp()
    .then((app) => {
      app.listen(port, '0.0.0.0', () => {
        console.log(`Bridget server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((error) => {
      console.error(
        'Failed to start Bridget server:',
        sanitizeErrorForLog(error)
      );
      process.exit(1);
    });
}
