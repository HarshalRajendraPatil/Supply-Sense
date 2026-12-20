import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { resetStorageAdapter } from '../src/services/storage/storageAdapter.js';
import { LocalStorageAdapter } from '../src/services/storage/localStorageAdapter.js';

/**
 * Shared MongoDB replica-set lifecycle hook for Supertest integration tests.
 * Pure unit tests should NOT import this file so they execute in milliseconds.
 */
export function useTestDatabase() {
  let replSet = null;
  let tempStorageDir = null;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supplysense-test-storage-'));
    resetStorageAdapter(new LocalStorageAdapter(tempStorageDir));

    const customUri = process.env.TEST_MONGODB_URI;
    if (customUri) {
      await mongoose.connect(customUri, { dbName: `supplysense_test_${Date.now()}` });
    } else {
      replSet = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' },
      });
      await mongoose.connect(replSet.getUri(), { dbName: 'supplysense_test' });
    }
  });

  afterEach(async () => {
    if (mongoose.connection.readyState === 1) {
      const collections = mongoose.connection.collections;
      await Promise.all(Object.values(collections).map((col) => col.deleteMany({})));
    }
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (replSet) {
      await replSet.stop();
    }
    if (tempStorageDir) {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    }
  });
}
