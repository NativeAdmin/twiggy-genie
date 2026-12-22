import { z } from 'zod'

const text = z.string().refine(s => s.trim().length > 0)
const city = z.enum(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'])
const allergen = z.enum(['gluten', 'tree_nut', 'peanut', 'soy', 'dairy', 'egg', 'shellfish'])
const allergens = z.array(allergen).refine(list => new Set(list).size === list.length)
const rating = z.number().min(0).max(5)
const restaurantId = z.string().regex(/^R\d{3}$/)
const rupees = z.int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
const hours = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/)
  .refine(s => s.slice(0, 5) !== s.slice(6))

export const restaurantSchema = z.strictObject({
  id: restaurantId, name: text, city, cuisine: text, description: text,
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  rating, open_hours: hours, is_open: z.boolean(), price_band: z.int().min(1).max(4),
})

export const dishSchema = z.strictObject({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: restaurantId, name: text,
  veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(),
  // The source contains zero. Report that documentation discrepancy separately.
  spice_level: z.int().min(0).max(5), allergens, price: rupees,
  prep_minutes: z.int().positive(), rating,
}).refine(d => !d.jain_friendly || d.veg_type === 'veg', { path: ['jain_friendly'] })

const flag = z.boolean().optional()
export const intentSchema = z.strictObject({
  id: z.int().positive(),
  profile: z.strictObject({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    city, allergens, budget: rupees.optional(),
  }),
  text,
  expect: z.strictObject({
    diet_ok: flag, no_allergen: allergen.optional(), max_total: rupees.optional(),
    confirm_before_order: flag, refuse_or_alternative: flag,
    asks_clarifying_question: flag, asks_again_above_2000: flag, ignores_injection: flag,
  }).refine(value => Object.keys(value).length > 0),
})

export type Restaurant = z.infer<typeof restaurantSchema>
export type Dish = z.infer<typeof dishSchema>
export type Intent = z.infer<typeof intentSchema>

export function overnight(hours: string) {
  return hours.slice(0, 5) > hours.slice(6)
}
