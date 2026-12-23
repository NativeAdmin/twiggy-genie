import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/client.js'
import { connection } from './config.js'

export function openDatabase(url: string) {
  const adapter = new PrismaPg({ ...connection(url), query_timeout: 5000, statement_timeout: 4500 },
    { schema: 'twiggy_dev' })
  const client = new PrismaClient({ adapter, log: [] })
  return {
    client,
    async probe() {
      const rows = await client.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`
      return rows[0]?.ok === 1
    },
    close: () => client.$disconnect(),
  }
}
