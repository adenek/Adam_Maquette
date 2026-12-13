import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InputError, makePdf, makePrintPng } from './processing.js';
import { createVision } from './vision.js';
import { createUpdater } from './update.js';
import { createProjects } from './projects.js';
import { MAX_PROJECT_SIZE } from '../src/lib/project.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createApp(vision = createVision(), update = createUpdater(root), projects = createProjects()) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)) return res.status(403).json({ error: 'This app only accepts requests from your computer.' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use('/api/projects', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.get('host') || '') ||
        req.get('X-Decal-Studio') !== 'projects' || (req.method === 'POST' && !req.is('application/json'))) {
      return res.status(403).json({ error: 'Use the local Decal Studio project menu.' });
    }
    next();
  });
  app.get('/api/projects', async (req, res) => {
    res.json(req.query.name === undefined ? await projects.list() : await projects.open(req.query.name));
  });
  app.post('/api/projects', express.json({ limit: MAX_PROJECT_SIZE + 1024 }), async (req, res) => {
    res.json(await projects.save(req.body));
  });
  app.post('/api/projects/rename', express.json({ limit: '2kb' }), async (req, res) => {
    res.json(await projects.rename(req.body));
  });
  app.post('/api/preview/pdf', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.get('host') || '') ||
        req.get('X-Decal-Studio') !== 'preview' || !req.is('application/pdf')) {
      return res.status(403).json({ error: 'Import PDFs from the local PDF Composer.' });
    }
    next();
  }, express.raw({ type: 'application/pdf', limit: '100mb' }), async (req, res) => {
    const remaining = Number(req.query.remaining ?? 100);
    if (!Number.isInteger(remaining) || remaining < 1 || remaining > 100) throw new InputError('Use up to 100 source pages in a composition.');
    const { previewPdf } = await import('./pdfPreview.js');
    res.json(await previewPdf(req.body, remaining));
  });
  app.use(express.json({ limit: '40mb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'decal-studio', version: '1.0.0' }));
  app.use('/api/vision', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.get('host') || '') ||
        (req.method !== 'GET' && !req.is('application/json'))) {
      return res.status(403).json({ error: 'Use the local Decal Studio settings panel.' });
    }
    next();
  });
  const api = handler => async (req, res, next) => {
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try { res.json(await handler(req.body, controller.signal)); } catch (error) { next(error); }
  };
  app.post('/api/update', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const host = req.get('host');
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host) || req.get('origin') !== 'http://' + host ||
        !req.is('application/json') || req.get('X-Decal-Studio') !== 'update') {
      return res.status(403).json({ error: 'Use Settings in the local app to update.' });
    }
    if (process.env.NODE_ENV === 'development' || ['debug', 'dev'].includes(process.env.npm_lifecycle_event)) {
      return res.status(409).json({ error: 'Use launch.bat to update outside live reload mode.' });
    }
    next();
  }, api(body => update(body?.revision)));
  app.get('/api/vision/settings', api(() => vision.settings.status()));
  app.post('/api/vision/settings', api(body => vision.settings.save(body)));
  app.post('/api/vision/test', api((body, signal) => vision.test(body, signal)));
  for (const stage of ['inspect', 'rebuild']) {
    app.post('/api/vision/' + stage, api((body, signal) => vision.run(stage, body, signal)));
  }
  app.post('/api/export/png', async (req, res, next) => {
    try {
      const png = await makePrintPng(req.body);
      res.attachment('decal-sheet.png').send(png);
    } catch (error) { next(error); }
  });
  app.post('/api/export/pdf', async (req, res, next) => {
    try {
      const pdf = await makePdf(req.body);
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="decal-sheet.pdf"', 'Content-Length': pdf.length }).send(pdf);
    } catch (error) { next(error); }
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  const dist = path.join(root, 'dist');
  if (existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    app.get('/', (_req, res) => res.status(503).type('text').send('The app has not been built. Run npm run build, or use the debug launcher.'));
  }
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    const status = error instanceof InputError ? error.status : error.type === 'entity.too.large' ? 413 : error instanceof SyntaxError && 'body' in error ? 400 : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 413 ? 'This request is too large. Use a smaller image.' : status === 500 ? 'The local server could not complete this request.' : error.message });
  });
  return app;
}

export function startServer(port = Number(process.env.PORT) || 4317) {
  const server = createApp().listen(port, '127.0.0.1');
  server.once('listening', () => console.log(`Decal Studio: http://127.0.0.1:${server.address().port}`));
  server.on('error', error => { console.error(`Could not start Decal Studio: ${error.message}`); process.exitCode = 1; });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
