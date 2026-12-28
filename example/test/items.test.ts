import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildService, loadConfig, type ServiceApp } from '@bristles5/base-microservice';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { Items } from '../src/items.ts';

// The base package tests the standard routes. Test only what this service adds.
describe('items', () => {
  let mongo: MongoMemoryServer;
  let app: ServiceApp;

  before(async () => {
    // A temporary MongoDB. The first run on a machine downloads it.
    mongo = await MongoMemoryServer.create({ binary: { version: '8.0.30' } });
    app = await buildService(
      { name: 'items-service', entities: [new Items()] },
      loadConfig({ MONGODB_URI: mongo.getUri('test'), LOG_LEVEL: 'silent' }),
    );
  });
  after(async () => {
    await app?.close();
    await mongo?.stop();
  });

  it('blocks changes to an archived item until it is active again', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/items',
      payload: { name: 'Desk', status: 'archived' },
    });
    const change = async (payload: object) =>
      (await app.inject({ method: 'PATCH', url: `/items/${created.json().id}`, payload })).statusCode;

    assert.equal(await change({ name: 'Chair' }), 409);
    assert.equal(await change({ name: 'Chair', status: 'active' }), 200);
    assert.equal(await change({ name: 'Stool' }), 200);
  });

  it('counts items by status', async () => {
    await app.inject({
      method: 'POST',
      url: '/items',
      payload: { name: 'Old lamp', status: 'archived' },
    });
    const summary = await app.inject('/items/summary');
    assert.deepEqual(summary.json(), { active: 1, archived: 1 });
  });
});
