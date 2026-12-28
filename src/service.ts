import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Ajv, type Options as AjvOptions } from 'ajv';
import addFormats from 'ajv-formats';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify';
import { MongoClient, type Db } from 'mongodb';
import { loadConfig, type Config } from './config.ts';
import { registerErrorHandling } from './errors.ts';
import { addHealthRoutes } from './health.routes.ts';

/** The Fastify app, set up so route types come from their schemas. */
export type ServiceApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;

/** What the service needs from an entity. Every `BaseEntity` provides it. */
export interface ServiceEntity {
  readonly path: string;
  connect(db: Db): Promise<void>;
  register(app: ServiceApp): Promise<void>;
}

export interface ServiceOptions {
  /** Shown in logs and the API docs. */
  name: string;
  /** Shown in the API docs. */
  version?: string;
  entities: ServiceEntity[];
  /**
   * Runs before the entity routes are added. Hooks added here cover every
   * entity but not the health checks or docs, so a trust check belongs here.
   */
  setup?: (app: ServiceApp) => void | Promise<void>;
}

/** Connects to MongoDB and builds the app without opening a port. Closing the app disconnects. */
export async function buildService(
  options: ServiceOptions,
  config: Config = loadConfig(),
): Promise<ServiceApp> {
  const client = new MongoClient(config.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
    // Leave undefined values out instead of storing them as null.
    ignoreUndefined: true,
  });

  try {
    await client.connect();
    const db = client.db();
    await Promise.all(options.entities.map((entity) => entity.connect(db)));

    const app = await createApp(options, config, db);
    // Runs after open requests have finished.
    app.addHook('onClose', () => client.close());
    await app.ready();
    return app;
  } catch (error) {
    await client.close();
    throw error;
  }
}

/** Runs the service until it is told to stop. Exits the process if it cannot start. */
export async function startService(options: ServiceOptions): Promise<void> {
  try {
    const config = loadConfig();
    const app = await buildService(options, config);

    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        app.log.info(`${signal} received, shutting down`);
        app.close().catch((error: unknown) => {
          app.log.error(error);
          process.exitCode = 1;
        });
      });
    }

    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    console.error(`Could not start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

async function createApp(options: ServiceOptions, config: Config, db: Db): Promise<ServiceApp> {
  const app: ServiceApp = Fastify({
    logger: {
      name: options.name,
      level: config.LOG_LEVEL,
      ...(config.LOG_PRETTY && { transport: { target: 'pino-pretty' } }),
    },
    // Reuse the orchestrator's request ID so one call can be followed across services.
    requestIdHeader: 'x-request-id',
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<TypeBoxTypeProvider>();

  useStrictValidation(app);
  registerErrorHandling(app);

  await app.register(swagger, {
    openapi: { info: { title: options.name, version: options.version ?? '1.0.0' } },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  addHealthRoutes(app, db);

  await app.register(async (scope: ServiceApp) => {
    await options.setup?.(scope);
    for (const entity of options.entities) {
      await scope.register(async (routes: ServiceApp) => entity.register(routes), {
        prefix: entity.path,
      });
    }
  });

  return app;
}

/**
 * Unknown fields are rejected instead of dropped, so typos are noticed. Text is
 * converted to numbers in URLs, where everything is text, but never in JSON
 * bodies, where it would turn null into "" or 0.
 */
function useStrictValidation(app: ServiceApp): void {
  const create = (options: AjvOptions) => {
    const ajv = new Ajv({ useDefaults: true, ...options });
    addFormats.default(ajv);
    return ajv;
  };
  const forBodies = create({});
  const forUrls = create({ coerceTypes: 'array' });
  app.setValidatorCompiler(({ schema, httpPart }) =>
    (httpPart === 'body' ? forBodies : forUrls).compile(schema as object),
  );
}
