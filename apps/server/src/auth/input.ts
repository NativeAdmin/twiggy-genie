import { z } from 'zod'

const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export const city = z.string().trim().transform(s => cities.find(c => c.toLowerCase() === s.toLowerCase()))
  .pipe(z.enum(cities))
export const diet = z.enum(['veg','jain','eggetarian','nonveg'])
const allergen = z.string().trim().toLowerCase().transform(s => s.replace(/[\s-]+/g, '_'))
  .pipe(z.enum(['gluten','tree_nut','peanut','soy','dairy','egg','shellfish']))
export const allergens = z.array(allergen).max(32).transform(a => [...new Set(a)].sort())
export const budget = z.number().positive().max(21474836.47)
  .refine(n => /^\d+(\.\d{1,2})?$/.test(String(n)))
  .transform(n => {
    const [whole, fraction = ''] = String(n).split('.')
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  })

const displayName = z.string().trim().min(1).max(100)
export const evaluation = z.strictObject({ diet, allergens, city, budget: budget.optional() })
export const profile = evaluation.partial().extend({
  displayName: displayName.nullable().optional(), budget: budget.nullable().optional(),
}).refine(v => Object.keys(v).length > 0)
const password = z.string().min(1).refine(p => Buffer.byteLength(p) <= 72 && !p.includes('\0'))
export const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password,
})
export const signup = login.extend({
  password: password.min(12).refine(p => p.trim().length >= 12 && /\p{L}/u.test(p) && /[^\p{L}\s]/u.test(p)),
  displayName: displayName.optional(), ...evaluation.partial().shape,
})
export const address = z.strictObject({
  label: z.string().trim().min(1).max(80),
  addressLine: z.string().trim().min(1).max(500),
  city, lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  isDefault: z.boolean().optional(),
})
export const editAddress = address.partial().refine(v => Object.keys(v).length > 0)
export type ProfileInput = z.infer<typeof profile>
export type AddressInput = z.infer<typeof address>
export type AddressPatch = z.infer<typeof editAddress>
