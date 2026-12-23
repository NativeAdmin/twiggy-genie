import { randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcrypt'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import type { PrismaClient, UserProfile } from '../generated/client.js'
import { ApiError, owner, publicUser, sessions } from './identity.js'
import { addressFields, changeAddress } from './addresses.js'
import * as input from './input.js'

function limit(max: number) {
  return rateLimit({
    windowMs: 60_000, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: 'rate_limited', requestId: res.locals.requestId })
    },
  })
}

function profileFields(p: input.ProfileInput) {
  return {
    ...(p.displayName !== undefined && { displayName: p.displayName }),
    ...(p.city !== undefined && { city: p.city }),
    ...(p.diet !== undefined && { diet: p.diet }),
    ...(p.allergens !== undefined && { allergens: p.allergens }),
    ...(p.budget !== undefined && { budgetPaise: p.budget }),
  }
}
function present({ displayName, city, diet, allergens, budgetPaise }: UserProfile) {
  return { displayName, city, diet, allergens, budget: budgetPaise === null ? null : budgetPaise / 100 }
}

const cost = 12
const dummyHash = bcrypt.hash(randomBytes(32).toString('hex'), cost)
export function identityRoutes(db: PrismaClient, key: Uint8Array) {
  const router = Router()
  const auth = sessions(db, key)
  router.post('/auth/signup', limit(10), async (req, res) => {
    const data = input.signup.parse(req.body)
    const passwordHash = await bcrypt.hash(data.password, cost)
    try {
      const user = await db.user.create({ data: {
        email: data.email, passwordHash, profile: { create: profileFields(data) },
      } })
      res.status(201).json({ token: await auth.issue(user), user: publicUser(user) })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ApiError(409, 'account_unavailable')
      throw error
    }
  })
  router.post('/auth/login', limit(20), async (req, res) => {
    const data = input.login.parse(req.body)
    const user = await db.user.findUnique({ where: { email: data.email } })
    const valid = await bcrypt.compare(data.password, user?.passwordHash ?? await dummyHash)
    if (!valid || !user || user.isEvaluation) throw new ApiError(401, 'invalid_credentials')
    res.json({ token: await auth.issue(user), user: publicUser(user) })
  })
  router.post('/eval/token', limit(120), async (req, res) => {
    const prefs = input.evaluation.parse(req.body)
    const points = await db.restaurant.findMany({
      where: { city: prefs.city }, orderBy: { id: 'asc' }, select: { lat: true, lng: true },
    })
    if (!points.length) throw new ApiError(503, 'catalog_unavailable')
    const mean = (axis: 'lat' | 'lng') =>
      Number((points.reduce((sum, p) => sum + p[axis], 0) / points.length).toFixed(6))
    const user = await db.user.create({ data: {
      email: randomUUID() + '@eval.invalid', isEvaluation: true,
      profile: { create: profileFields(prefs) },
      addresses: { create: {
        label: 'Simulated city centroid', addressLine: prefs.city, city: prefs.city,
        lat: mean('lat'), lng: mean('lng'), isDefault: true,
      } },
    } })
    res.status(200).json({ token: await auth.issue(user) })
  })
  router.get('/auth/me', async (req, res) => {
    res.json({ user: publicUser(await auth.resolve(req.headers.authorization)) })
  })
  router.post('/auth/logout', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    await db.user.updateMany({
      where: { id: user.id, sessionRevision: user.sessionRevision },
      data: { sessionRevision: { increment: 1 } },
    })
    res.sendStatus(204)
  })
  router.get('/profile', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    res.json(present(await db.userProfile.findUniqueOrThrow({ where: owner(user) })))
  })
  router.patch('/profile', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    const fields = profileFields(input.profile.parse(req.body))
    const updated = await db.$transaction(async tx => {
      const profile = await tx.userProfile.update({
        where: owner(user), data: { ...fields, policyRevision: { increment: 1 } },
      })
      await tx.orderConfirmation.updateMany({
        where: { ...owner(user), consumedAt:null, invalidatedAt:null }, data:{invalidatedAt:new Date()},
      })
      return profile
    })
    res.json(present(updated))
  })
  router.get('/addresses', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    res.json(await db.address.findMany({
      where: { ...owner(user), deletedAt: null }, select: addressFields,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }))
  })
  router.post('/addresses', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    res.status(201).json(await changeAddress(db, user, { create: input.address.parse(req.body) }))
  })
  router.patch('/addresses/:id', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    res.json(await changeAddress(db, user, { id: req.params.id, patch: input.editAddress.parse(req.body) }))
  })
  router.delete('/addresses/:id', async (req, res) => {
    const user = await auth.resolve(req.headers.authorization)
    await changeAddress(db, user, { id: req.params.id })
    res.sendStatus(204)
  })
  return router
}
