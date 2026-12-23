import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export async function isolatedDatabase() {
  const db = new PGlite()
  try {
    await db.exec('CREATE SCHEMA twiggy_test; SET search_path TO twiggy_test')
    const base = 'apps/server/prisma/migrations'
    for (const directory of readdirSync(base).filter(name => /^\d+_/.test(name)).sort()) {
      await db.exec(readFileSync(`${base}/${directory}/migration.sql`, 'utf8'))
    }
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}
