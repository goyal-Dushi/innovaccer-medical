import { createApp } from './app.js';
import { config } from './config/index.js';
import { MESSAGES } from './constants/messages.js';
import { connectDatabase } from './database.js';
import { runMigrations } from './db/migrate.js';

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
