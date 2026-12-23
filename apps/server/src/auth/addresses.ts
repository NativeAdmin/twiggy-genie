import type { PrismaClient } from '../generated/client.js'
import { ApiError, owner, type Identity } from './identity.js'
import type { AddressInput, AddressPatch } from './input.js'

export const addressFields = {
  id: true, label: true, addressLine: true, city: true, lat: true, lng: true, isDefault: true,
} as const

type Change = { create: AddressInput } | { id: string, patch?: AddressPatch }

export function changeAddress(db: PrismaClient, user: Identity, change: Change) {
  return db.$transaction(async tx => {
    // Serialize changes per owner, including two concurrent first-address inserts.
    await tx.user.update({ where: { id: user.id }, data: { updatedAt: new Date() }, select: { id: true } })
    const active = { ...owner(user), deletedAt: null }
    const demote = () => tx.address.updateMany({
      where: { ...active, isDefault: true }, data: { isDefault: false, revision: { increment: 1 } },
    })
    if ('create' in change) {
      const { label, addressLine, city, lat, lng, isDefault } = change.create
      const primary = isDefault || !(await tx.address.count({ where: active }))
      if (primary) await demote()
      return tx.address.create({
        data: { ...owner(user), label, addressLine, city, lat, lng, isDefault: primary },
        select: addressFields,
      })
    }
    const where = { ...active, id: change.id }
    const current = await tx.address.findFirst({ where, select: addressFields })
    if (!current) throw new ApiError(404, 'address_not_found')
    const revision = { increment: 1 }
    if (change.patch) {
      const patch = change.patch
      if (patch.isDefault === false && current.isDefault) throw new ApiError(409, 'select_another_default')
      if (patch.isDefault && !current.isDefault) await demote()
      return tx.address.update({
        where, data: {
          label: patch.label ?? current.label, addressLine: patch.addressLine ?? current.addressLine,
          city: patch.city ?? current.city, lat: patch.lat ?? current.lat, lng: patch.lng ?? current.lng,
          isDefault: patch.isDefault ?? current.isDefault, revision,
        }, select: addressFields,
      })
    }
    await tx.address.update({ where, data: { isDefault: false, deletedAt: new Date(), revision } })
    if (current.isDefault) {
      const next = await tx.address.findFirst({
        where: active, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true },
      })
      if (next) await tx.address.update({
        where: { ...active, id: next.id }, data: { isDefault: true, revision },
      })
    }
    return null
  })
}
