import { STATUS_CODES } from 'node:http';
import type { FastifyError, FastifyInstance } from 'fastify';
import { Type } from 'typebox';

/** The shape of every error this service returns. */
export const ErrorSchema = Type.Object({
  statusCode: Type.Integer(),
  error: Type.String(),
  message: Type.String(),
});

/** Throw one of these from a service to choose the status code. */
export class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class NotFoundError extends HttpError {
  constructor(entity: string, id: string) {
    super(404, `${entity} ${id} was not found`);
  }
}

const MONGO_DUPLICATE_KEY = 11000;

function toHttpError(error: FastifyError): HttpError {
  if (Number(error.code) === MONGO_DUPLICATE_KEY) {
    const fields = Object.keys((error as { keyPattern?: object }).keyPattern ?? {});
    return new HttpError(409, `Another record already uses this ${fields.join(' and ') || 'value'}`);
  }

  const statusCode = error.statusCode ?? 500;
  // The real cause of a 5xx is logged, never sent to the caller.
  return statusCode >= 400 && statusCode < 500
    ? new HttpError(statusCode, error.message)
    : new HttpError(500, 'Something went wrong');
}

const toBody = ({ statusCode, message }: HttpError) => ({
  statusCode,
  error: STATUS_CODES[statusCode] ?? 'Error',
  message,
});

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const httpError = toHttpError(error);
    if (httpError.statusCode >= 500) request.log.error(error);
    return reply.code(httpError.statusCode).send(toBody(httpError));
  });

  app.setNotFoundHandler((request, reply) => {
    const error = new HttpError(404, `No route for ${request.method} ${request.url}`);
    return reply.code(404).send(toBody(error));
  });
}
