import { pushSchema } from '#e2e/database';
import { TEST_DATABASE_URL } from '#e2e/fixture';

export default function setup(): void {
  pushSchema(TEST_DATABASE_URL);
}
