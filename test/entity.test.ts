import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MongoClient, type Collection } from 'mongodb';
import { BaseEntity, buildService, Type, type ServiceApp } from '../src/index.ts';
import { startTestMongo } from './helpers.ts';

const UNKNOWN_ID = '0'.repeat(24);

const widgets = new BaseEntity({
  name: 'Widget',
  path: '/widgets',
  unique: ['name', 'code'],
  fields: {
    name: Type.String({ minLength: 1 }),
    code: Type.Optional(Type.String()),
    quantity: Type.Optional(Type.Integer({ minimum: 0 })),
    status: Type.Enum(['active', 'archived'], { default: 'active' }),
  },
});

describe('BaseEntity', () => {
  let mongo: Awaited<ReturnType<typeof startTestMongo>>;
  let client: MongoClient;
  let stored: Collection;
  let app: ServiceApp;

  before(async () => {
    mongo = await startTestMongo();
    const config = mongo.newConfig();
    client = new MongoClient(config.MONGODB_URI);
    stored = client.db().collection('widgets');
    app = await buildService({ name: 'test', entities: [widgets] }, config);
  });
  after(async () => {
    await app?.close();
    await client?.close();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await stored.deleteMany();
  });

  const post = (payload: object) => app.inject({ method: 'POST', url: '/widgets', payload });
  const patch = (id: string, payload: object) =>
    app.inject({ method: 'PATCH', url: `/widgets/${id}`, payload });

  it('creates a record with defaults and reads it back', async () => {
    const created = await post({ name: 'Bolt' });
    assert.equal(created.statusCode, 201);
    const { id, createdAt, updatedAt, ...fields } = created.json();
    assert.match(id, /^[0-9a-f]{24}$/);
    assert.ok(Date.parse(createdAt) && createdAt === updatedAt);
    assert.deepEqual(fields, { name: 'Bolt', status: 'active' });

    const found = await app.inject(`/widgets/${id}`);
    assert.equal(found.statusCode, 200);
    assert.deepEqual(found.json(), created.json());
  });

  it('changes only the fields that were sent, without resetting defaults', async () => {
    const { id } = (await post({ name: 'Bolt', quantity: 5, status: 'archived' })).json();
    const updated = await patch(id, { name: 'Nut' });
    assert.equal(updated.statusCode, 200);
    const { name, quantity, status } = updated.json();
    assert.deepEqual({ name, quantity, status }, { name: 'Nut', quantity: 5, status: 'archived' });
  });

  it('clears an optional field with null, but not a required one', async () => {
    const { id } = (await post({ name: 'Bolt', quantity: 5 })).json();
    const cleared = await patch(id, { quantity: null });
    assert.equal(cleared.statusCode, 200);
    assert.ok(!('quantity' in cleared.json()));
    assert.ok(!('quantity' in (await stored.findOne())!));

    assert.equal((await patch(id, { name: null })).statusCode, 400);
  });

  it('deletes a record', async () => {
    const { id } = (await post({ name: 'Bolt' })).json();
    const deleted = await app.inject({ method: 'DELETE', url: `/widgets/${id}` });
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, '');
    assert.equal((await app.inject(`/widgets/${id}`)).statusCode, 404);
  });

  it('lists newest first, one page at a time', async () => {
    for (const name of ['A', 'B', 'C']) await post({ name });

    const list = async (query: string) => {
      const { data, ...page } = (await app.inject(`/widgets${query}`)).json();
      return { ...page, names: data.map((widget: { name: string }) => widget.name) };
    };
    assert.deepEqual(await list('?limit=2'), { total: 3, limit: 2, offset: 0, names: ['C', 'B'] });
    assert.deepEqual(await list('?limit=2&offset=2'), {
      total: 3,
      limit: 2,
      offset: 2,
      names: ['A'],
    });
    assert.deepEqual(await list('/'), { total: 3, limit: 20, offset: 0, names: ['C', 'B', 'A'] });
  });

  it('can still read records stored before a field with a default was added', async () => {
    const now = new Date();
    await stored.insertOne({ name: 'Old', createdAt: now, updatedAt: now });
    const response = await app.inject('/widgets');
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data[0].status, 'active');
  });

  for (const [what, method, url, payload] of [
    ['a missing field', 'POST', '/widgets', {}],
    ['an unknown field', 'POST', '/widgets', { name: 'Bolt', colour: 'red' }],
    ['a value outside the list', 'POST', '/widgets', { name: 'Bolt', status: 'lost' }],
    ['text where a number belongs', 'POST', '/widgets', { name: 'Bolt', quantity: '5' }],
    ['null on create', 'POST', '/widgets', { name: 'Bolt', quantity: null }],
    ['an empty change', 'PATCH', `/widgets/${UNKNOWN_ID}`, {}],
    ['an unknown field in a change', 'PATCH', `/widgets/${UNKNOWN_ID}`, { colour: 'red' }],
    ['a malformed id', 'GET', '/widgets/not-an-id', undefined],
    ['a page size over 100', 'GET', '/widgets?limit=101', undefined],
  ] as const) {
    it(`answers 400 for ${what}`, async () => {
      const response = await app.inject({ method, url, payload });
      assert.equal(response.statusCode, 400);
      const { message, ...rest } = response.json();
      assert.ok(message);
      assert.deepEqual(rest, { statusCode: 400, error: 'Bad Request' });
    });
  }

  for (const [method, payload] of [
    ['GET', undefined],
    ['PATCH', { name: 'Nut' }],
    ['DELETE', undefined],
  ] as const) {
    it(`answers 404 when ${method} finds nothing`, async () => {
      const response = await app.inject({ method, url: `/widgets/${UNKNOWN_ID}`, payload });
      assert.equal(response.statusCode, 404);
      assert.deepEqual(response.json(), {
        statusCode: 404,
        error: 'Not Found',
        message: `Widget ${UNKNOWN_ID} was not found`,
      });
    });
  }

  it('treats a malformed id as not found when called from code', async () => {
    await assert.rejects(widgets.get('not-an-id'), { statusCode: 404 });
  });

  it('answers 409 when a unique value is taken, on create and on update', async () => {
    await post({ name: 'Bolt' });
    // Neither record has a code, which must not count as a clash.
    const second = await post({ name: 'Nut' });
    assert.equal(second.statusCode, 201);

    for (const response of [
      await post({ name: 'Bolt' }),
      await patch(second.json().id, { name: 'Bolt' }),
    ]) {
      assert.equal(response.statusCode, 409);
      assert.deepEqual(response.json(), {
        statusCode: 409,
        error: 'Conflict',
        message: 'Another record already uses this name',
      });
    }
  });

  it('hides the cause of an unexpected error', async (t) => {
    t.mock.method(widgets, 'get', async () => {
      throw new Error('internal host db-7 refused');
    });
    const response = await app.inject(`/widgets/${UNKNOWN_ID}`);
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.json(), {
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Something went wrong',
    });
  });

  it('refuses fields and paths it cannot support', () => {
    const fields = { id: Type.String() };
    assert.throws(() => new BaseEntity({ name: 'Bad', path: '/bad', fields }), /cannot define id/);
    assert.throws(() => new BaseEntity({ name: 'Bad', path: 'bad', fields: {} }), /needs a path/);
  });
});

// Never called: these lines only have to pass or fail type checking.
export const typeChecks = () => [
  // @ts-expect-error quantity is a number
  widgets.create({ name: 'Bolt', status: 'active', quantity: '5' }),
  // @ts-expect-error name is required, so it cannot be cleared
  widgets.update(UNKNOWN_ID, { name: null }),
  widgets.update(UNKNOWN_ID, { quantity: null }),
];
