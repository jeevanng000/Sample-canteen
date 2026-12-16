import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleCanteenApiRequest } from './src/server/canteenServerPlugin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

app.use(async (req, res, next) => {
  const handled = await handleCanteenApiRequest(req, res);
  if (!handled) {
    next();
  }
});

const distPath = path.join(__dirname, 'dist');
app.use(express.static(distPath));

// Standalone portal paths (/kitchen, /admin, …) must serve the SPA shell, same
// as the Vite dev server does, so deep links work in production too.
const PORTAL_PATHS = new Set([
  '/kitchen', '/admin', '/order', '/customer', '/menu', '/orders', '/profile',
  '/payments', '/payment', '/gateway', '/pay',
]);
app.get('*', (req, res) => {
  const clean = (req.path || '/').toLowerCase().replace(/\/$/, '') || '/';
  if (!PORTAL_PATHS.has(clean) && !fs.existsSync(path.join(distPath, 'index.html'))) {
    res.status(503).send('Build not found — run `npm run build` first.');
    return;
  }
  res.sendFile(path.join(distPath, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Saptien · SAPTHAGIRI NPS UNIVERSITY server listening on port ${PORT}`);
});
