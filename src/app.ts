import path from 'node:path';
import express from 'express';
import { MESSAGES } from './constants/messages.js';
import v1Router from './routes/v1/index.js';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.static(path.join(process.cwd(), 'public')));
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: MESSAGES.HEALTH_OK });
  });

  app.use('/v1', v1Router);

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(error);
    res.status(500).json({ error: MESSAGES.INTERNAL_ERROR });
  });

  return app;
}
