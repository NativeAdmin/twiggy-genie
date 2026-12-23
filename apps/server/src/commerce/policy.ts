import type { Diet, Dish, UserProfile } from '../generated/client.js'
import { ApiError, owner, type Identity } from '../auth/identity.js'
import { storedCart, type Limits } from './input.js'
import { inr, type Tx } from './core.js'

// These four allowed sets are nested. Intersection is the narrower set.
const diets: Diet[] = ['jain', 'veg', 'eggetarian', 'nonveg']
export function intersect(current: Limits, extra: Limits): Limits {
  const diet = diets.find(d => d === current.diet || d === extra.diet)
  const allergens = [...new Set([...(current.allergens ?? []), ...(extra.allergens ?? [])])].sort()
  const budget = Math.min(current.budget ?? Infinity, extra.budget ?? Infinity)
  const maxEta = Math.min(current.maxEta ?? Infinity, extra.maxEta ?? Infinity)
  return {
    ...(current.addressId && { addressId: current.addressId }),
    ...(diet && { diet }), ...(allergens.length && { allergens }),
    ...(Number.isFinite(budget) && { budget }), ...(Number.isFinite(maxEta) && { maxEta }),
  }
}

export function restrictions(profile: UserProfile | null, limits: Limits) {
  if (!profile?.diet || !profile.city) throw new ApiError(409, 'complete_profile')
  return intersect(limits, { diet: profile.diet, allergens: profile.allergens })
}

export async function discoveryPolicy(tx: Tx, user: Identity, query: Limits) {
  const where = owner(user)
  const profile = await tx.userProfile.findUnique({ where })
  const cart = await tx.cart.findUnique({ where, select: { constraints: true } })
  const limits = intersect(storedCart.parse(cart?.constraints ?? {}), query)
  return { ...restrictions(profile,limits), city: profile!.city! }
}

type Food = Pick<Dish, 'vegType' | 'jainFriendly' | 'allergens'>
export function compatible(p: Limits, d: Food) {
  if (d.allergens.some(a => p.allergens?.includes(a))) return false
  switch (p.diet) {
    case 'jain': return d.vegType === 'veg' && d.jainFriendly === true
    case 'veg': return d.vegType === 'veg'
    case 'eggetarian': return d.vegType === 'veg' || d.vegType === 'egg'
    case 'nonveg': return ['veg','egg','nonveg'].includes(d.vegType)
    default: return false
  }
}

export function evaluate(profile: UserProfile | null, limits: Limits, foods: Food[],
  total: number, eta: number | null) {
  const violations: string[] = []
  if (!profile?.diet || !profile.city) violations.push('complete_profile')
  else {
    const policy = restrictions(profile,limits)
    if (foods.some(d => !compatible(policy,d))) violations.push('diet_or_allergen_conflict')
  }
  if (limits.budget !== undefined && total > limits.budget) violations.push('budget_exceeded')
  if (limits.maxEta && foods.length && (eta === null || eta > limits.maxEta))
    violations.push(eta === null ? 'delivery_address_required' : 'eta_exceeded')
  const warnings = profile?.budgetPaise && total > profile.budgetPaise
    ? [{code:'default_budget_exceeded', preference:inr(profile.budgetPaise), total:inr(total)}] : []
  return { violations, warnings, constraints: {
    diet: limits.diet ?? null, allergens: limits.allergens ?? [],
    budget: limits.budget ? inr(limits.budget) : null, maxEta: limits.maxEta ?? null,
  } }
}
