// Everything a microservice can import. Anything not listed here is internal.
export { loadConfig, type Config } from './config.ts';
export { BaseEntity, type EntityOptions } from './entity.ts';
export type { EntityChanges, EntityInput, EntityPage, EntityRecord, PageQuery } from './entity.schemas.ts';
export { ErrorSchema, HttpError, NotFoundError } from './errors.ts';
export { buildService, startService, type ServiceApp, type ServiceOptions } from './service.ts';

// Re-exported so every service uses the same copy as this package.
export { ObjectId } from 'mongodb';
export { Type, type Static } from 'typebox';
