import { z } from 'zod'
import { city, diet, allergens, budget } from '../auth/input.js'

const queryNumber = z.string().regex(/^\d+(\.\d+)?$/).transform(Number)
const term = z.string().trim().min(1).max(100)
const quantity = z.int().min(1).max(99)
export const restaurantId = z.string().regex(/^R\d{3}$/)
export const dishId = z.string().regex(/^D\d{4}$/)
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
export const pagination = z.strictObject({
  limit: queryNumber.pipe(z.int().min(1).max(50)).default(20),
  offset: queryNumber.pipe(z.int().min(0).max(10000)).default(0),
})
export const dishClass = z.enum(['veg','egg','nonveg','jain'])
export const filters = pagination.extend({
  dishClass: dishClass.optional(),
  city: city.optional(), cuisine: term.optional(), name: term.optional(), dish: term.optional(),
  diet: diet.optional(),
  allergens: term.transform(s => s.split(',')).pipe(allergens).optional(),
  minPrice: queryNumber.pipe(budget).optional(), maxPrice: queryNumber.pipe(budget).optional(),
  budget: queryNumber.pipe(budget).optional(),
  minRating: queryNumber.pipe(z.number().min(0).max(5)).optional(),
  maxSpiceLevel: queryNumber.pipe(z.int().min(0).max(5)).optional(),
  spiceLevel: queryNumber.pipe(z.int().min(0).max(5)).optional(),
  maxEta: queryNumber.pipe(z.int().positive()).optional(),
  isOpen: z.enum(['true','false']).transform(s => s === 'true').optional(),
  sort: z.enum(['rating','price','eta','name']).default('rating'),
  addressId: id.optional(),
})
export type Filters = z.infer<typeof filters>
export const add = z.strictObject({ dishId, restaurantId: restaurantId.optional(), quantity: quantity.default(1) })
export const update = z.strictObject({ quantity })
export const select = z.strictObject({ addressId: id })
export const limits = z.strictObject({
  diet: diet.optional(), allergens: allergens.optional(), budget: budget.optional(),
  maxEta: z.int().positive().max(2147483647).optional(),
})
export const preview = limits.extend({ addressId: id.optional() })
export const tighten = limits.refine(value => Object.keys(value).length > 0)
export const reset = z.strictObject({ version: z.int().nonnegative(), password:
  z.string().min(1).refine(p => Buffer.byteLength(p) <= 72 && !p.includes('\0')) })
export const place = z.strictObject({ confirmationId: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
export const empty = z.strictObject({})
export const storedCart = z.strictObject({
  addressId: id.optional(), diet: diet.optional(), allergens: allergens.optional(),
  budget: z.int().positive().max(2147483647).optional(), maxEta: limits.shape.maxEta,
})
export type Limits = z.infer<typeof storedCart>
