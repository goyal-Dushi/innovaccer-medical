import path from 'node:path';
import express from 'express';
import { config } from './config/index.js';
import { MESSAGES } from './constants/messages.js';
import { connectDatabase } from './database.js';
import { runMigrations } from './db/migrate.js';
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

if (require.main === module) {
  (async () => {
    try {
      await connectDatabase();
      console.log(MESSAGES.CONNECTED_POSTGRES);
      console.log(MESSAGES.MIGRATIONS_STARTED);
      await runMigrations();
      console.log(MESSAGES.MIGRATIONS_COMPLETE);
    } catch (error) {
      console.error(MESSAGES.MIGRATIONS_FAILED, error);
      process.exit(1);
    }

    const app = createApp();
    app.listen(config.port, () => {
      console.log(`${MESSAGES.SERVER_LISTENING} ${config.port}`);
    });
  })();
}
