import express from 'express';
import { createServer as createViteServer } from 'vite';
import { app as honoApp } from './src/backend/app';
import './src/backend/db.local';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

async function startServer() {
  const expressApp = express();
  
  // AI Studio standard port is 3000. 
  // We prioritize process.env.PORT but default to 3000.
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // IMPORTANT: Do NOT use express.json() globally if we want to pass raw body to Hono.
  // Instead, we'll use a raw body parser for /api/* to ensure Hono gets exactly what the client sent.
  expressApp.use('/api/*', express.raw({ type: '*/*' }));

  // Mount Hono Backend API on /api/*
  expressApp.all('/api/*', async (req, res) => {
    const start = Date.now();
    const requestId = Math.random().toString(36).substring(7);
    res.setHeader('x-request-id', requestId);

    try {
      const host = req.headers['host'] || '';
      const isPreviewDomain = host.includes('.run.app') || host.includes('.aistudio.') || host.includes('europe-west2');
      // Never allow ENVIRONMENT=development to downgrade a production deployment.
      const runtimeEnv = process.env.NODE_ENV === 'production' || process.env.ENVIRONMENT === 'production'
        ? 'production'
        : (process.env.ENVIRONMENT || (isPreviewDomain ? 'preview' : 'development'));

      console.log(`[PROXY_IN][${requestId}] ${req.method} ${req.originalUrl} (Env: ${runtimeEnv})`);
      
      const resendKey = process.env.RESEND_API_KEY;
      const rateLimitSecret = process.env.RATE_LIMIT_SECRET;

      console.log(`[PROXY_CONFIG][${requestId}] RESEND_API_KEY: ${resendKey ? 'SET' : 'MISSING'}, RATE_LIMIT_SECRET: ${rateLimitSecret ? 'SET' : 'MISSING'}`);

      const env: any = {
        ENVIRONMENT: runtimeEnv,
        APP_URL: process.env.APP_URL,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        EMAIL_FROM: process.env.EMAIL_FROM,
        RATE_LIMIT_SECRET: process.env.RATE_LIMIT_SECRET,
        DEV_AUTH_SECRET: process.env.DEV_AUTH_SECRET,
        DB: undefined // Hono uses local SQLite fallback in Node.js
      };

      // Construct request for Hono
      // We use 127.0.0.1 to avoid any potential DNS issues with 'localhost'
      const url = `http://127.0.0.1:${PORT}${req.originalUrl}`;
      
      const headers = new Headers();
      // Forward standard headers, but omit Host and potential problematic ones
      const forwardedHeaders = [
        'content-type', 'accept', 'user-agent', 'cookie', 
        'authorization', 'x-dev-secret', 'origin', 'referer',
        'x-forwarded-for', 'cf-connecting-ip', 'x-forwarded-host', 'x-forwarded-proto'
      ];
      
      for (const [key, value] of Object.entries(req.headers)) {
        if (forwardedHeaders.includes(key.toLowerCase()) && value) {
          if (Array.isArray(value)) {
            value.forEach((v) => headers.append(key, v));
          } else {
            headers.set(key, value);
          }
        }
      }

      // Preserve the browser-visible origin for secure cookies and preview magic links.
      if (req.headers.host) headers.set('x-forwarded-host', String(req.headers.host));
      const forwardedProto = req.headers['x-forwarded-proto'];
      headers.set('x-forwarded-proto', Array.isArray(forwardedProto) ? forwardedProto[0] : (forwardedProto || req.protocol || 'http'));
      headers.set('x-request-id', requestId);

      const fetchReq = new Request(url, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : (req.body as any)
      });

      const honoRes = await honoApp.fetch(fetchReq, env);
      
      const duration = Date.now() - start;
      console.log(`[PROXY_OUT][${requestId}] ${honoRes.status} (${duration}ms)`);

      res.status(honoRes.status);
      res.setHeader('x-request-id', requestId);
      
      honoRes.headers.forEach((val, key) => {
        // Skip hop-by-hop or conflicting headers
        if (['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(key.toLowerCase())) return;
        res.setHeader(key, val);
      });

      const buffer = await honoRes.arrayBuffer();
      res.send(Buffer.from(buffer));
    } catch (err: any) {
      console.error(`[PROXY_ERROR][${requestId}]`, err);
      res.status(500).json({ 
        error: 'Proxy Exception', 
        message: err?.message || 'Internal server error during API delegation',
        requestId
      });
    }
  });

  // Vite Dev Server middleware for React frontend SPA
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        hmr: {
          // Explicitly set port to 3000 to match the server port
          port: PORT
        }
      },
      appType: 'custom'
    });

    expressApp.use(vite.middlewares);

    expressApp.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        const fs = await import('fs');
        let template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    expressApp.use(express.static(path.resolve(__dirname, 'dist')));
    expressApp.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  }

  const server = expressApp.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 NexusWeb Agency Platform running at http://0.0.0.0:${PORT}`);
  });

  // Handle graceful shutdown to prevent EADDRINUSE on restarts
  process.on('SIGTERM', () => {
    console.log('SIGTERM signal received: closing HTTP server');
    server.close(() => {
      console.log('HTTP server closed');
      process.exit(0);
    });
  });
}

startServer().catch(err => {
  console.error('FAILED_TO_START_SERVER:', err);
  process.exit(1);
});
