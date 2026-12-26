import { z } from 'zod'

const database = z.string().refine(value => {
  try {
    const url = new URL(value)
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && Boolean(url.username && url.password && url.hostname && /^\/[\w-]+$/.test(url.pathname))
      && !url.hash && (!url.port || url.port === '5432')
      && ['require', 'verify-full'].includes(url.searchParams.get('sslmode') ?? '')
      && [...url.searchParams.keys()].every(k => ['sslmode', 'channel_binding'].includes(k))
  } catch { return false }
})

const config = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: database,
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  TRAVEL_SPEED_KMH: z.coerce.number().min(1).max(200).default(20),
  ORDER_STEP_SECONDS: z.coerce.number().int().min(1).max(86400).default(15),
  ORDER_MODE: z.enum(['demo','realtime']).default('demo'),
  JSON_LIMIT_BYTES: z.coerce.number().int().min(1).max(1048576).default(65536),
  MCP_HOSTS: z.string().default('localhost,127.0.0.1,[::1]').transform(s =>
    s.split(',').map(host => host.trim().toLowerCase())).pipe(
      z.array(z.string().regex(/^(?:[a-z0-9.-]+|\[::1\])$/)).min(1)),
  CORS_ORIGINS: z.string().default('').transform(s => s.split(',').map(v => v.trim()).filter(Boolean))
    .pipe(z.array(z.string().refine(s => {
      try { return /^https?:/.test(s) && new URL(s).origin === s } catch { return false }
    }))),
})

export function settings(env: NodeJS.ProcessEnv) {
  const result = config.safeParse(env)
  if (!result.success) throw new Error('Invalid environment configuration')
  return result.data
}

export type Settings = ReturnType<typeof settings>

// Never pass arbitrary URL options (such as ssl overrides) to the driver.
export function connection(url: string) {
  const u = new URL(url)
  return {
    host: u.hostname, port: 5432, database: u.pathname.slice(1),
    user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    ssl: { rejectUnauthorized: true }, enableChannelBinding: true,
    connectionTimeoutMillis: 5000, max: 5,
  }
}

export function developmentTarget(env: NodeJS.ProcessEnv) {
  const config = settings(env)
  const db = connection(config.DATABASE_URL)
  if (config.NODE_ENV !== 'development' || db.host !== env.DEV_DATABASE_HOST
    || db.database !== env.DEV_DATABASE_NAME || !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(db.host)
    || db.host.includes('-pooler.') || /(^|[-_.])prod(uction)?([-_.]|$)/i.test(db.database + '.' + db.host)) {
    throw new Error('Development target rejected')
  }
  return db
}
