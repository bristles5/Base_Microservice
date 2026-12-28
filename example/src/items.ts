import {
  BaseEntity,
  HttpError,
  Type,
  type EntityChanges,
  type ServiceApp,
} from '@bristles5/base-microservice';

const fields = {
  name: Type.String({ minLength: 1, maxLength: 200 }),
  description: Type.Optional(Type.String({ maxLength: 2000 })),
  status: Type.Enum(['active', 'archived'], { default: 'active' }),
};

export class Items extends BaseEntity<typeof fields> {
  constructor() {
    super({ name: 'Item', path: '/items', fields, unique: ['name'] });
  }

  // A rule: override a base method, then call super to do the usual work.
  override async update(id: string, changes: EntityChanges<typeof fields>) {
    const item = await this.get(id);
    if (item.status === 'archived' && changes.status !== 'active') {
      throw new HttpError(409, 'This item is archived. Set its status to active to change it.');
    }
    return super.update(id, changes);
  }

  // An extra route: GET /items/summary
  protected override addRoutes(app: ServiceApp) {
    app.get(
      '/summary',
      {
        schema: {
          tags: [this.name],
          summary: 'Count items by status',
          response: { 200: Type.Object({ active: Type.Integer(), archived: Type.Integer() }) },
        },
      },
      async () => {
        const [active, archived] = await Promise.all([
          this.collection.countDocuments({ status: 'active' }),
          this.collection.countDocuments({ status: 'archived' }),
        ]);
        return { active, archived };
      },
    );
  }
}
