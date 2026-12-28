import { startService } from '@bristles5/base-microservice';
import { Items } from './items.ts';

await startService({
  name: 'items-service',
  entities: [new Items()],
});
