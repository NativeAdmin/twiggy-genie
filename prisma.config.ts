import { defineConfig } from 'prisma/config'

// The native diff engine requires a datasource even for offline schema comparisons.
const url = process.env.TWIGGY_MIGRATION_URL ?? 'postgresql://localhost:1/offline'
export default defineConfig({
  schema: 'apps/server/prisma/schema.prisma',
  migrations: { path: 'apps/server/prisma/migrations' },
  datasource: { url },
})
