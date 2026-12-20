import express from 'express';
import { connectDatabase } from './database';

const app = express();
const port = Number(process.env.PORT ?? 3000);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

(async () => {
  try {
    await connectDatabase();
    console.log('Successfully connected to Postgres');
  } catch (error) {
    console.error('Failed to connect to Postgres', error);
  }

  app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });
})();
