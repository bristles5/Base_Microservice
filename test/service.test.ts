import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  BaseEntity,
  buildService,
  HttpError,
  Type,
  type EntityInput,
  type ServiceApp,
  type ServiceOptions,
} from '../src/index.ts';
import { startTestMongo } from './helpers.ts';

const fields = { title: Type.String() };

class Notes extends BaseEntity<typeof fields> {
  constructor() {
    super({ name: 'Note', path: '/notes', fields });
  }

  override async create(input: EntityInput<typeof fields>) {
    if (input.title === 'forbidden') throw new HttpError(422, 'That title is not allowed');
    return super.create({ title: input.title.trim() });
  }

  protected override addRoutes(app: ServiceApp) {
    app.get('/count', async () => ({ count: await this.collection.countDocuments() }));
  }
}

describe('buildService', () => {
  let mongo: Awaited<ReturnType<typeof startTestMongo>>;
  const apps: ServiceApp[] = [];

  before(async () => {
    mongo = await startTestMongo();
  });
  after(() => mongo?.stop());
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  const start = async (options: Partial<ServiceOptions> = {}, config = mongo.newConfig()) => {
    const app = await buildService({ name: 'test', entities: [new Notes()], ...options }, config);
    apps.push(app);
    return app;
  };

  it('uses overridden methods and added routes', async () => {
    const app = await start();
    const post = (title: string) =>
      app.inject({ method: 'POST', url: '/notes', payload: { title } });

    assert.equal((await post('  Hello ')).json().title, 'Hello');
    const refused = await post('forbidden');
    assert.equal(refused.statusCode, 422);
    assert.equal(refused.json().message, 'That title is not allowed');
    assert.deepEqual((await app.inject('/notes/count')).json(), { count: 1 });
  });

  it('serves several entities side by side', async () => {
    const tags = new BaseEntity({ name: 'Tag', path: '/tags', fields: { label: Type.String() } });
    const app = await start({ entities: [new Notes(), tags] });
    await app.inject({ method: 'POST', url: '/tags', payload: { label: 'red' } });
    assert.equal((await app.inject('/tags')).json().total, 1);
    assert.equal((await app.inject('/notes')).json().total, 0);
  });

  it('applies setup hooks to every entity route, but not to health checks', async () => {
    const app = await start({
      setup: (scope) => {
        scope.addHook('onRequest', async (request) => {
          if (request.headers['x-key'] !== 'secret') throw new HttpError(401, 'Unknown caller');
        });
      },
    });
    const status = async (url: string, headers = {}) =>
      (await app.inject({ url, headers })).statusCode;
    assert.equal(await status('/notes'), 401);
    assert.equal(await status('/notes/count'), 401);
    assert.equal(await status('/notes', { 'x-key': 'secret' }), 200);
    assert.equal(await status('/health/ready'), 200);
  });

  it('stays live but reports not ready soon after MongoDB goes away', async () => {
    const ownMongo = await startTestMongo();
    const app = await start({}, ownMongo.newConfig());
    assert.equal((await app.inject('/health/ready')).statusCode, 200);

    await ownMongo.stop();
    const asked = Date.now();
    const ready = await app.inject('/health/ready');
    assert.equal(ready.statusCode, 503);
    assert.deepEqual(ready.json(), { status: 'database unavailable' });
    assert.ok(Date.now() - asked < 3000, 'took too long to answer');
    assert.equal((await app.inject('/health/live')).statusCode, 200);
  });

  it('publishes an OpenAPI description, with defaulted fields shown as optional', async () => {
    const jobs = new BaseEntity({
      name: 'Job',
      path: '/jobs',
      fields: { title: Type.String(), priority: Type.Integer({ default: 1 }) },
    });
    const app = await start({ entities: [jobs] });
    const { paths } = (await app.inject('/docs/json')).json();
    assert.deepEqual(Object.keys(paths).sort(), [
      '/health/live',
      '/health/ready',
      '/jobs',
      '/jobs/{id}',
    ]);
    const body = paths['/jobs'].post.requestBody.content['application/json'].schema;
    assert.deepEqual(body.required, ['title']);
  });

  it('answers 404 in the usual shape for an unknown route', async () => {
    const response = await (await start()).inject('/nowhere');
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      statusCode: 404,
      error: 'Not Found',
      message: 'No route for GET /nowhere',
    });
  });

  it('refuses to start when existing data breaks a unique rule', async () => {
    const config = mongo.newConfig();
    const app = await start({}, config);
    for (const title of ['Same', 'Same']) {
      await app.inject({ method: 'POST', url: '/notes', payload: { title } });
    }
    const strict = new BaseEntity({ name: 'Note', path: '/notes', fields, unique: ['title'] });
    await assert.rejects(start({ entities: [strict] }, config), /duplicate key/);
  });
});
