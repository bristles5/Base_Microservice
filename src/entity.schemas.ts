import { Type, type Static, type TObject, type TProperties } from 'typebox';

/** What callers send to create a record. */
export type EntityInput<F extends TProperties> = Static<TObject<F>>;

/** What callers send to change a record. `null` clears an optional field. */
export type EntityChanges<F extends TProperties> = {
  [K in keyof EntityInput<F>]?:
    | EntityInput<F>[K]
    | (undefined extends EntityInput<F>[K] ? null : never);
};

/** What callers get back. */
export type EntityRecord<F extends TProperties> = EntityInput<F> & {
  id: string;
  createdAt: string;
  updatedAt: string;
};

export interface EntityPage<F extends TProperties> {
  data: EntityRecord<F>[];
  total: number;
  limit: number;
  offset: number;
}

export type PageQuery = Static<typeof PageQuerySchema>;

export const PageQuerySchema = Type.Object(
  {
    limit: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
    offset: Type.Integer({ minimum: 0, default: 0 }),
  },
  { additionalProperties: false },
);

export const IdParamsSchema = Type.Object({
  id: Type.String({ pattern: '^[0-9a-fA-F]{24}$', description: 'MongoDB ObjectId' }),
});

/** Works out the request and response schemas from one list of fields. */
export function buildEntitySchemas(fields: TProperties) {
  const entries = Object.entries(fields);
  const required = entries.filter(([, field]) => !Type.IsOptional(field)).map(([key]) => key);

  const input = Type.Unsafe<unknown>({
    type: 'object',
    additionalProperties: false,
    required: required.filter((key) => !('default' in fields[key]!)),
    properties: fields,
  });

  const changes = Type.Unsafe<unknown>({
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: Object.fromEntries(
      entries.map(([key, field]) => {
        // Without this, leaving a field out of a change would reset it to its default.
        const { default: _default, ...schema } = field as { default?: unknown };
        return [key, Type.IsOptional(field) ? { anyOf: [schema, { type: 'null' }] } : schema];
      }),
    ),
  });

  const record = Type.Unsafe<unknown>({
    type: 'object',
    required: ['id', ...required, 'createdAt', 'updatedAt'],
    properties: {
      id: { type: 'string' },
      ...fields,
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  });

  const page = Type.Unsafe<unknown>({
    type: 'object',
    required: ['data', 'total', 'limit', 'offset'],
    properties: {
      data: { type: 'array', items: record },
      total: { type: 'integer' },
      limit: { type: 'integer' },
      offset: { type: 'integer' },
    },
  });

  return { input, changes, record, page };
}
