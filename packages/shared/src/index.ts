export type ProbeStatus = 'ok' | 'ready' | 'unavailable'

// Catalog v1 uses positive whole rupees. PostgreSQL Int is signed 32-bit.
export function catalogPaise(rupees: number): number {
  if (!Number.isSafeInteger(rupees) || rupees <= 0 || rupees > Math.floor(2147483647 / 100)) {
    throw new RangeError('Invalid catalog price')
  }
  return rupees * 100
}
