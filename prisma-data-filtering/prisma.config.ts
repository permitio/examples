import { defineConfig } from 'prisma/config';

// The Prisma CLI's settings: the schema in prisma/ and the database at DATABASE_URL.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});
