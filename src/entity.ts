import { ObjectId, type Collection, type Db, type Document, type IndexDescription } from 'mongodb';
import { Type, type TProperties } from 'typebox';
import {
  buildEntitySchemas,
  IdParamsSchema,
  PageQuerySchema,
  type EntityChanges,
  type EntityInput,
  type EntityPage,
  type EntityRecord,
  type PageQuery,
} from './entity.schemas.ts';
import { ErrorSchema, NotFoundError } from './errors.ts';
import type { ServiceApp } from './service.ts';

export interface EntityOptions<F extends TProperties> {
  /** Singular name, used in messages and docs: `Order`. */
  name: string;
  /** Where its routes live: `/orders`. */
  path: string;
  /** The entity's own fields. `id`, `createdAt` and `updatedAt` are added for you. */
  fields: F;
  /** Fields that no two records may share. */
  unique?: (keyof F & string)[];
  /** Any other MongoDB indexes. */
  indexes?: IndexDescription[];
  /** MongoDB collection name. Defaults to the path without its slash. */
  collection?: string;
}

/** How a record is stored. */
type StoredRecord<F extends TProperties> = EntityInput<F> & {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

const RESERVED_FIELDS = ['id', '_id', 'createdAt', 'updatedAt'];

/**
 * An entity with storage, validation, docs and list, get, create, update and
 * delete routes. Extend it and override a method to add rules, or `addRoutes`
 * to add routes. The routes call the methods, so overrides apply to both.
 */
export class BaseEntity<F extends TProperties> {
  readonly name: string;
  readonly path: string;
  readonly #options: EntityOptions<F>;
  #collection: Collection<Document> | undefined;

  constructor(options: EntityOptions<F>) {
    const reserved = RESERVED_FIELDS.filter((field) => field in options.fields);
    if (reserved.length > 0) {
      throw new Error(`${options.name} cannot define ${reserved.join(', ')}: the base entity does`);
    }
    if (!/^\/[^/]/.test(options.path)) {
      throw new Error(`${options.name} needs a path like /orders, not "${options.path}"`);
    }
    this.name = options.name;
    this.path = options.path;
    this.#options = options;
  }

  async list({ limit, offset }: PageQuery): Promise<EntityPage<F>> {
    const [docs, total] = await Promise.all([
      // Newest first. IDs are unique, so pages never overlap on equal values.
      this.#records.find().sort({ _id: -1 }).skip(offset).limit(limit).toArray(),
      this.#records.countDocuments(),
    ]);
    return { data: docs.map((doc) => this.toRecord(doc)), total, limit, offset };
  }

  async get(id: string): Promise<EntityRecord<F>> {
    const doc = await this.#records.findOne({ _id: this.#objectId(id) });
    if (!doc) throw new NotFoundError(this.name, id);
    return this.toRecord(doc);
  }

  async create(input: EntityInput<F>): Promise<EntityRecord<F>> {
    const now = new Date();
    const doc = { ...input, _id: new ObjectId(), createdAt: now, updatedAt: now };
    await this.#records.insertOne(doc);
    return this.toRecord(doc);
  }

  async update(id: string, changes: EntityChanges<F>): Promise<EntityRecord<F>> {
    const set: Document = { updatedAt: new Date() };
    const unset: Document = {};
    for (const [key, value] of Object.entries(changes)) {
      if (value === null && Type.IsOptional(this.#options.fields[key]!)) unset[key] = '';
      else set[key] = value;
    }

    const doc = await this.#records.findOneAndUpdate(
      { _id: this.#objectId(id) },
      { $set: set, ...(Object.keys(unset).length > 0 && { $unset: unset }) },
      { returnDocument: 'after' },
    );
    if (!doc) throw new NotFoundError(this.name, id);
    return this.toRecord(doc);
  }

  async delete(id: string): Promise<void> {
    const { deletedCount } = await this.#records.deleteOne({ _id: this.#objectId(id) });
    if (deletedCount === 0) throw new NotFoundError(this.name, id);
  }

  /** Override to add routes. Paths are relative to the entity's own path. */
  protected addRoutes(_app: ServiceApp): void | Promise<void> {}

  /** The MongoDB collection, for queries the base methods do not cover. */
  protected get collection(): Collection<StoredRecord<F>> {
    return this.#records as unknown as Collection<StoredRecord<F>>;
  }

  /** Turns a stored document into what callers get back. */
  protected toRecord(doc: Document): EntityRecord<F> {
    const { _id, createdAt, updatedAt, ...fields } = doc;
    return {
      id: _id.toHexString(),
      ...fields,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    } as EntityRecord<F>;
  }

  /** Called once by the service at startup. */
  async connect(db: Db): Promise<void> {
    const { collection = this.path.slice(1), unique = [], indexes = [] } = this.#options;
    this.#collection = db.collection(collection);
    const all: IndexDescription[] = [
      // Sparse, so records that leave out an optional field do not clash.
      ...unique.map((field) => ({ key: { [field]: 1 }, unique: true, sparse: true })),
      ...indexes,
    ];
    if (all.length > 0) await this.#collection.createIndexes(all);
  }

  /** Called once by the service at startup. */
  async register(app: ServiceApp): Promise<void> {
    const schemas = buildEntitySchemas(this.#options.fields);
    const tags = [this.name];
    const label = this.name.toLowerCase();

    app.get(
      '',
      {
        schema: {
          tags,
          summary: `List ${label} records, newest first`,
          querystring: PageQuerySchema,
          response: { 200: schemas.page, 400: ErrorSchema },
        },
      },
      async (request) => this.list(request.query),
    );

    app.get(
      '/:id',
      {
        schema: {
          tags,
          summary: `Get one ${label}`,
          params: IdParamsSchema,
          response: { 200: schemas.record, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request) => this.get(request.params.id),
    );

    app.post(
      '',
      {
        schema: {
          tags,
          summary: `Create one ${label}`,
          body: schemas.input,
          response: { 201: schemas.record, 400: ErrorSchema, 409: ErrorSchema },
        },
      },
      async (request, reply) => {
        const record = await this.create(request.body as EntityInput<F>);
        return reply.code(201).send(record);
      },
    );

    app.patch(
      '/:id',
      {
        schema: {
          tags,
          summary: `Change some fields of one ${label}`,
          params: IdParamsSchema,
          body: schemas.changes,
          response: { 200: schemas.record, 400: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema },
        },
      },
      async (request) => this.update(request.params.id, request.body as EntityChanges<F>),
    );

    app.delete(
      '/:id',
      {
        schema: {
          tags,
          summary: `Delete one ${label}`,
          params: IdParamsSchema,
          response: { 204: Type.Null(), 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        await this.delete(request.params.id);
        return reply.code(204).send(null);
      },
    );

    await this.addRoutes(app);
  }

  get #records(): Collection<Document> {
    if (!this.#collection) throw new Error(`${this.name} is not connected to a database yet`);
    return this.#collection;
  }

  #objectId(id: string): ObjectId {
    if (!ObjectId.isValid(id)) throw new NotFoundError(this.name, id);
    return new ObjectId(id);
  }
}
