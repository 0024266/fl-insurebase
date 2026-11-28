import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { runOneTimeLucas2025Migration } from '../src/utils/mongoMigrations';

const DB_NAME = (process.env.MONGODB_DB_NAME || 'fl_insurebase').trim() || 'fl_insurebase';

async function run() {
  const uri = (process.env.MONGODB_URI || '').trim();
  if (!uri) {
    console.error('MONGODB_URI is not set. Set MONGODB_URI in your environment or .env file and re-run.');
    process.exit(1);
  }

  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });

  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const result = await runOneTimeLucas2025Migration(db, { dryRun, force });
    console.log(JSON.stringify({ dbName: DB_NAME, dryRun, force, ...result }, null, 2));
  } finally {
    await client.close();
  }
}

run().catch((err) => {
  console.error('One-time MongoDB migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
