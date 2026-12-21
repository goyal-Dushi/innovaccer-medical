import { Pool, types } from 'pg';

types.setTypeParser(1082, (value) => value);

const defaultConfig = {
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'postgres',
  database: 'postgres',
};

export const pool = new Pool({
  host: process.env.PGHOST ?? defaultConfig.host,
  port: Number(process.env.PGPORT ?? defaultConfig.port),
  user: process.env.PGUSER ?? defaultConfig.user,
  password: process.env.PGPASSWORD ?? defaultConfig.password,
  database: process.env.PGDATABASE ?? defaultConfig.database,
});

export async function connectDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }
}
