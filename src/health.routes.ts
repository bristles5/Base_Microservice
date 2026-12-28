import type { Db } from 'mongodb';
import { Type } from 'typebox';
import type { ServiceApp } from './service.ts';

const HealthSchema = Type.Object({ status: Type.String() });

/** Asks MongoDB directly, because a connection can look open after the server has gone. */
async function isDatabaseReady(db: Db): Promise<boolean> {
  try {
    await db.command({ ping: 1 }, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

export function addHealthRoutes(app: ServiceApp, db: Db): void {
  app.get(
    '/health/live',
    { schema: { tags: ['Health'], summary: 'Is the process up?', response: { 200: HealthSchema } } },
    async () => ({ status: 'ok' }),
  );

  app.get(
    '/health/ready',
    {
      schema: {
        tags: ['Health'],
        summary: 'Can it serve requests? Checks MongoDB.',
        response: { 200: HealthSchema, 503: HealthSchema },
      },
    },
    async (_request, reply) => {
      if (await isDatabaseReady(db)) return { status: 'ok' };
      return reply.code(503).send({ status: 'database unavailable' });
    },
  );
}
