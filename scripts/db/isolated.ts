import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export async function isolatedDatabase() {
  const db = new PGlite()
  try {
    await db.exec('CREATE SCHEMA twiggy_test; SET search_path TO twiggy_test')
    await db.exec(readFileSync('apps/server/prisma/migrations/20261222000000_initial/migration.sql', 'utf8'))
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}
