# @bristles5/base-microservice

A shared package for building small services on Node, Fastify and MongoDB. Install it in a microservice and extend `BaseEntity`. Storage, validation, routes, errors, health checks and API docs come with it, so a service holds only what is unique to its entity.

> **No access control yet.** Every caller can read and change everything. Keep services on a private network. See [Auth](#auth).

## Set up a computer

The package is private, on GitHub Packages, so each computer has to sign in once.

1. On GitHub, create a **classic** personal access token (Settings > Developer settings > Personal access tokens). Tick `read:packages` to install, and `write:packages` as well to release versions.
2. Run this, and enter your GitHub username, with the token as the password:

   ```sh
   npm login --scope=@bristles5 --auth-type=legacy --registry=https://npm.pkg.github.com
   ```

npm saves the token in the `.npmrc` file in your home folder. Never put it in a project folder. All other packages still come from the public npm registry.

## Quick start

You need Node 24 or newer and a MongoDB to connect to.

```sh
npm init -y
npm pkg set type=module
npm install @bristles5/base-microservice
```

Then add two files:

```ts
// src/orders.ts
import { BaseEntity, Type } from '@bristles5/base-microservice';

const fields = {
  number: Type.String({ minLength: 1 }),
  quantity: Type.Integer({ minimum: 1 }),
  notes: Type.Optional(Type.String()),
  status: Type.Enum(['open', 'shipped'], { default: 'open' }),
};

export class Orders extends BaseEntity<typeof fields> {
  constructor() {
    super({ name: 'Order', path: '/orders', fields, unique: ['number'] });
  }
}
```

```ts
// src/server.ts
import { startService } from '@bristles5/base-microservice';
import { Orders } from './orders.ts';

await startService({ name: 'orders-service', entities: [new Orders()] });
```

Put your database's address in a file named `.env`:

```
MONGODB_URI=mongodb://127.0.0.1:27017/orders
```

Then run it:

```sh
node --env-file=.env src/server.ts
```

That serves `GET /orders`, `GET /orders/:id`, `POST /orders`, `PATCH /orders/:id` and `DELETE /orders/:id`, with docs at http://127.0.0.1:3000/docs. The base adds `id`, `createdAt` and `updatedAt`.

## Extend an entity

Everything used below is imported from `@bristles5/base-microservice`.

**Add a rule** by overriding `list`, `get`, `create`, `update` or `delete`. Call `super` to do the usual work.

```ts
override async create(input: EntityInput<typeof fields>) {
  if (input.quantity > 100) throw new HttpError(422, 'Orders are limited to 100');
  return super.create(input);
}
```

**Add a route** by overriding `addRoutes`. Paths start from the entity's own path, and `this.collection` is the MongoDB collection.

```ts
protected override addRoutes(app: ServiceApp) {
  app.get('/open-count', async () => ({
    open: await this.collection.countDocuments({ status: 'open' }),
  }));
}
```

**Add a field** to `fields`. If records already exist, make it optional or give it a default. Otherwise reading the older records fails.

[example/](example/) is a complete service with a rule, a route, tests and Docker files.

## Start from the example

This gives you tests, Docker files and restart on save as well.

1. Copy the `example` folder to its own repo, without `node_modules` and `package-lock.json`.
2. Swap its link to this repo for the published package:

   ```sh
   npm install @bristles5/base-microservice@latest
   ```

3. Replace `items-service` with your service's name in `package.json`, `src/server.ts`, `.env.example` and `docker-compose.yml`.
4. Replace `src/items.ts` and `test/items.test.ts` with your entity.
5. Run it:

   ```sh
   cp .env.example .env
   docker compose up -d mongo
   npm run dev
   ```

To run the service in a container too, stop `npm run dev` and use `docker compose up --build`. The build reads your npm sign-in from your home folder to install the package, and does not keep it in the image.

## What callers can rely on

- **Errors** always look like `{ "statusCode": 404, "error": "Not Found", "message": "..." }`. The base uses 400 for bad input (including unknown fields), 404 for not found, 409 for a duplicate and 500 for anything unexpected.
- **Lists** take `limit` (1 to 100, default 20) and `offset`, and return `{ data, total, limit, offset }`, newest first.
- **Changes** touch only the fields that are sent. Sending `null` clears an optional field.
- **Tracing:** send an `x-request-id` header and it appears as `reqId` in the service's logs.
- **Health:** `/health/live` says the process is up. `/health/ready` returns 503 when MongoDB is unreachable.

## Work on this package

```sh
npm install
npm run build
npm test
npm run typecheck
```

The tests start their own temporary MongoDB, so Docker is not needed. The first run downloads it (about 800 MB on Windows).

The example uses this folder directly, so run `npm run build` after a change, then `npm install` and `npm test` in `example`.

### Release a version

The computer needs to be [set up](#set-up-a-computer) with a `write:packages` token.

1. Commit your changes.
2. Run `npm version patch` for a fix, `minor` for an addition, or `major` if services have to change their code. This commits and tags the new version. Skip this step for the very first release.
3. Run `npm publish`. It checks types, runs the tests and builds before uploading.

New packages on GitHub start out private. Services stay on the version in their `package-lock.json` until they run `npm update`.

## Auth

Login, sessions and tokens belong in the orchestrator, so this package has none. It also does not check that a request came from the orchestrator, so anyone who can reach a service has full access. For that reason a service accepts calls only from its own machine unless `HOST` is changed, and Docker Compose publishes its ports to the same machine only.

Before a service runs anywhere other people can reach, add a check in `setup`. It covers every entity route and leaves the health checks and docs open.

```ts
await startService({
  name: 'orders-service',
  entities: [new Orders()],
  setup: (app) => {
    app.addHook('onRequest', async (request) => {
      // Throw new HttpError(401, '...') if the caller is not the orchestrator.
    });
  },
});
```

Once the check is settled, build it into this package so that every service gets it with an upgrade.
