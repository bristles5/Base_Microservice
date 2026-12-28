import { randomUUID } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { loadConfig } from '../src/index.ts';

/** Starts a temporary MongoDB. The first run on a machine downloads it. */
export async function startTestMongo() {
  // Same major version as example/docker-compose.yml.
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.0.30' } });
  return {
    /** Settings that point at a new, empty database. */
    newConfig: () => loadConfig({ MONGODB_URI: mongo.getUri(randomUUID()), LOG_LEVEL: 'silent' }),
    stop: () => mongo.stop(),
  };
}
