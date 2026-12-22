import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createApp } from '../apps/server/src/app.js'
import { settings, developmentTarget } from '../apps/server/src/config.js'
import { catalogPaise } from '../packages/shared/src/index.js'

const host = 'ep-local-test-abcdef12.example.aws.neon.tech'
const env = {
  DATABASE_URL: ['postgresql:', '//user:example@', host, '/sample?sslmode=require'].join(''),
  DEV_DATABASE_HOST: host, DEV_DATABASE_NAME: 'sample',
}
const config = { CORS_ORIGINS: ['https://app.example'], JSON_LIMIT_BYTES: 32 }

describe('configuration', () => {
  it('keeps database configuration out of the public template', () => {
    const template = parseEnv(readFileSync('.env.example', 'utf8'))
    for (const key of ['DATABASE_URL', 'DEV_DATABASE_HOST', 'DEV_DATABASE_NAME']) {
      expect(template[key] === '').toBe(true)
    }
  })
  it('validates direct TLS development settings', () => {
    expect(developmentTarget(env).ssl.rejectUnauthorized).toBe(true)
  })
  it.each([{ PORT: '0' }, { DATABASE_URL: '' }, { CORS_ORIGINS: '*' }, { JSON_LIMIT_BYTES: '-1' }])(
    'rejects invalid configuration', patch => {
      expect(() => settings({ ...env, ...patch })).toThrow('Invalid environment configuration')
    })
  it.each([{ NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { DEV_DATABASE_NAME: 'other' },
    { DEV_DATABASE_HOST: 'other' }, { DATABASE_URL: env.DATABASE_URL.replace('require','disable') }])(
    'refuses unsafe write targets', patch => {
      expect(() => developmentTarget({ ...env, ...patch })).toThrow()
    })
})

describe('HTTP boundary', () => {
  it('returns liveness without querying PostgreSQL', async () => {
    const probe = vi.fn(async () => false)
    const result = await request(createApp(config, probe, vi.fn())).get('/health')
      .set('Origin', 'https://app.example').set('X-Request-ID', 'untrusted')
      .expect(200, { status: 'ok' })
    expect(probe).not.toHaveBeenCalled()
    expect(result.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/)
    expect(result.headers['access-control-allow-origin']).toBe('https://app.example')
    expect(result.headers['x-content-type-options']).toBe('nosniff')
  })
  it('signals readiness only when the probe succeeds', async () => {
    const app = createApp(config, async () => true, vi.fn())
    const result = await request(app).get('/ready').set('Origin', 'https://other.example')
      .expect(200, { status: 'ready' })
    expect(result.headers['access-control-allow-origin']).toBeUndefined()
  })
  it('redacts probe failures, query strings and credentials', async () => {
    const write = vi.fn()
    const app = createApp(config, async () => { throw new Error('private-marker') }, write)
    await request(app).get('/ready?key=private-marker').set('Authorization', 'Bearer private-marker')
      .expect(503, { status: 'unavailable' })
    expect(write).toHaveBeenCalledOnce()
    expect(JSON.stringify(write.mock.calls)).not.toContain('private-marker')
  })
  it('handles malformed and oversized JSON, wrong media and unknown routes', async () => {
    const app = createApp(config, async () => true, vi.fn())
    const result = await request(app).post('/').type('json').send('{').expect(400)
    expect(result.body.requestId).toEqual(result.headers['x-request-id'])
    await request(app).post('/').send({ text: 'a'.repeat(50) }).expect(413)
    await request(app).post('/').type('text').send('unsupported').expect(415)
    await request(app).get('/missing').expect(404)
  })
})

it('stores whole rupees as exact positive integer paise', () => {
  expect(catalogPaise(123)).toBe(12300)
  for (const n of [0, -1, 1.5, Infinity, 21474837]) expect(() => catalogPaise(n)).toThrow()
})
