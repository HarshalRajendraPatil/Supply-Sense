import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

mongoose.set('strictQuery', true);

/**
 * Connects Mongoose to MongoDB (Atlas or configured replica-set URI).
 * @param {string} [uri]
 */
export async function connectDatabase(uri = env.MONGODB_URI) {
  if (!uri) {
    throw new Error('MONGODB_URI is not configured. Please set it in apps/api/.env');
  }
  await mongoose.connect(uri, {
    dbName: env.MONGODB_DB_NAME,
    autoIndex: !env.isProduction,
    serverSelectionTimeoutMS: 10000,
  });
  logger.info({ dbName: env.MONGODB_DB_NAME }, 'MongoDB connected');
  return mongoose.connection;
}

/**
 * Cleanly disconnects Mongoose.
 */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('MongoDB disconnected');
  }
}

/**
 * Runs a callback inside a MongoDB replica-set multi-document transaction.
 * Required for inventory ledger updates, approvals, deliveries, and registration (PRD Section 9.4).
 * @template T
 * @param {(session: import('mongoose').ClientSession) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
