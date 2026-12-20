import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import * as models from '../src/database/models/index.js';
import { logger } from '../src/config/logger.js';

/**
 * Version-controlled MongoDB index synchronization script (PRD Section 18.3).
 */
async function syncAllIndexes() {
  await connectDatabase();
  const entries = Object.entries(models);
  for (const [name, model] of entries) {
    if (typeof model?.syncIndexes === 'function') {
      await model.syncIndexes();
      logger.info({ model: name }, 'Synced indexes');
    }
  }
  await disconnectDatabase();
  console.log(`Synced indexes across ${entries.length} Mongoose models.`);
}

syncAllIndexes().catch((err) => {
  console.error('Index sync failed:', err);
  process.exit(1);
});
