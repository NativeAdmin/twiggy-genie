import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/client.js'
import { connection } from './config.js'

export function openDatabase(url: string, production: boolean) {
  const adapter = new PrismaPg({ ...connection(url), query_timeout: 5000, statement_timeout: 4500 },
    { schema: production ? 'twiggy_prod' : 'twiggy_dev' })
  const client = new PrismaClient({ adapter, log: [] })
  return {
    client,
    async probe() {
      const rows = await client.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`
      if (rows[0]?.ok !== 1) return false
      if (!production) return true
      const [restaurants,dishes]=await Promise.all([client.restaurant.count(),client.dish.count()])
      return restaurants===120 && dishes===3000
    },
    close: () => client.$disconnect(),
  }
}
