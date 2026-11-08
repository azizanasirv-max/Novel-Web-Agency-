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
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Parse JSON bodies for Express proxy requests
  expressApp.use(express.json());

  // Mount Hono Backend API on /api/*
  expressApp.all('/api/*', async (req, res) => {
    try {
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.headers['host'] || `localhost:${PORT}`;
      const fullUrl = `${protocol}://${host}${req.originalUrl}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value) {
          if (Array.isArray(value)) {
            value.forEach((v) => headers.append(key, v));
          } else {
            headers.set(key, value);
          }
        }
      }

      const method = req.method;
      let body: string | undefined = undefined;
      if (!['GET', 'HEAD'].includes(method) && req.body) {
        body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      }

      const fetchReq = new Request(fullUrl, {
        method,
        headers,
        body
      });

      const env: any = {
        ENVIRONMENT: process.env.ENVIRONMENT || (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
        APP_URL: process.env.APP_URL,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        EMAIL_FROM: process.env.EMAIL_FROM,
        RATE_LIMIT_SECRET: process.env.RATE_LIMIT_SECRET
      };

      const honoRes = await honoApp.fetch(fetchReq, env);

      res.status(honoRes.status);
      honoRes.headers.forEach((val, key) => {
        res.setHeader(key, val);
      });

      const buffer = await honoRes.arrayBuffer();
      res.send(Buffer.from(buffer));
    } catch (err: any) {
      console.error('API Error:', err);
      res.status(500).json({ error: 'Internal Server Error', message: err?.message || 'Server exception' });
    }
  });

  // Vite Dev Server middleware for React frontend SPA
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
    // Production static serving
    expressApp.use(express.static(path.resolve(__dirname, 'dist')));
    expressApp.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  }

  expressApp.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 NexusWeb Agency Platform running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
