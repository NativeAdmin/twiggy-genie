import { randomBytes } from 'node:crypto'
import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import { beforeAll, afterAll, it, expect, vi } from 'vitest'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../apps/server/src/generated/client.js'
import { SignJWT } from 'jose'
import bcrypt from 'bcrypt'
import request from 'supertest'
import { isolatedDatabase } from '../scripts/db/isolated.js'
import { createApp } from '../apps/server/src/app.js'
import { identityRoutes } from '../apps/server/src/auth/routes.js'
import { signingKey } from '../apps/server/src/auth/identity.js'

let store: Awaited<ReturnType<typeof isolatedDatabase>>
let socket: PGLiteSocketServer
let db: PrismaClient
let api: ReturnType<typeof request>
const key = randomBytes(48)
const config = { JSON_LIMIT_BYTES: 8192, CORS_ORIGINS: [] }
const log = vi.fn()
const creds = { email: ' Person@Example.org ', password: randomBytes(20).toString('hex') + 'Az8' }
const prefs = { diet: 'veg', city: 'Pune', allergens: [' tree nut ', 'soy', 'Soy'], budget: 123.45 }
const address = { label: 'Home', addressLine: 'Sample lane', city: 'Pune', lat: 18, lng: 73 }
const bearer = (token: string) => 'Bearer ' + token
async function evaluate() {
  const response = await api.post('/api/eval/token').send(prefs)
  expect(response.status).toBe(200)
  expect(Object.keys(response.body)).toEqual(['token'])
  return bearer(response.body.token)
}

beforeAll(async () => {
  store = await isolatedDatabase()
  socket = new PGLiteSocketServer({ db: store, host: '127.0.0.1', port: 0 })
  await socket.start()
  const port = Number(socket.getServerConn().split(':').pop())
  const adapter = new PrismaPg({
    host: '127.0.0.1', port, user: 'postgres', database: 'postgres', max: 1,
    connectionTimeoutMillis: 4000,
  }, { schema: 'twiggy_test' })
  db = new PrismaClient({ adapter, log: [] })
  await db.restaurant.createMany({ data: [0,1].map(i => ({
    id: 'R99' + i, name: 'Synthetic', city: 'Pune', cuisine: 'Sample', description: 'Untrusted',
    lat: 18 + i, lng: 73 + i, isOpen: i === 0, rating: 4, priceBand: 1, openHours: '08:00-10:00',
  })) })
  api = request(createApp(config, async () => true, log, identityRoutes(db, key)))
}, 45000)

afterAll(async () => {
  await db?.$disconnect()
  await socket?.stop()
  await store?.close()
}, 15000)

it('keeps key material out of the example and refuses weak configuration', () => {
  expect(parseEnv(readFileSync('.env.example', 'utf8')).JWT_SECRET === '').toBe(true)
  expect(() => signingKey({})).toThrow()
  expect(() => signingKey({ JWT_SECRET: 'short' })).toThrow()
})

it('registers once, stores a bcrypt hash, authenticates and revokes all tokens', async () => {
  const result = await api.post('/api/auth/signup').send(creds)
  expect(result.status).toBe(201)
  const user = await db.user.findUniqueOrThrow({ where: { email: 'person@example.org' } })
  expect(await bcrypt.compare(creds.password, user.passwordHash!)).toBe(true)
  expect(bcrypt.getRounds(user.passwordHash!)).toBe(12)
  const duplicate = await api.post('/api/auth/signup').send({ ...creds, email: user.email })
  expect(duplicate.status).toBe(409)
  const login = await api.post('/api/auth/login').send(creds)
  expect(login.status).toBe(200)
  const header = bearer(login.body.token)
  const me = await api.get('/api/auth/me').set('Authorization', header)
  expect(me.status).toBe(200)
  expect(me.body.user.email).toBe(user.email)
  const replies = JSON.stringify([login.body,result.body,me.body])
  expect([user.passwordHash!,creds.password,'passwordHash','sessionRevision'].some(s => replies.includes(s))).toBe(false)
  const logs = JSON.stringify(log.mock.calls)
  expect([login.body.token,creds.password,user.passwordHash!].some(s => logs.includes(s))).toBe(false)
  await api.post('/api/auth/logout').set('Authorization', header).expect(204)
  await api.get('/api/auth/me').set('Authorization', header).expect(401)
  await api.get('/api/profile').set('Authorization', bearer(result.body.token)).expect(401)
}, 15000)

it('returns the same error for unknown and incorrect login', async () => {
  const stored = await db.user.create({ data: {
    email: 'known@example.org', passwordHash: await bcrypt.hash(randomBytes(16).toString('hex'),12),
  } })
  for (const email of [stored.email,'unknown@example.org']) {
    const res = await api.post('/api/auth/login').send({ email, password: 'wrong' })
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('invalid_credentials')
  }
}, 10000)

it.each([{ email: 'bad' }, { password: 'weak' }, { password: 'é'.repeat(36) + '9' }, { userId: 'other' }])(
  'rejects invalid registration %#', async patch => {
    await api.post('/api/auth/signup').send({ ...creds, ...patch }).expect(400)
  })

it('rejects missing, malformed and tampered tokens', async () => {
  await api.get('/api/auth/me').expect(401)
  await api.get('/api/profile').set('Authorization','Bearer invalid').expect(401)
  const token = await evaluate()
  const pos = token.lastIndexOf('.') + 1
  const changed = token.slice(0,pos) + (token[pos] === 'A' ? 'B' : 'A') + token.slice(pos+1)
  await api.get('/api/profile').set('Authorization', changed).expect(401)
})
it.each(['expired','issuer','audience','algorithm'])('rejects invalid signed JWT %s', async reason => {
  const h = await evaluate()
  const id = (await api.get('/api/auth/me').set('Authorization',h)).body.user.id
  const token = await new SignJWT({ rev: 0, kind: 'eval' }).setSubject(id).setIssuedAt().setJti('test')
    .setProtectedHeader({ alg: reason === 'algorithm' ? 'HS384' : 'HS256', typ: 'JWT' })
    .setIssuer(reason === 'issuer' ? 'wrong' : 'twiggy-genie')
    .setAudience(reason === 'audience' ? 'wrong' : 'twiggy-api')
    .setExpirationTime(reason === 'expired' ? 1 : '1h').sign(key)
  await api.get('/api/auth/me').set('Authorization',bearer(token)).expect(401)
})

it('persists normalized preferences, paise and independent evaluation identities', async () => {
  const a = await evaluate()
  const b = await evaluate()
  const me = async (h: string) => (await api.get('/api/auth/me').set('Authorization', h)).body.user
  const first = await me(a)
  expect(first.isEvaluation).toBe(true)
  expect(first.id).not.toBe((await me(b)).id)
  const persisted = await db.userProfile.findUniqueOrThrow({ where: { userId: first.id } })
  expect(persisted.budgetPaise).toBe(12345)
  const profile = await api.get('/api/profile').set('Authorization', b)
  expect(profile.body).toMatchObject({ ...prefs, allergens: ['soy','tree_nut'] })
  const update = await api.patch('/api/profile').set('Authorization', a)
    .send({ displayName: 'Test', diet: 'jain', budget: 0.29, city: 'Mumbai', allergens: [] })
  expect(update.body).toMatchObject({ displayName: 'Test', budget: 0.29, diet: 'jain', allergens: [], city: 'Mumbai' })
  const stored = await db.userProfile.findUniqueOrThrow({ where: { userId: first.id } })
  expect(stored.budgetPaise).toBe(29)
  const cleared = await api.patch('/api/profile').set('Authorization',a).send({ budget:null }).expect(200)
  expect(cleared.body.budget).toBeNull()
  expect((await api.get('/api/profile').set('Authorization',b)).body).toEqual(profile.body)
  const list = await api.get('/api/addresses').set('Authorization', b)
  expect(list.body).toMatchObject([{ lat: 18.5, lng: 73.5, isDefault: true }])
  expect(await db.restaurant.count()).toBe(2)
})
it('accepts omitted evaluation budget', async () => {
  const r = await api.post('/api/eval/token').send({ city:'Pune', diet:'eggetarian', allergens:[] })
  expect(r.status).toBe(200)
  const p = await api.get('/api/profile').set('Authorization', bearer(r.body.token))
  expect(p.body.budget).toBeNull()
})
it.each([{diet:'bad'}, {allergens:['unknown']}, {budget:0}, {budget:0.001}, {budget:-1},
  {budget:21474836.48}, {city:'unsupported'}, {userId:'spoof'}, {passwordHash:'secret'}])(
  'rejects invalid evaluation and profile fields %#', async patch => {
    await api.post('/api/eval/token').send({ ...prefs, ...patch }).expect(400)
    await api.patch('/api/profile').set('Authorization', await evaluate()).send(patch).expect(400)
  })

it('serializes default changes, promotes a replacement and isolates address CRUD', async () => {
  const a = await evaluate()
  const b = await evaluate()
  const list = async (h: string) => (await api.get('/api/addresses').set('Authorization',h)).body
  const [original] = await list(a)
  const created = await api.post('/api/addresses').set('Authorization',a).send(address)
  expect(created.status).toBe(201)
  const url = '/api/addresses/' + created.body.id
  expect((await list(b)).some((item: {id:string}) => item.id === created.body.id)).toBe(false)
  await api.patch(url).set('Authorization',b).send({ label:'Other' }).expect(404)
  await api.delete(url).set('Authorization',b).expect(404)
  await api.patch(url).set('Authorization',a).send({ isDefault:true, label:'New' }).expect(200)
  expect(await list(a)).toMatchObject([{label:'New',isDefault:true},{id:original.id,isDefault:false}])
  await api.patch(url).set('Authorization',a).send({ isDefault:false }).expect(409)
  await api.delete(url).set('Authorization',a).expect(204)
  expect(await list(a)).toMatchObject([{id:original.id,isDefault:true}])
  await api.delete(url).set('Authorization',a).expect(404)
})
it.each([{lat:-91},{lng:181},{city:'unsupported'},{userId:'other'}])('rejects invalid address %#', async patch => {
  await api.post('/api/addresses').set('Authorization',await evaluate()).send({...address,...patch}).expect(400)
})
it('requires all three evaluation preferences and rejects unknown fields', async () => {
  const count = await db.user.count()
  for (const patch of [{city:undefined},{allergens:undefined},{diet:undefined},{budget:null},{extra:1}]) {
    await api.post('/api/eval/token').send({...prefs,...patch}).expect(400)
  }
  expect(await db.user.count()).toBe(count)
})
it('sets a first default, prevents a second at database level and permits an empty address book', async () => {
  const response = await api.post('/api/auth/signup')
    .send({...creds,email:'second@example.org',...prefs,displayName:'Second'}).expect(201)
  const h = bearer(response.body.token)
  const first = await api.post('/api/addresses').set('Authorization',h).send(address).expect(201)
  expect(first.body.isDefault).toBe(true)
  await expect(db.address.create({ data: {
    ...address,userId:response.body.user.id,isDefault:true,
  }})).rejects.toMatchObject({code:'P2002'})
  await api.delete('/api/addresses/'+first.body.id).set('Authorization',h).expect(204)
  await api.get('/api/addresses').set('Authorization',h).expect(200,[])
})
it('limits repeated authentication requests', async () => {
  const separate = request(createApp(config, async () => true, vi.fn(), identityRoutes(db,key)))
  for(let i=0;i<20;i++) await separate.post('/api/auth/login').send({}).expect(400)
  await separate.post('/api/auth/login').send({}).expect(429)
})
