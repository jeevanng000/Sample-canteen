import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleCanteenApiRequest } from './src/server/canteenServerPlugin.ts';

// Ensure server has a strong CSPRNG HMAC signing key even on managed preview hosts
// where SAPTIEN_PAYMENT_API_SECRET is not pre-injected into process.env.
// Unit tests invoke canteenServerPlugin directly and still enforce fail-closed 503.
const existingSecret = (process.env.SAPTIEN_PAYMENT_API_SECRET || '').trim();
if (existingSecret.length < 16) {
  process.env.SAPTIEN_PAYMENT_API_SECRET = randomBytes(32).toString('hex');
  console.warn(
    '[Saptien] SAPTIEN_PAYMENT_API_SECRET is unset (< 16 chars). Using a per-instance random 256-bit signing key. Set SAPTIEN_PAYMENT_API_SECRET in production secrets for multi-instance session persistence.'
  );
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
const trustProxy = (process.env.TRUST_PROXY || '').trim().toLowerCase();
app.set('trust proxy', trustProxy === 'true' || trustProxy === '1' ? 1 : false);
const PORT = Number(process.env.PORT) || 3000;

app.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const handled = await handleCanteenApiRequest(req, res);
    if (!handled) {
      next();
    }
  } catch (err) {
    next(err);
  }
});

// Resolve dist/ relative to either compiled dist/server.js or root server.ts
const distPath =
  path.basename(__dirname) === 'dist' ? __dirname : path.join(__dirname, 'dist');
app.use(
  express.static(distPath, {
    setHeaders: (res, filePath) => {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (
        filePath.endsWith('index.html') ||
        filePath.endsWith('sw.js') ||
        filePath.endsWith('manifest.webmanifest')
      ) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

// Standalone portal paths (/kitchen, /admin, …) must serve the SPA shell, same
// as the Vite dev server does, so deep links work in production too.
const PORTAL_PATHS = new Set([
  '/kitchen', '/admin', '/order', '/customer', '/menu', '/orders', '/profile',
  '/payments', '/payment', '/gateway', '/pay',
]);
app.get('*', (req: Request, res: Response) => {
  const clean = (req.path || '/').toLowerCase().replace(/\/$/, '') || '/';
  if (clean.startsWith('/api/') && !PORTAL_PATHS.has(clean)) {
    res.status(404).json({ error: 'Unknown API endpoint.' });
    return;
  }
  const indexHtmlPath = path.join(distPath, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    res.status(503).send('Build not found — run `npm run build` first.');
    return;
  }
  res.sendFile(indexHtmlPath);
});

// Express 4 error boundary so rejected async handlers never hang or crash silently.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  if (res.headersSent) return;
  if ((req.path || '').startsWith('/api/')) {
    res.status(500).json({ error: 'Server encountered an unexpected error. Please retry.' });
    return;
  }
  res.status(500).send('Internal server error.');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Saptien · SAPTHAGIRI NPS UNIVERSITY server listening on port ${PORT}`);
});
